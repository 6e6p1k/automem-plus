import json
import os
import subprocess
import sys
import time

import pytest
from automem import (
    cards,
    claudecode,
    commands,
    constants,
    gitrepo,
    handoff,
    jsonfile,
    notefiles,
    notes,
    plugin,
    review,
    state,
    store,
    sync,
    usage,
)
from helpers import FAKE_API_KEY_LINE, SCRIPTS, git, read, run_hook, write

NOTE = """---
name: ci-runs-on-fridays
description: CI only runs on Fridays
metadata:
  type: project
  origin: told in passing
---

CI only runs on Fridays.

**Why:** the runners are shared.
"""

INDEX = """- [CI on Fridays](ci.md) — CI only runs on Fridays
- [Gone](gone.md) — points at nothing
"""


@pytest.fixture
def folder(repo):
    path = claudecode.memory_dir(repo)
    os.makedirs(path)
    write(os.path.join(path, "ci.md"), NOTE)
    write(os.path.join(path, constants.INDEX_FILE), INDEX)
    return path


def cli(*args, stdin=""):
    proc = subprocess.run(
        [sys.executable, os.path.join(SCRIPTS, "card.py"), *args], input=stdin, capture_output=True, text=True
    )
    assert proc.returncode == 0, proc.stderr
    return json.loads(proc.stdout)


def test_parse_reads_the_built_in_note_format():
    fields, body = notes.parse(NOTE)
    assert fields == {"name": "ci-runs-on-fridays", "description": "CI only runs on Fridays", "type": "project"}
    assert body.startswith("\nCI only runs on Fridays.")
    assert notes.parse("no frontmatter at all\n") == ({}, "no frontmatter at all\n")
    assert notes.parse('---\ndescription: "a: b"\ntype: user\n---\nx')[0] == {"description": "a: b", "type": "user"}


def test_render_changes_only_what_was_edited():
    same = notes.render(NOTE)
    assert same == NOTE
    edited = notes.render(NOTE, description="CI runs on  Fridays\nand Mondays", kind="feedback")
    assert "description: CI runs on Fridays and Mondays\n" in edited
    assert "  type: feedback\n  origin: told in passing\n" in edited and edited.endswith("the runners are shared.\n")
    assert notes.render(NOTE, body="Only Mondays now.") == NOTE.split("\n\n")[0] + "\n\nOnly Mondays now.\n"
    assert 'description: "needs: quotes"' in notes.render(NOTE, description="needs: quotes")
    folded = "---\nname: x\ndescription: >\n  a long\n  folded one\ntype: user\n---\nbody\n"
    assert notes.render(folded, description="short") == "---\nname: x\ndescription: short\ntype: user\n---\nbody\n"
    bare = notes.render("---\nname: x\n---\nbody\n", description="d", kind="user")
    assert bare == "---\nname: x\ndescription: d\nmetadata:\n  type: user\n---\nbody\n"
    assert notes.render("just text\n", body="new") == "new\n"


def test_root_says_where_the_widgets_show(repo, folder, monkeypatch):
    info = cards.root_info(repo)
    assert info["on"] and info["handoff"] == handoff.handoff_name(gitrepo.branch(repo))
    assert f"{os.path.realpath(folder)}/" in info["roots"]
    assert cli("root", repo) == info
    plugin.set_feature("memory_ui", False)
    off = cards.root_info(repo)
    assert not off["on"] and "retired" in off["why"] and "roots" not in off
    plugin.set_feature("memory_ui", True)
    monkeypatch.setenv("CLAUDE_CODE_DISABLE_AUTO_MEMORY", "1")
    assert cards.root_info(repo)["why"] == "auto memory is off for this project"


def test_a_worktree_shows_the_main_checkouts_memory(repo, folder, env):
    tree = str(env / "tree")
    git("worktree", "add", "-q", "-b", "feature/x", tree, cwd=repo)
    info = cards.root_info(tree)
    assert info["handoff"] == "handoff-feature-x.md" and f"{os.path.realpath(folder)}/" in info["roots"]


