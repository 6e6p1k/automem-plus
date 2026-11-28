#!/usr/bin/env python3
"""Live check of the plugin in real headless Claude Code sessions on Haiku (a few cents a run).

    python3 tests/live/haiku_check.py [--keep] [--budget 0.05]

It copies this checkout's files (uncommitted changes included) into a scratch folder, makes a scratch git
project, and runs `claude -p --model haiku --plugin-dir <copy> --setting-sources project,local` there, so
an installed automem-plus (enabled in user settings) stays out of it. AUTOMEM_STATE and AUTOMEM_STORE
point into the scratch folder; the scratch project's auto-memory folder under ~/.claude/projects is
deleted at the end. No permission is granted to the sessions: a write Claude Code refuses is reported.

What it checks:
- /automem-plus:memories is answered by the mod (no model turn), and logs memory_ui opened;
- ::automem memories is caught by the mod before the prompt hook;
- the command hooks still answer beside the module (/automem-plus:status);
- a note Claude saves lands in the memory folder, card.py reads it as a card, and the debug log has
  no failed hook of automem-plus.
Not covered: what the cards look like and pressing their buttons (there's no surface headless);
the mod's own tests do that (claude plugin test .).
"""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
# The engine's own lines about a plugin's hook or module ("automem-plus: ui.render hook skipped: ...") and
# any error line naming the plugin; the rules' own text (which says "failed") is not one of them.
FAILED_HOOK = re.compile(
    r"\[ERROR\][^\n]*automem-plus|automem-plus(@\w+)?: [^\n]*\b(skipped|refused|threw|did not load)\b"
)


def copy_checkout(dest):
    files = subprocess.run(
        ["git", "ls-files", "-co", "--exclude-standard"], cwd=REPO, capture_output=True, text=True, check=True
    ).stdout.splitlines()
    for rel in files:
        src = os.path.join(REPO, rel)
        if os.path.isfile(src):
            os.makedirs(os.path.dirname(os.path.join(dest, rel)), exist_ok=True)
            shutil.copy2(src, os.path.join(dest, rel))


def git(*args, cwd):
    subprocess.run(
        ["git", "-c", "user.name=live", "-c", "user.email=live@example.invalid", *args],
        cwd=cwd,
        check=True,
        capture_output=True,
    )


def make_project(path):
    os.makedirs(path)
    git("init", "-q", "-b", "main", cwd=path)
    with open(os.path.join(path, "tally.py"), "w") as f:
        f.write("print('tally')\n")
    git("add", "-A", cwd=path)
    git("commit", "-qm", "init", cwd=path)
    git("remote", "add", "origin", "git@github.com:someone/live-check.git", cwd=path)


def memory_folder(project):
    config = os.path.expanduser(os.environ.get("CLAUDE_CONFIG_DIR") or "~/.claude")
    return os.path.join(config, "projects", re.sub(r"[^A-Za-z0-9]", "-", os.path.realpath(project)), "memory")


class Run:
    def __init__(self, scratch, plugin, project, budget):
        self.scratch, self.plugin, self.project, self.budget = scratch, plugin, project, budget
        self.env = dict(
            os.environ, AUTOMEM_STATE=os.path.join(scratch, "state"), AUTOMEM_STORE=os.path.join(scratch, "store")
        )
        self.env.pop("AUTOMEM_DISABLE", None)
        self.cost, self.number, self.results = 0.0, 0, []

    def claude(self, prompt):
        self.number += 1
        log = os.path.join(self.scratch, f"debug-{self.number}.log")
        argv = [
            "claude", "-p", "--model", "haiku", "--plugin-dir", self.plugin, "--setting-sources", "project,local",
            "--output-format", "json", "--max-budget-usd", str(self.budget), "--debug-file", log, prompt,
        ]  # fmt: skip
        proc = subprocess.run(argv, cwd=self.project, env=self.env, capture_output=True, text=True, timeout=300)
        try:
            out = json.loads(proc.stdout)
        except ValueError:
            out = {"result": proc.stdout.strip() or proc.stderr.strip()}
        out["cost"] = float(out.get("total_cost_usd") or 0)
        self.cost += out["cost"]
        with open(log, errors="replace") if os.path.exists(log) else open(os.devnull) as f:
            debug = f.read()
        return out, debug

    def check(self, name, passed, detail=""):
        self.results.append((name, bool(passed)))
        print(f"{'PASS' if passed else 'FAIL'}  {name}" + (f"\n      {detail}" if detail and not passed else ""))

    def usage(self, feature):
        path = os.path.join(self.env["AUTOMEM_STATE"], "usage.jsonl")
        if not os.path.exists(path):
            return []
        with open(path) as f:
            return [r for r in map(json.loads, f) if r.get("feature") == feature]


