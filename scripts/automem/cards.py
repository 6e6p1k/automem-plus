"""What the plugin's mod asks about this project's auto memory: the cards under memory writes, the
/automem-plus:memories viewer, and the user's own edits and deletes from a card.

This is the one place the plugin writes a note, and only on the user's click: an edit rewrites the
note's description, type or body and leaves every other line alone; a delete removes the note and
its MEMORY.md line. Both back the old files up first (the state folder's backups/) and refuse when
the note changed since the user opened it. Claude hears about them from the mod, in one note on the
user's next prompt; the change syncs like any other at the end of the next turn.

`root` and `read` run for every card, so this module imports only what they need; what the viewer's
`list` needs on top (sync, reconcile, the usage log) is imported there.
"""

import os
import re
import time

from automem import constants, gitrepo, handoff, notefiles, notes, plugin, project, secret_scan, state

FEATURE = "memory_ui"
TYPES = ("user", "feedback", "project", "reference")
CHANGED = "The note changed since you opened it. Close it and open Edit again."


def fail(reason):
    return {"ok": False, "reason": reason}


def iso(ts):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(ts))


BULLET = re.compile(r"^\s*(?:[-*+]|\d+[.)])\s*")


def handoff_summary(body):
    """The Goal line and the first of the Next steps, for the handoff card, as markdown (the mod draws
    or strips it)."""
    lines = body.splitlines()
    out = {}
    for label, key in (("goal", "goal"), ("next steps", "next")):
        heading = re.compile(rf"^[\s#>*_-]*{label}[\s*_]*:?[\s*_]*(.*)$", re.I)
        for number, line in enumerate(lines):
            found = heading.match(line)
            if not found:
                continue
            rest = found.group(1).strip()
            if not rest:
                after = (BULLET.sub("", n).strip() for n in lines[number + 1 :])
                rest = next((n for n in after if n), "")
            if rest:
                out[key] = rest
            break
    return out


def card(folder, rel, current_handoff):
    """One file of the memory folder as the mod draws it (types/index.d.ts: NoteCard), or a failure."""
    path = os.path.join(folder, rel)
    if os.path.islink(path):
        return fail("this note is a link, so it isn't shown")
    data = notefiles.read_bytes(path)
    if data is None:
        return fail("this note isn't in memory any more")
    text = data.decode("utf-8", "replace")
    name = os.path.basename(rel)
    kind = "index" if rel == constants.INDEX_FILE else "handoff" if handoff.is_handoff(name) else "note"
    fields, body = notes.parse(text)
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


class Project(project.Project):
    """The session's project as the cards see it: whether they show, and every spelling of its folder."""

    def why_off(self):
        if state.disabled():
            return f"{constants.DISABLE_ENV} is set"
        if not self.root:
            return "not in a project folder"
        if not self.memory_on:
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
        from automem import usage

        usage.log_usage(FEATURE, event, repo=gitrepo.repo_hash(self.root))


FIRST_SEEN = "memory_ui_first.json"  # when the widgets first worked on this machine: the review counts from it
EVENTS = ("attached",)  # what the mod logs through card.py log; the rest card.py logs itself


def root_info(cwd):
    project = Project(cwd)
    why = project.why_off()
    out = {"ok": True, "on": why is None, "why": why or ""}
    if why is None:
        first = os.path.join(state.state_dir(), FIRST_SEEN)
        if not os.path.exists(first):
            from automem import jsonfile

            jsonfile.write_json(first, {"ts": round(time.time())})
        out |= {
            "roots": project.roots(),
            "handoff": project.handoff,
            "home": os.path.expanduser("~"),
        }
    return out


def read(cwd, path, shown=False):
    """One note as a card; `shown` when it's the card under Claude's write of it, which the review counts."""
    project = Project(cwd)
    rel = project.locate(path)
    if rel is None:
        return fail("not a note in this project's auto memory")
    out = card(project.folder, rel, project.handoff)
    if shown and out["ok"] and out["kind"] != "index":
        project.log("shown")
    return out


def log(cwd, event):
    """An event the mod saw by itself (the user added a note to their message), for the review."""
    if event not in EVENTS:
        return fail(f"not an event card.py logs: {event}")
    project = Project(cwd)
    if project.why_off() is None:
        project.log(event)
    return {"ok": True}


def index_health(folder, rels):
    data = notefiles.read_bytes(os.path.join(folder, constants.INDEX_FILE))
    if data is None:
        return {"exists": False, "missing": sorted(rels), "dangling": []}
    linked = notes.index_links(data.decode("utf-8", "replace"))
    return {
        "exists": True,
        "missing": sorted(rel for rel in rels if rel not in linked),
        "dangling": sorted(link for link in linked if not os.path.exists(os.path.join(folder, link))),
    }


def sync_info(project):
    """How sync stands for the viewer: status.project_sync without the raw record, and where the notes go."""
    from automem import status, store

    if not project.is_git:
        return {"on": False, "why": "this folder isn't a git repo", "problem": "", "last": None, "waiting": []}
    out = status.project_sync(project.root)
    del out["record"]
    if store.store_ready():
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
    if not (tree and sub and branch):
        return ""
    return f"{web}/{tree}/{branch}/automem/{sub}"  # the store keeps each repo's notes under automem/


def store_place(root):
    """Where this project's notes go: the store's folder, its remote and the project's folder in it."""
    from automem import store

    folder = state.store_dir()
    remote = gitrepo.remote_url(folder) or ""
    key = gitrepo.remote_key(root)
    sub = store.folder_name(key) if key else ""
    web = web_url(remote) if remote else ""
    home = os.path.expanduser("~")
    return {
        "path": "~" + folder[len(home) :] if folder.startswith(home + os.sep) else folder,
        "remote": re.sub(r"^(\w+://)[^@/]+@", r"\1", remote),  # a token in the URL never reaches the screen
        "web": web,
        "folder": sub,
        "folderWeb": folder_url(web, gitrepo.branch(folder), sub),
    }


def listing(cwd, opened=False):
    """Everything the viewer shows for this project."""
    from automem import review, usage

    project = Project(cwd)
    why = project.why_off()
    if why is not None:
        return {"ok": True, "on": False, "why": why}
    folder = project.folder
    rels = sorted(notefiles.files(folder)) if os.path.isdir(folder) else []
    cards = [card(folder, rel, project.handoff) for rel in rels]
    stale = {
        os.path.relpath(path, folder) for path in review.stale_notes(usage.read_usage(), time.time(), folders={folder})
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
        "staleDays": constants.STALE_DAYS,
        "orphaned": handoff.orphaned_handoffs(folder, project.cwd) if project.is_git else [],
        "sync": sync_info(project),
    }


HAND_EDIT = "before-hand-edit"  # the backups/ side a hand edit or delete saves the old files under


def _backup(project, rel, data):
    key = os.path.basename(os.path.dirname(os.path.normpath(project.folder))) or "memory"
    return notefiles.backup(key, rel, data, HAND_EDIT)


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
    new = notes.render(text, fields.get("description"), fields.get("body"), kind)
    if new != text:
        _backup(project, rel, data)
        notefiles.put(os.path.join(project.folder, rel), new.encode("utf-8"))
        project.log("edited")
    return {"ok": True, "card": card(project.folder, rel, project.handoff)}


def delete(cwd, path, payload):
    found, failure = _checked(cwd, path, payload)
    if failure:
        return failure
    project, rel, _ = found
    _, removed = notes.remove_note(project.folder, rel, HAND_EDIT)
    project.log("deleted")
    return {"ok": True, "indexLines": removed}