def test_read_draws_notes_handoffs_and_secrets(repo, folder):
    card = cards.read(repo, os.path.join(folder, "ci.md"))
    assert card["ok"] and card["kind"] == "note" and card["type"] == "project"
    assert card["description"] == "CI only runs on Fridays" and card["body"].startswith("CI only runs")
    assert card["stamp"] == notefiles.digest(read(os.path.join(folder, "ci.md")).encode()) and not card["secret"]
    name = handoff.handoff_name(gitrepo.branch(repo))
    write(
        os.path.join(folder, name),
        "---\nname: h\ndescription: where we are\n---\n\n- **Goal:** ship the viewer\n"
        "- **Next steps:**\n  1. run the tests\n  2. commit\n",
    )
    handoff_card = cards.read(repo, os.path.join(folder, name))
    assert handoff_card["kind"] == "handoff" and handoff_card["current"]
    assert handoff_card["summary"] == {"goal": "ship the viewer", "next": "run the tests"}
    write(os.path.join(folder, name), "- **Goal:** fix `load_card` in *paths*\n\n## Next steps\n\n1. rerun `pytest`\n")
    assert cards.read(repo, os.path.join(folder, name))["summary"] == {
        "goal": "fix `load_card` in *paths*",  # markdown kept: the mod draws or strips it
        "next": "rerun `pytest`",
    }
    write(os.path.join(folder, "key.md"), FAKE_API_KEY_LINE + "\n")
    assert cards.read(repo, os.path.join(folder, "key.md"))["secret"]
    assert cards.read(repo, os.path.join(folder, constants.INDEX_FILE))["kind"] == "index"
    assert not cards.read(repo, os.path.join(repo, "a.txt"))["ok"]
    assert not cards.read(repo, os.path.join(folder, "..", "escape.md"))["ok"]


def test_listing_has_the_index_health_handoffs_and_sync(repo, folder):
    write(os.path.join(folder, "loose.md"), "---\nname: loose\ndescription: no index line\n---\nx\n")
    write(os.path.join(folder, "handoff-merged-branch.md"), "old state\n")
    data = cli("list", repo, "--opened")
    assert data["on"] and data["project"] == os.path.basename(repo)
    assert sorted(n["card"]["file"] for n in data["notes"]) == ["ci.md", "handoff-merged-branch.md", "loose.md"]
    assert data["index"] == {
        "exists": True,
        "missing": ["handoff-merged-branch.md", "loose.md"],
        "dangling": ["gone.md"],
    }
    assert data["orphaned"] == ["handoff-merged-branch.md"]
    assert data["staleDays"] == constants.STALE_DAYS and "lines" not in data["sync"]
    assert not data["sync"]["on"] and "no store" in data["sync"]["why"] and data["sync"]["waiting"] == []
    assert [u["event"] for u in usage.read_usage() if u["feature"] == "memory_ui"] == ["opened"]
    plain = cards.listing(repo)
    assert plain["notes"] == data["notes"] and len(usage.read_usage()) == 1  # only --opened logs


def test_listing_marks_notes_nobody_opened(repo, folder):
    usage.remember_repo(repo)
    old = time.time() - (constants.STALE_DAYS + 1) * constants.DAY
    os.utime(os.path.join(folder, "ci.md"), (old, old))
    assert cards.listing(repo)["stale"] == ["ci.md"]