def failed_hooks(debug):
    return sorted({line.strip()[:200] for line in debug.splitlines() if FAILED_HOOK.search(line)})


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--keep", action="store_true", help="keep the scratch folder and memory folder")
    parser.add_argument("--budget", type=float, default=0.05, help="max USD per session")
    args = parser.parse_args()

    scratch = tempfile.mkdtemp(prefix="automem-live-")
    plugin, project = os.path.join(scratch, "plugin"), os.path.join(scratch, "project")
    copy_checkout(plugin)
    make_project(project)
    folder = memory_folder(project)
    run = Run(scratch, plugin, project, args.budget)
    print(f"scratch: {scratch}")
    try:
        out, debug = run.claude("/automem-plus:memories")
        run.check(
            "/automem-plus:memories is answered by the mod, without a model turn (headless: no pane to draw)",
            "No pane can be drawn here" in str(out.get("result")) and out["cost"] == 0,
            f"result: {str(out.get('result'))[:300]}; cost {out['cost']}",
        )
        run.check(
            "opening the viewer logs memory_ui opened", [u["event"] for u in run.usage("memory_ui")] == ["opened"]
        )
        run.check("no failed automem-plus hook (viewer)", not failed_hooks(debug), "; ".join(failed_hooks(debug)))

        out, debug = run.claude("::automem memories")
        result = str(out.get("result"))
        run.check(
            "::automem memories never reaches the prompt hook's no-mod answer",
            "mod didn't load" not in result and len(run.usage("memory_ui")) == 2,
            f"result: {result[:300]}; memory_ui events: {len(run.usage('memory_ui'))}",
        )

        out, debug = run.claude("/automem-plus:status")
        run.check(
            "the command hooks answer beside the module",
            "automem-plus" in str(out.get("result")) and "Sync here" in str(out.get("result")),
            f"result: {str(out.get('result'))[:300]}",
        )

        out, debug = run.claude(
            "Remember this about the project: CI only runs on Fridays. Save it to auto memory now, then reply done."
        )
        notes = sorted(n for n in os.listdir(folder) if n.endswith(".md")) if os.path.isdir(folder) else []
        saved = [n for n in notes if n != "MEMORY.md"]
        run.check(
            "Claude saved a note to the memory folder",
            saved,
            f"folder {folder}: {notes}; {str(out.get('result'))[:300]}",
        )
        if saved:
            card = subprocess.run(
                [
                    sys.executable,
                    os.path.join(plugin, "scripts", "card.py"),
                    "read",
                    project,
                    os.path.join(folder, saved[0]),
                ],
                capture_output=True,
                text=True,
                env=run.env,
            )
            parsed = json.loads(card.stdout or "{}")
            run.check(
                "card.py reads it as a card", parsed.get("ok") and parsed.get("kind") == "note", card.stdout[:300]
            )
        run.check("no failed automem-plus hook (note write)", not failed_hooks(debug), "; ".join(failed_hooks(debug)))
        run.check(
            "the module loaded",
            "register.tsx" in debug or "automem-plus" in debug,
            "nothing about the plugin in the debug log",
        )
    finally:
        print(f"\n{sum(p for _, p in run.results)} of {len(run.results)} passed · about ${run.cost:.4f} (an estimate)")
        if not args.keep:
            shutil.rmtree(scratch, ignore_errors=True)
            if os.path.isdir(folder) and "automem-live-" in os.path.basename(os.path.dirname(folder)):
                shutil.rmtree(os.path.dirname(folder), ignore_errors=True)
    return 0 if run.results and all(p for _, p in run.results) else 1


if __name__ == "__main__":
    sys.exit(main())
