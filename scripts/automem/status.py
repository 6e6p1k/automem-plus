"""The text of /automem-plus:status: is it working here? Everything that otherwise fails silently."""

import os
import time

from automem import claudecode, gitrepo, jsonfile, merge, notefiles, plugin, reconcile, state, store, sync


def ago(ts, now=None):
    seconds = max(0, (now or time.time()) - ts)
    for size, unit in ((86400, "day"), (3600, "h"), (60, "min")):
        if seconds >= size:
            count = int(seconds // size)
            return f"{count} {unit}{'s' if unit == 'day' and count != 1 else ''} ago"
    return "just now"


OK, WARN, IDLE = "✅", "⚠️", "⚪"  # each status line starts with one: fine, needs a look, nothing there yet
PUSH_TEXT = {
    None: (IDLE, "committed here, not pushed yet"),
    "up to date": (OK, "nothing new to push; the store matches its remote"),
    "pushed": (OK, "pushed"),
    "pushed after merge": (OK, "pushed after merging another machine's changes"),
    "push failed": (WARN, "push failed"),
    "conflict": (WARN, "the remote couldn't be merged"),
    "commit failed": (WARN, "commit failed"),
}


# The short label the viewer's sync indicator shows for a push that went wrong.
PUSH_PROBLEM = {"push failed": "Push failed", "conflict": "Merge failed", "commit failed": "Commit failed"}


def push_result(record, has_remote=None):
    """(mark, words) for what became of a sync: pushed, saved locally, failed, the remote unreachable."""
    mark, result = PUSH_TEXT.get(record.get("push"), (WARN, str(record.get("push"))))
    if record.get("push") is None and not (store.has_remote() if has_remote is None else has_remote):
        # nothing to push to: the commit in the local store is the whole job
        mark, result = OK, "saved in the local store (it has no remote)"
    if record.get("fetched") is False:
        mark, result = WARN, result + "; the remote couldn't be reached"
    return mark, result


def sync_lines(label, record):
    when = time.strftime("%Y-%m-%d %H:%M", time.localtime(record.get("ts", 0)))
    mark, result = push_result(record)
    lines = [f"{mark} {label}: {when}, {result}"]
    if record.get("conflicts"):
        lines.append(
            f"      both machines changed {', '.join(record['conflicts'])}; one copy was kept, the other saved"
        )
    if record.get("skipped"):
        lines.append(f"      not synced, looked like a secret: {', '.join(record['skipped'])}")
    return lines


def rules_line(latest):
    """One line on the promoted rules: how many, whether they travel, and what the last sync left behind."""
    folder = claudecode.rules_dir()
    count = len(notefiles.rule_files(folder))
    if not count:
        return f"{IDLE} Promoted rules: none yet (/automem-plus:promote lists the candidates)"
    where = f"{count} in {folder}"
    if not (plugin.feature_on("sync") and store.store_ready()):
        return f"{IDLE} Promoted rules: {where}, on this machine only (sync is off)"
    last = latest.get("rules") or {}
    if last.get("skipped"):
        return f"{WARN} Promoted rules: {where}; not synced, looked like a secret: {', '.join(last['skipped'])}"
    kept = (
        f"; both machines changed {', '.join(last['conflicts'])}, one copy was kept, the other saved"
        if last.get("conflicts")
        else ""
    )
    return f"{OK} Promoted rules: {where}, synced through the store with every sync{kept}"


def project_sync(root):
    """How this project's sync stands, as /automem-plus:status and the viewer both show it: on or off and
    why, its last sync (its own record; the machine's latest when that was this project; else the merge
    base, which every sync rewrites), the notes waiting for reconcile, and the one problem worth a red
    dot, worst first. `record` is the raw last sync, for the status lines."""
    latest = jsonfile.read_json(os.path.join(state.state_dir(), "sync_status.json"), {}) or {}
    on, why = store.sync_status(root) if gitrepo.repo_root(root) else (False, "this folder isn't a git repo")
    rid = gitrepo.repo_hash(root)
    record = jsonfile.read_json(sync.status_path(rid), {}) or (latest if latest.get("repo") == rid else {})
    key = gitrepo.remote_key(root)
    base_file = merge.base_path(key, claudecode.memory_dir(root)) if key else ""
    waiting = sorted({entry["file"] for entry in reconcile.unreconciled(root)})
    remote = store.has_remote() if on and record and record.get("push") is None else None
    last = None
    if record:
        last = {
            "ts": record.get("ts", 0),
            "says": push_result(record, remote)[1],
            "conflicts": record.get("conflicts") or [],
            "skipped": record.get("skipped") or [],
        }
    elif os.path.exists(base_file):  # synced before per-project records existed
        last = {"ts": round(os.path.getmtime(base_file)), "says": "synced", "conflicts": [], "skipped": []}
    problem = ""
    if on:
        if waiting:
            problem = f"{len(waiting)} to reconcile"
        elif last is None:
            problem = "Not synced yet"
        elif record.get("fetched") is False:
            problem = "Store unreachable"
        elif record:
            problem = PUSH_PROBLEM.get(record.get("push"), "") or ("Not pushed yet" if remote else "")
    return {"on": on, "why": why, "problem": problem, "last": last, "waiting": waiting, "record": record}


def describe(root=None, handoff_file=None):
    """/automem-plus:status: is it working here? Everything that otherwise fails silently. One line per
    thing, each starting with a mark, so it reads at a glance without markup or columns.
    With a project root, sync is reported for that project; the machine's latest sync of another
    project is shown as exactly that, so it can't pass for this one's."""
    latest = jsonfile.read_json(os.path.join(state.state_dir(), "sync_status.json"), {}) or {}
    last = jsonfile.read_json(os.path.join(state.state_dir(), "last_session.json"), {}) or {}
    rules = ", ".join(name.replace("_rule", "").replace("_", " ") for name in last.get("rules") or [])
    lines = [
        f"automem-plus {plugin.version()}" + (f" · {os.path.basename(root)}" if root else ""),
        "",
        f"{OK if rules else WARN} Rules: {rules or 'none'}"
        + (
            f" (injected at the last session start, {time.strftime('%Y-%m-%d %H:%M', time.localtime(last['ts']))})"
            if last.get("ts")
            else ""
        ),
    ]
    rid, own = (gitrepo.repo_hash(root) if root else None), False
    if root:
        if handoff_file:
            path = os.path.join(claudecode.memory_dir(root), handoff_file)
            lines.append(
                f"{OK} Handoff: {handoff_file}, updated {ago(os.path.getmtime(path))}"
                if os.path.exists(path)
                else f"{IDLE} Handoff: none yet (/automem-plus:handoff writes {handoff_file})"
            )
        here = project_sync(root)
        on = here["on"]
        lines.append(f"{OK if on else IDLE} Sync here: {'on' if on else 'off'}, {here['why']}")
        own = here["last"] is not None
        if here["record"]:
            lines += sync_lines("Last sync of this project", here["record"])
        elif own:  # synced before per-project records existed: the merge base is rewritten every sync
            when = time.strftime("%Y-%m-%d %H:%M", time.localtime(here["last"]["ts"]))
            lines.append(f"{OK} Last sync of this project: {when}")
        elif on:
            lines.append(f"{IDLE} This project hasn't synced yet; it does at the next session start.")
        waiting = len(here["waiting"])
        if waiting:
            lines.append(
                f"{WARN} Waiting for reconcile: {waiting} note{'' if waiting == 1 else 's'} differed between "
                f"machines (/automem-plus:reconcile has Claude unite them)"
            )
    lines.append(rules_line(latest))
    if not latest:
        lines.append(f"{IDLE} Sync hasn't run on this machine.")
    elif not root:
        lines += sync_lines("Last sync on this machine", latest)
    elif latest.get("repo") != rid and not own:  # proof the store works, when this project has no sync of its own
        lines += sync_lines("Last sync on this machine (another project)", latest)
    return "\n".join(lines)