def test_an_edit_is_checked_backed_up_and_written(repo, folder):
    path = os.path.join(folder, "ci.md")
    stamp = cards.read(repo, path)["stamp"]
    stale = cards.change(repo, path, {"description": "x", "expected": "not-the-stamp"})
    assert stale == {"ok": False, "reason": cards.CHANGED} and read(path) == NOTE
    assert not cards.change(repo, path, {"type": "opinion", "expected": stamp})["ok"]
    done = cards.change(repo, path, {"description": "CI runs on Mondays", "body": "Mondays.", "expected": stamp})
    assert done["ok"] and done["card"]["description"] == "CI runs on Mondays" and done["card"]["body"] == "Mondays."
    assert "  origin: told in passing\n" in read(path)
    backups = os.path.join(state.state_dir(), "backups")
    saved = [os.path.join(b, n) for b, _, names in os.walk(backups) for n in names]
    assert len(saved) == 1 and read(saved[0]) == NOTE and "before-hand-edit" in saved[0]
    again = cards.change(repo, path, {"description": "CI runs on Mondays", "expected": done["card"]["stamp"]})
    assert again["ok"] and len([n for _, _, names in os.walk(backups) for n in names]) == 1  # no change, no write
    assert [u["event"] for u in usage.read_usage() if u["feature"] == "memory_ui"] == ["edited"]
    index = cards.change(repo, os.path.join(folder, constants.INDEX_FILE), {"body": "x"})
    assert not index["ok"] and "MEMORY.md" in index["reason"]
    assert not cards.change(repo, os.path.join(repo, "a.txt"), {"body": "x"})["ok"]


def test_a_delete_takes_the_note_and_its_index_line(repo, folder):
    path = os.path.join(folder, "ci.md")
    out = cli("delete", repo, path, stdin=json.dumps({"expected": cards.read(repo, path)["stamp"]}))
    assert out == {"ok": True, "indexLines": 1}
    assert not os.path.exists(path) and read(os.path.join(folder, constants.INDEX_FILE)) == INDEX.splitlines(True)[1]
    saved = {n for _, _, names in os.walk(os.path.join(state.state_dir(), "backups")) for n in names}
    assert saved == {"ci.md", constants.INDEX_FILE}
    assert cli("delete", repo, path, stdin="{}")["reason"] == "this note isn't in memory any more"


def test_nothing_is_written_where_the_widgets_are_off(repo, folder):
    plugin.set_feature("memory_ui", False)
    path = os.path.join(folder, "ci.md")
    out = cards.delete(repo, path, {})
    assert not out["ok"] and "retired" in out["reason"] and os.path.exists(path)
    assert cards.listing(repo) == {"ok": True, "on": False, "why": cards.root_info(repo)["why"]}


def test_the_cli_refuses_bad_input(repo, folder):
    assert cli("change", repo, os.path.join(folder, "ci.md"), stdin="[1]")["reason"] == "stdin must be a JSON object"
    assert cli("nonsense")["reason"].startswith("usage: card.py")


def test_memories_passes_to_the_mod_and_says_why_without_it(repo, env):
    assert run_hook("prompt.py", {"session_id": "m", "cwd": repo, "prompt": "/automem-plus:memories"}) is None
    out = run_hook("prompt.py", {"session_id": "m", "cwd": repo, "prompt": "::automem memories"})
    assert out["decision"] == "block" and out["reason"] == commands.VIEWER_WITHOUT_MOD


def test_review_judges_the_widgets_from_when_they_first_worked_here(repo, folder, env):
    now = time.time()
    old_log = [{"ts": now - 400 * constants.DAY, "feature": "session", "event": "start"}]
    never = review.metrics(old_log, now)["memory_ui"]  # an old log, but the widgets never ran here
    assert never.sample == 0 and "not working here yet" in never.detail
    cards.root_info(repo)  # the first card drawn: the widgets work here from now
    young = review.metrics(old_log, now)["memory_ui"]
    assert young.sample == 0 and "< 30 days" in young.detail  # an upgrade doesn't get "retire?" at once
    jsonfile.write_json(os.path.join(state.state_dir(), cards.FIRST_SEEN), {"ts": now - 40 * constants.DAY})
    unused = review.metrics(old_log, now)["memory_ui"]
    assert (unused.value, unused.sample) == (0, 1)
    assert review.verdict(plugin.features()["memory_ui"], unused.value, unused.sample).startswith("retire?")
    cli("read", repo, os.path.join(folder, "ci.md"), "--shown")  # a card under Claude's write counts
    cli("log", repo, "attached")
    used = review.metrics(usage.read_usage(), now)["memory_ui"]
    assert used.value == 2 and "1 cards shown" in used.detail
    assert review.verdict(plugin.features()["memory_ui"], used.value, used.sample) == "keep"
    assert not cards.log(repo, "anything")["ok"]


