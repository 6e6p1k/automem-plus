"""What the plugin knows about the inside of an auto-memory note and of MEMORY.md: the frontmatter fields
it reads or rewrites (name, description, type), the links in index lines, and removing a note together
with its index line. Sync never looks inside a note (notefiles.py); the viewer, promote and the index
merge do, through here.
"""

import os
import re

from automem import constants, notefiles

FRONT = re.compile(r"\A---\n(.*?)\n---[ \t]*(?:\n|\Z)", re.S)
FIELD = re.compile(r"^(\s*)(name|description|type):[ \t]*(.*)$")
# [title](note.md), also written ](./note.md) or ](<note.md>)
INDEX_LINK = re.compile(r"\]\(<?(?:\./)?([^)<>\s]+\.md)>?\)")
BLOCK_SCALARS = ("", ">", "|", ">-", "|-", ">+", "|+")
NEEDS_QUOTES = re.compile(r"^[\s'\"{}\[\]&*!|>%@`#,?:-]|: | #|:$|\s$")


def unquote(value):
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
        inner = value[1:-1]
        return inner.replace("''", "'") if value[0] == "'" else inner.replace('\\"', '"').replace("\\\\", "\\")
    return value


def quoted(value):
    """A one-line YAML value, quoted only when plain YAML would read it as something else."""
    if not NEEDS_QUOTES.search(value):
        return value
    return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


def parse(text):
    """(fields, body): name, description and type (top-level or under metadata, the first one written)
    from the frontmatter, and everything after it. A note without frontmatter is all body."""
    match = FRONT.match(text)
    if not match:
        return {}, text
    fields = {}
    for line in match.group(1).splitlines():
        found = FIELD.match(line)
        if found and found.group(2) not in fields:
            fields[found.group(2)] = unquote(found.group(3))
    return fields, text[match.end() :]


def _set_field(front, key, value):
    """The frontmatter lines with a top-level field set; a block scalar's continuation lines go with it."""
    out, done, skipping = [], False, False
    for line in front:
        if skipping and (line.startswith((" ", "\t")) or not line.strip()):
            continue
        skipping = False
        found = FIELD.match(line)
        if not done and found and not found.group(1) and found.group(2) == key:
            out.append(f"{key}: {quoted(value)}")
            done, skipping = True, found.group(3).strip() in BLOCK_SCALARS
            continue
        out.append(line)
    if not done:
        after = next((i + 1 for i, line in enumerate(out) if line.startswith("name:")), 0)
        out.insert(after, f"{key}: {quoted(value)}")
    return out


def _set_type(front, kind):
    for number, line in enumerate(front):
        found = FIELD.match(line)
        if found and found.group(2) == "type":
            front[number] = f"{found.group(1)}type: {kind}"
            return front
    for number, line in enumerate(front):
        if line.rstrip() == "metadata:":
            return front[: number + 1] + [f"  type: {kind}"] + front[number + 1 :]
    return [*front, "metadata:", f"  type: {kind}"]


def render(text, description=None, body=None, kind=None):
    """The note's text with its description, type or body replaced. Every other line stays as it was."""
    match = FRONT.match(text)
    front = match.group(1).splitlines() if match else []
    rest = text[match.end() :] if match else text
    if description is not None:
        front = _set_field(front, "description", " ".join(description.split()))
    if kind is not None:
        front = _set_type(front, kind)
    if body is not None:
        rest = body.strip("\n") + "\n"
        if front:
            rest = "\n" + rest
    if not front:
        return rest
    return "---\n" + "\n".join(front) + "\n---\n" + rest


def index_links(line):
    """The notes an index line links to, as paths inside the memory folder."""
    return {os.path.normpath(link) for link in INDEX_LINK.findall(line)}


def index_link(line):
    """The first note an index line links to, or None."""
    match = INDEX_LINK.search(line)
    return os.path.normpath(match.group(1)) if match else None


def remove_note(folder, rel, side):
    """Delete a note and every MEMORY.md line that links to it, after backing both up (backups/<time>/
    <project>/<side>/). Returns (where the note's copy was saved, how many index lines went)."""
    key = os.path.basename(os.path.dirname(os.path.normpath(folder))) or "memory"
    path = os.path.join(folder, rel)
    saved = notefiles.backup(key, rel, notefiles.read_bytes(path), side)
    index_path = os.path.join(folder, constants.INDEX_FILE)
    index = notefiles.read_bytes(index_path)
    removed = 0
    if index is not None:
        kept = []
        for line in index.decode("utf-8", "replace").splitlines(keepends=True):
            if rel in index_links(line):
                removed += 1
            else:
                kept.append(line)
        if removed:
            notefiles.backup(key, constants.INDEX_FILE, index, side)
            notefiles.put(index_path, "".join(kept).encode("utf-8"))
    os.remove(path)
    return saved, removed
