"""What the plugin's mod asks about this project's auto memory: the cards under memory writes, the
/automem-plus:memories viewer, and the user's own edits and deletes from a card.

This is the one place the plugin writes a note, and only on the user's click: an edit rewrites the
note's description, type or body and leaves every other line alone; a delete removes the note and
its MEMORY.md line. Both back the old files up first (the state folder's backups/) and refuse when
the note changed since the user opened it. Claude hears about them from the mod, in one note on the
user's next prompt; the change syncs like any other at the end of the next turn.
"""

import os
import re
import time

from automem import (
    claudecode,
    constants,
    gitrepo,
    handoff,
    jsonfile,
    notefiles,
    plugin,
    reconcile,
    review,
    secret_scan,
    state,
    status,
    store,
    sync,
    usage,
)

FEATURE = "memory_ui"
TYPES = ("user", "feedback", "project", "reference")
CHANGED = "The note changed since you opened it. Close it and open Edit again."
FRONT = re.compile(r"\A---\n(.*?)\n---[ \t]*(?:\n|\Z)", re.S)
FIELD = re.compile(r"^(\s*)(name|description|type):[ \t]*(.*)$")
INDEX_LINK = re.compile(r"\]\(<?(?:\./)?([^)<>\s]+\.md)>?\)")
BLOCK_SCALARS = ("", ">", "|", ">-", "|-", ">+", "|+")
NEEDS_QUOTES = re.compile(r"^[\s'\"{}\[\]&*!|>%@`#,?:-]|: | #|:$|\s$")


def fail(reason):
    return {"ok": False, "reason": reason}


def iso(ts):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(ts))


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
    """(fields, body): name, description and type (top-level or under metadata) from the frontmatter,
    and everything after it. A note without frontmatter is all body."""
    match = FRONT.match(text)
    if not match:
        return {}, text
    fields = {}
    for line in match.group(1).splitlines():
        found = FIELD.match(line)
        if found and found.group(2) not in fields:
            fields[found.group(2)] = unquote(found.group(3))
    return fields, text[match.end() :]


def handoff_summary(body):
    """The Goal line and the first of the Next steps, for the handoff card."""
    lines = body.splitlines()
    out = {}
    for label, key in (("goal", "goal"), ("next steps", "next")):
        for number, line in enumerate(lines):
            plain = re.sub(r"[#*_]", "", line).strip(" -\t")
            if not plain.lower().startswith(label):
                continue
            rest = plain[len(label) :].lstrip(" :\t")
            if not rest:
                after = (re.sub(r"^\s*(?:[-*]|\d+[.)])\s*", "", n).strip() for n in lines[number + 1 :])
                rest = next((n for n in after if n), "")
            if rest:
                out[key] = re.sub(r"[*_`]", "", rest)
            break
    return out


def card(folder, rel, current_handoff=None):
    """One file of the memory folder as the mod draws it (card-type.ts: ReadCard), or a failure."""
    path = os.path.join(folder, rel)
    if os.path.islink(path):
        return fail("this note is a link, so it isn't shown")
    data = notefiles.read_bytes(path)
    if data is None:
        return fail("this note isn't in memory any more")
    text = data.decode("utf-8", "replace")
    name = os.path.basename(rel)
    kind = "index" if rel == constants.INDEX_FILE else "handoff" if handoff.is_handoff(name) else "note"
    fields, body = parse(text)
    out = {
        "ok": True,
        "kind": kind,
        "file": rel,
        "name": fields.get("name") or name[: -len(".md")],
        "description": fields.get("description", ""),
        "body": body.strip("\n"),
        "updatedAt": iso(os.path.getmtime(path)),
        "stamp": notefiles.digest(data),
        "secret": secret_scan.has_secret(text),
    }
    if fields.get("type"):
        out["type"] = fields["type"]
    if kind == "handoff":
        out["current"] = name == current_handoff
        out["summary"] = handoff_summary(body)
    return out