def test_web_and_folder_links_for_the_stores_host():
    assert cards.web_url("git@github.com:Me/Store.git") == "https://github.com/Me/Store"
    assert cards.web_url("https://token@github.com/Me/Store.git") == "https://github.com/Me/Store"
    assert cards.web_url("ssh://git@gitlab.com:2222/a/b.git") == "https://gitlab.com/a/b"
    assert cards.web_url("/srv/git/store.git") == ""
    assert cards.folder_url("https://github.com/Me/S", "main", "x") == "https://github.com/Me/S/tree/main/automem/x"
    assert cards.folder_url("https://gitlab.com/Me/S", "main", "x") == "https://gitlab.com/Me/S/-/tree/main/automem/x"
    assert cards.folder_url("https://git.corp.example/Me/S", "main", "x") == ""  # an unknown host's layout
    assert cards.folder_url("https://github.com/Me/S", None, "x") == ""  # a detached store has no branch


def test_listing_says_where_and_when_this_project_synced(repo, folder):
    store.create_store("init")
    store.add_owner("me")
    sync.run(repo, lock_wait=1)
    info = cards.listing(repo)["sync"]
    assert info["on"] and info["problem"] == "" and info["waiting"] == []
    assert info["last"]["says"] == "saved in the local store (it has no remote)" and info["last"]["ts"] > 0
    assert info["store"]["folder"] == "github.com__me__tally" and info["store"]["web"] == ""
    assert info["store"]["path"].endswith("store")
    git("remote", "add", "origin", "https://user:secret@github.com/me/memory-store.git", cwd=state.store_dir())
    place = cards.listing(repo)["sync"]["store"]
    assert place["remote"] == "https://github.com/me/memory-store.git"  # the credentials never reach the screen
    assert place["web"] == "https://github.com/me/memory-store"


def test_index_links_read_every_spelling_of_a_note():
    assert notes.index_links("- [A](a.md) and [B](./sub/b.md) and [C](<c.md>)") == {"a.md", "sub/b.md", "c.md"}
    assert notes.index_link("- [B](./b.md) — b") == "b.md" and notes.index_link("no link") is None


def test_a_memory_folder_set_with_a_trailing_slash_is_one_folder(repo, env):
    import json as _json

    custom = env / "notes"
    custom.mkdir()
    os.makedirs(os.path.join(repo, ".claude"), exist_ok=True)
    write(os.path.join(repo, ".claude", "settings.local.json"), _json.dumps({"autoMemoryDirectory": f"{custom}/"}))
    assert claudecode.memory_dir(repo) == str(custom)
    write(str(custom / "ci.md"), NOTE)
    note = cards.listing(repo)["notes"][0]
    assert note["path"] == f"{custom}/ci.md" and cards.read(repo, note["path"])["ok"]


def test_windows_line_ends_are_read_and_kept():
    crlf = NOTE.replace("\n", "\r\n")
    fields, body = notes.parse(crlf)
    assert fields["description"] == "CI only runs on Fridays" and body.startswith("\nCI only runs")
    edited = notes.render(crlf, description="CI on Mondays")
    assert "description: CI on Mondays\r\n" in edited and "\n" not in edited.replace("\r\n", "")
    assert edited.count("---") == 2  # no second frontmatter block


@pytest.mark.parametrize(
    "written,read",
    [
        ("description: >-\n  a long\n  folded one\n", "a long folded one"),
        ("description: |\n  line one\n  line two\n", "line one\nline two"),
        ("description: first\n  and second\n", "first and second"),
        ('description: "quoted\n  over two"\n', "quoted over two"),
    ],
)
def test_a_description_over_several_lines_reads_whole_and_is_rewritten_on_one(written, read):
    text = f"---\nname: x\n{written}metadata:\n  type: user\n---\n\nbody\n"
    assert notes.parse(text)[0] == {"name": "x", "description": read, "type": "user"}
    edited = notes.render(text, description="new: one line")
    assert edited == '---\nname: x\ndescription: "new: one line"\nmetadata:\n  type: user\n---\n\nbody\n'
