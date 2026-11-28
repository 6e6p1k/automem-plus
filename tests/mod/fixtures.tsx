// tests/mod/fixtures.tsx: card.py as the engine beneath the mod would run it, and the shapes it prints.

import type { On, RenderSurface } from "claude-code";
import type { NoteCard, OpenListing } from "../../types";

export const FOLDER = "/config/projects/-work-tally/memory";
export const PATH = `${FOLDER}/ci.md`;

export const CARD: NoteCard = {
  ok: true,
  kind: "note",
  file: "ci.md",
  name: "ci-runs-on-fridays",
  description: "CI only runs on Fridays",
  type: "project",
  body: "CI only runs on Fridays.\n\n**Why:** the runners are shared.",
  updatedAt: "2026-11-27T10:00:00Z",
  stamp: "stamp-1",
  secret: false,
};

export const HANDOFF: NoteCard = {
  ok: true,
  kind: "handoff",
  file: "handoff-main.md",
  name: "handoff-main",
  description: "where the viewer stands",
  type: "project",
  body: "- **Goal:** ship the viewer\n- **Next steps:**\n  1. run the tests",
  updatedAt: "2026-11-28T09:00:00Z",
  stamp: "stamp-h",
  secret: false,
  current: true,
  summary: { goal: "ship the viewer", next: "run the tests" },
};

export const LISTING: OpenListing = {
  ok: true,
  on: true,
  why: "",
  project: "tally",
  folder: FOLDER,
  handoff: "handoff-main.md",
  branch: "main",
  notes: [
    { path: PATH, card: CARD },
    { path: `${FOLDER}/handoff-main.md`, card: HANDOFF },
    {
      path: `${FOLDER}/terse.md`,
      card: { ...CARD, file: "terse.md", name: "terse", description: "Keep replies short", type: "feedback", body: "Short answers.", stamp: "s2" },
    },
    {
      path: `${FOLDER}/key.md`,
      card: { ...CARD, file: "key.md", name: "key", description: "Staging login", type: "reference", body: "see vault", stamp: "s3", secret: true },
    },
  ],
  problems: [],
  index: { exists: true, missing: ["key.md"], dangling: ["gone.md"] },
  stale: ["terse.md"],
  staleDays: 60,
  orphaned: ["handoff-old-branch.md"],
  sync: {
    on: true,
    why: "the repo owner me is yours",
    problem: "1 to reconcile",
    last: { ts: 1795856400, says: "pushed", conflicts: [], skipped: [] },
    waiting: ["ci.md"],
    store: {
      path: "~/.claude/memory-store",
      remote: "git@github.com:me/memory-store.git",
      web: "https://github.com/me/memory-store",
      folder: "github.com__someone__tally",
      folderWeb: "https://github.com/me/memory-store/tree/main/github.com__someone__tally",
    },
  },

};

// What the prompt box holds when the mod reads it; a test sets it and puts it back.
export const promptBox = { text: "", cursor: 0 };

export type Call = { args: readonly string[]; stdin?: string };

const ROOT = { ok: true, on: true, why: "", roots: [`${FOLDER}/`], handoff: "handoff-main.md", project: "tally", branch: "main" };

// Answers card.py by subcommand and keeps what it was asked.
export function cardPy(on: On, calls: Call[], answers: Record<string, unknown> = {}, surfaces: readonly RenderSurface[] = ["desktop"]) {
  on("process.run", (_$, e) => {
    calls.push({ args: e.argv.slice(2), stdin: e.init?.stdin });
    const command = e.argv[2] ?? "";
    const answer =
      command in answers
        ? answers[command]
        : command === "root"
          ? ROOT
          : command === "list"
            ? LISTING
            : command === "change"
              ? { ok: true, card: { ...CARD, description: "CI runs on Mondays", stamp: "stamp-2" } }
              : command === "delete"
                ? { ok: true, indexLines: 1 }
                : CARD;
    const stdout = JSON.stringify(answer);
    return { value: { exitCode: 0, stdout, stderr: "", isStdoutTruncated: false, isStderrTruncated: false } };
  });
  on("session.id", () => ({ value: "session-1" }));
  on("session.root", () => ({ value: "/work/tally" }));
  on("session.cwd", () => ({ value: "/work/tally/other-repo" })); // a shell cd went here: the cards stay with the project
  on("session.surfaces", () => ({ value: surfaces }));
  on("prompt.read", () => ({ value: { ...promptBox } }));
  on("ui.toast", () => ({ value: undefined }));
}