class Project:
    """The session's project as the cards see it: its memory folder and every spelling of it."""

    def __init__(self, cwd):
        self.cwd = cwd or os.getcwd()
        self.root, self.is_git = gitrepo.project_root(self.cwd)
        self.folder = claudecode.memory_dir(self.root) if self.root else None
        branch = gitrepo.branch(self.cwd) if self.is_git else None
        self.handoff = handoff.handoff_name(branch)
        self.branch = branch

    def why_off(self):
        if state.disabled():
            return f"{constants.DISABLE_ENV} is set"
        if not self.root:
            return "not in a project folder"
        if not claudecode.auto_memory_on(self.root):
            return "auto memory is off for this project"
        if not plugin.feature_on(FEATURE):
            return f"the memory widgets are retired (/{constants.PLUGIN_NAME}:enable {FEATURE} turns them back on)"
        return None

    def roots(self):
        """The folder as a tool's file_path may spell it: as configured, with symlinks resolved, and
        under the session's cwd when that is a symlinked path to it."""
        real = os.path.realpath(self.folder)
        found = [os.path.abspath(self.folder), real]
        cwd_real = os.path.realpath(self.cwd)
        if real.startswith(cwd_real + os.sep):
            found.append(os.path.join(self.cwd, os.path.relpath(real, cwd_real)))
        return [p.rstrip(os.sep) + "/" for p in dict.fromkeys(found)]

    def locate(self, path):
        """The note's path inside the folder, or None when the file isn't in it or isn't a note."""
        if not path or not self.folder:
            return None
        for spelling in self.roots():
            if path.startswith(spelling):
                rel = os.path.normpath(path[len(spelling) :])
                if rel.endswith(".md") and not rel.startswith("..") and not os.path.isabs(rel):
                    return rel
        return None

    def log(self, event):
        usage.log_usage(FEATURE, event, repo=gitrepo.repo_hash(self.root))


def root_info(cwd):
    project = Project(cwd)
    why = project.why_off()
    out = {"ok": True, "on": why is None, "why": why or ""}
    if why is None:
        out |= {
            "roots": project.roots(),
            "handoff": project.handoff,
            "project": os.path.basename(project.root),
            "branch": project.branch or "",
            "home": os.path.expanduser("~"),
        }
    return out


def read(cwd, path):
    project = Project(cwd)
    rel = project.locate(path)
    if rel is None:
        return fail("not a note in this project's auto memory")
    return card(project.folder, rel, project.handoff)


def index_health(folder, rels):
    data = notefiles.read_bytes(os.path.join(folder, constants.INDEX_FILE))
    if data is None:
        return {"exists": False, "missing": sorted(rels), "dangling": []}
    links = INDEX_LINK.findall(data.decode("utf-8", "replace"))
    linked = {os.path.normpath(link) for link in links}
    return {
        "exists": True,
        "missing": sorted(rel for rel in rels if rel not in linked),
        "dangling": sorted({link for link in links if not os.path.exists(os.path.join(folder, link))}),
    }


def sync_info(project):
    if not project.is_git:
        return {"on": False, "why": "this folder isn't a git repo", "lines": [], "waiting": []}
    on, why = store.sync_status(project.root)
    rid = gitrepo.repo_hash(project.root)
    mine = jsonfile.read_json(sync.status_path(rid), {}) or {}
    waiting = {}
    for entry in reconcile.unreconciled(project.root):
        waiting[entry["file"]] = entry.get("kept", "")
    out = {
        "on": on,
        "why": why,
        "lines": status.sync_lines("Last sync", mine) if mine else [],
        "waiting": [{"file": f, "kept": k} for f, k in sorted(waiting.items())],
    }
    if mine:
        out["last"] = {
            "ts": mine.get("ts", 0),
            "push": mine.get("push"),
            "fetched": mine.get("fetched") is not False,
            "conflicts": mine.get("conflicts") or [],
            "skipped": mine.get("skipped") or [],
        }
    if store.store_ready():
        out["remote"] = store.has_remote()
        out["store"] = store_place(project.root)
    return out


REMOTE_WEB = re.compile(
    r"^(?:[\w.+-]+@|ssh://(?:[\w.+-]+@)?|https?://(?:[^@/]+@)?)([\w.-]+)(?::\d+)?[:/](.+?)(?:\.git)?/?$"
)


def web_url(remote):
    """The page of a git remote on its host (https://github.com/owner/repo), or "" for a local path."""
    match = REMOTE_WEB.match(remote.strip())
    return f"https://{match.group(1)}/{match.group(2)}" if match else ""


TREE_PATHS = {"github.com": "tree", "gitlab.com": "-/tree", "bitbucket.org": "src", "codeberg.org": "src/branch"}


def folder_url(web, branch, sub):
    """A folder's page in the repo, on hosts whose layout is known; "" elsewhere (a self-hosted one)."""
    host = web.split("/")[2] if web.count("/") >= 3 else ""
    tree = TREE_PATHS.get(host)
    if not (tree and sub and branch and branch != "HEAD"):
        return ""
    return f"{web}/{tree}/{branch}/{sub}"


