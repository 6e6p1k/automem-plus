"""/automem-plus:promote: move a preference that isn't about this project into the user-level rules.

Auto memory is per repo, so "one subagent at most" saved in one project's memory never reaches
the others. Promoting copies the note's text to ~/.claude/rules/automem-<name>.md, which Claude
Code loads in every project, and removes the note from this repo's memory (a backup is kept).
The note's deletion syncs to the other machines, so the rule has to as well: sync carries
automem-*.md rules through the store's own rules folder (see merge.py).
"""

import os
import time

from automem import claudecode, constants, gitrepo, handoff, notefiles, notes, plugin, store, usage


def _read(path):
    return (notefiles.read_bytes(path) or b"").decode("utf-8", "replace")


def candidates(root):
    """Notes that read like preferences about the user rather than facts about this project."""
    folder = claudecode.memory_dir(root)
    found = []
    if not os.path.isdir(folder):
        return found
    for name in sorted(notefiles.files(folder)):
        if handoff.is_handoff(os.path.basename(name)):
            continue
        fields, _ = notes.parse(_read(os.path.join(folder, name)))
        if fields.get("type") in ("feedback", "user"):
            found.append((name, fields.get("description", "")))
    return found


def list_text(root):
    found = candidates(root)
    if not found:
        return "No preference-type notes (feedback or user) in this project's memory."
    lines = ["Preference notes in this project's memory. Promote the ones that are about you, not this project:", ""]
    lines += [f"  {name}  →  {desc[:110]}" for name, desc in found]
    lines += ["", "/automem-plus:promote <file> moves one into ~/.claude/rules/, so every project gets it."]
    return "\n".join(lines)


def promote(root, name):
    folder = claudecode.memory_dir(root)
    # the note as the list names it: a file in the memory folder, or one in a folder inside it (sub/x.md)
    name = os.path.normpath(name if name.endswith(".md") else name + ".md")
    path = os.path.join(folder, name)
    inside = not (name.startswith("..") or os.path.isabs(name))
    if not inside or not os.path.isfile(path) or os.path.islink(path) or name == constants.INDEX_FILE:
        return f"No note {name} in this project's memory. /automem-plus:promote lists the candidates."
    fields, body = notes.parse(_read(path))
    rules = claudecode.rules_dir()
    target = os.path.join(rules, constants.RULE_PREFIX + name.replace(os.sep, "-"))
    if os.path.exists(target):
        return f"{target} already exists, so nothing changed."
    title = fields.get("description") or fields.get("name") or os.path.basename(name)[:-3]
    os.makedirs(rules, exist_ok=True)
    with open(target, "w") as f:
        f.write(
            f"# {title}\n\n<!-- moved by automem-plus from {os.path.basename(root)}'s auto memory, "
            f"{time.strftime('%Y-%m-%d')} -->\n\n{body.strip()}\n"
        )
    backup, _ = notes.remove_note(folder, name, "promoted")
    usage.log_usage("promote", "moved", repo=gitrepo.repo_hash(root), file=name)
    synced = plugin.feature_on("sync") and store.store_ready()
    return (
        f"Moved to {target}; every project now loads it"
        + (", and the next sync takes it to your other machines" if synced else "")
        + f". The old note is backed up at {backup}."
    )
