#!/usr/bin/env python3
"""UserPromptSubmit hook: the plugin's commands, typed as /automem-plus:<name> or ::automem <name>.

Who answers each one is in automem/commands.py (GROUPS): most are answered here and never reach Claude;
handoff and reconcile reach Claude with extra context; memories passes through to the plugin's mod.
"""

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
# Every prompt runs this hook and almost none is a command: only what tells them apart is imported here,
# the rest once a command is found.
from automem import claudecode, constants, state  # noqa: E402


def block(text):
    """Answer the user directly; the prompt doesn't reach Claude."""
    print(json.dumps({"decision": "block", "reason": text, "suppressOriginalPrompt": True}))


def add_context(text):
    """Let the prompt through to Claude with extra instructions."""
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "UserPromptSubmit", "additionalContext": text}}))


def parse(prompt):
    """(command, arguments) when the prompt is one of the plugin's commands, else None."""
    slash = f"/{constants.PLUGIN_NAME}:"
    if prompt.startswith(slash):
        words = prompt[len(slash) :].split()
    elif prompt.startswith("::"):
        words = prompt[2:].split()
        first = words[0].lower() if words else ""
        if first == "automem":
            words = words[1:]
        elif first == "handoff":
            words = ["handoff"]
        else:
            return None
    else:
        return None
    return (words[0].lower(), words[1:]) if words else ("help", [])


def main():
    if state.disabled():
        return
    data = claudecode.hook_input()
    parsed = parse((data.get("prompt") or "").strip())
    if not parsed:
        return
    command, args = parsed
    from automem import commands

    action, text = commands.route(command, args, data)
    if action == "block":
        block(text)
    elif action == "context":
        add_context(text)


if __name__ == "__main__":
    main()