def store_place(root):
    """Where this project's notes go: the store's folder, its remote and the project's folder in it."""
    folder = state.store_dir()
    remote = gitrepo.git("remote", "get-url", "origin", cwd=folder, timeout=5).stdout.strip()
    branch = gitrepo.git("rev-parse", "--abbrev-ref", "HEAD", cwd=folder, timeout=5).stdout.strip()
    key = gitrepo.remote_key(root)
    sub = store.folder_name(key) if key else ""
    web = web_url(remote) if remote else ""
    home = os.path.expanduser("~")
    return {
        "path": "~" + folder[len(home) :] if folder.startswith(home + os.sep) else folder,
        "remote": re.sub(r"^(\w+://)[^@/]+@", r"\1", remote),  # a token in the URL never reaches the screen
        "web": web,
        "folder": sub,
        "folderWeb": folder_url(web, branch, sub),
    }


def listing(cwd, opened=False):
    """Everything the viewer shows for this project."""
    project = Project(cwd)
    why = project.why_off()
    if why is not None:
        return {"ok": True, "on": False, "why": why}
    folder = project.folder
    rels = sorted(notefiles.files(folder)) if os.path.isdir(folder) else []
    cards = [card(folder, rel, project.handoff) for rel in rels]
    stale = {
        os.path.relpath(path, folder)
        for path in review.stale_notes(usage.read_usage(), time.time())
        if os.path.dirname(path) == folder.rstrip(os.sep)
    }
    if opened:
        project.log("opened")
    return {
        "ok": True,
        "on": True,
        "why": "",
        "project": os.path.basename(project.root),
        "folder": folder,
        "handoff": project.handoff,
        "branch": project.branch or "",
        "notes": [{"path": os.path.join(folder, c["file"]), "card": c} for c in cards if c["ok"]],
        "problems": [{"file": rel, "reason": c["reason"]} for rel, c in zip(rels, cards) if not c["ok"]],
        "index": index_health(folder, rels),
        "stale": sorted(stale),
        "orphaned": handoff.orphaned_handoffs(folder, project.cwd) if project.is_git else [],
        "sync": sync_info(project),
    }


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


def _backup(project, rel, data):
    key = os.path.basename(os.path.dirname(os.path.normpath(project.folder))) or "memory"
    return notefiles.backup(key, rel, data, "before-hand-edit")


def _checked(cwd, path, payload):
    """(project, rel, the note's bytes) when the user may change this note now, else a failure."""
    project = Project(cwd)
    why = project.why_off()
    if why is not None:
        return None, fail(f"Not changed: {why}.")
    rel = project.locate(path)
    if rel is None:
        return None, fail("not a note in this project's auto memory")
    if rel == constants.INDEX_FILE:
        return None, fail("MEMORY.md is Claude's index; edit or delete the notes it lists instead")
    full = os.path.join(project.folder, rel)
    if os.path.islink(full):
        return None, fail("this note is a link, so it isn't changed from here")
    data = notefiles.read_bytes(full)
    if data is None:
        return None, fail("this note isn't in memory any more")
    expected = payload.get("expected")
    if expected is not None and expected != notefiles.digest(data):
        return None, fail(CHANGED)
    return (project, rel, data), None


def change(cwd, path, payload):
    found, failure = _checked(cwd, path, payload)
    if failure:
        return failure
    project, rel, data = found
    kind = payload.get("type")
    if kind is not None and kind not in TYPES:
        return fail(f"the type must be one of {', '.join(TYPES)}")
    fields = {k: payload[k] for k in ("description", "body") if isinstance(payload.get(k), str)}
    text = data.decode("utf-8")
    new = render(text, fields.get("description"), fields.get("body"), kind)
    if new != text:
        _backup(project, rel, data)
        notefiles.put(os.path.join(project.folder, rel), new.encode("utf-8"))
        project.log("edited")
    return {"ok": True, "card": card(project.folder, rel, project.handoff)}


def delete(cwd, path, payload):
    found, failure = _checked(cwd, path, payload)
    if failure:
        return failure
    project, rel, data = found
    _backup(project, rel, data)
    index_path = os.path.join(project.folder, constants.INDEX_FILE)
    index = notefiles.read_bytes(index_path)
    removed = 0
    if index is not None:
        kept = []
        for line in index.decode("utf-8", "replace").splitlines(keepends=True):
            if rel in {os.path.normpath(link) for link in INDEX_LINK.findall(line)}:
                removed += 1
            else:
                kept.append(line)
        if removed:
            _backup(project, constants.INDEX_FILE, index)
            notefiles.put(index_path, "".join(kept).encode("utf-8"))
    os.remove(os.path.join(project.folder, rel))
    project.log("deleted")
    return {"ok": True, "indexLines": removed}
