#!/usr/bin/env python3
"""What the plugin's mod (hooks/register.tsx) asks about auto memory; every answer is one JSON line.

    card.py root <cwd>                 {"ok", "on", "why", "roots", "handoff", "project", "branch"}: whether the
                                       widgets show here, and every spelling of this project's memory folder
    card.py read <cwd> <path>          one note as a card, or {"ok": false, "reason"}
    card.py list <cwd> [--opened]      everything the viewer shows; --opened logs that the user opened it
    card.py change <cwd> <path>        stdin {"description"?, "body"?, "type"?, "expected"?}: the user's edit
    card.py delete <cwd> <path>        stdin {"expected"?}: the user deletes the note and its MEMORY.md line

"expected" is the note's stamp as the form showed it; when the note changed since, nothing is written.
The logic is in automem/cards.py.
"""

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from automem import cards  # noqa: E402

USAGE = "usage: card.py root <cwd> | read <cwd> <path> | list <cwd> [--opened] | change|delete <cwd> <path>"


def payload():
    text = sys.stdin.read().strip()
    try:
        value = json.loads(text) if text else {}
    except ValueError:
        return None
    return value if isinstance(value, dict) else None


def main(args):
    command, rest = (args[0], args[1:]) if args else ("", [])
    try:
        if command == "root" and len(rest) == 1:
            return cards.root_info(rest[0])
        if command == "read" and len(rest) == 2:
            return cards.read(*rest)
        if command == "list" and len(rest) in (1, 2):
            return cards.listing(rest[0], opened=rest[1:] == ["--opened"])
        if command in ("change", "delete") and len(rest) == 2:
            body = payload()
            if body is None:
                return cards.fail("stdin must be a JSON object")
            return (cards.change if command == "change" else cards.delete)(*rest, body)
    except (OSError, ValueError) as exc:
        return cards.fail(f"{type(exc).__name__}: {exc}")
    return cards.fail(USAGE)


if __name__ == "__main__":
    print(json.dumps(main(sys.argv[1:]), ensure_ascii=False))
