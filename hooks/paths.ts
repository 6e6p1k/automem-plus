// hooks/paths.ts: running scripts/card.py, and telling which files are this project's memory notes.

import type { EngineInterface } from "claude-code";
import { firstLine, type Failed } from "./card-type";

export function cardScript($: EngineInterface): string {
  return `${$.plugin.root}/scripts/card.py`;
}

// Runs card.py (automem/cards.py behind a JSON CLI) and reads what it prints. Anything that goes wrong
// (no python3, a crash, bad output) comes back as { ok: false, reason }.
export async function cardJson<T>($: EngineInterface, args: string[], stdin?: string): Promise<T | Failed> {
  try {
    const { exitCode, stdout, stderr } = await $.process.run(["python3", cardScript($), ...args], { stdin });
    if (exitCode !== 0) return { ok: false, reason: firstLine(stderr) || firstLine(stdout) || `card.py exited ${exitCode}` };
    return JSON.parse(stdout) as T;
  } catch (err) {
    return { ok: false, reason: String(err) };
  }
}

// What card.py root says about the session's project: whether the widgets show here, every spelling of
// its memory folder a tool's path may use, and this branch's handoff note.
export type ProjectInfo = { on: boolean; why: string; roots: readonly string[]; handoff: string; home: string };

type RootAnswer = { ok: true; on: boolean; why: string; roots?: string[]; handoff?: string; home?: string };

let info: Promise<ProjectInfo | undefined> | undefined;
let askedAt = 0;
// How long an answer is kept: a retire, an enable or a branch switch shows within this long.
export const KEEP_INFO_MS = 30_000;
// A failed answer is kept this long, so redraws don't each start python, and then asked again.
export const RETRY_FAILED_AFTER_MS = 5000;

async function askInfo($: EngineInterface): Promise<ProjectInfo | undefined> {
  const r = await cardJson<RootAnswer>($, ["root", await $.session.cwd()]);
  if (!r.ok) return undefined;
  return { on: r.on, why: r.why, roots: r.roots ?? [], handoff: r.handoff ?? "", home: r.home ?? "" };
}

// Asked once; rows drawn while the answer is on its way share it.
export function projectInfo($: EngineInterface): Promise<ProjectInfo | undefined> {
  const age = Date.now() - askedAt;
  if (info === undefined || age > KEEP_INFO_MS) {
    askedAt = Date.now();
    info = askInfo($).then((asked) => {
      if (asked === undefined) askedAt = Date.now() - KEEP_INFO_MS + RETRY_FAILED_AFTER_MS;
      return asked;
    });
  }
  return info;
}

// Forgets the answer, so the next row asks again (after the user retires or enables the widgets).
export function forgetProjectInfo() {
  info = undefined;
}

// The file's path inside the memory folder, or undefined when it isn't one of this project's notes.
export const notePath = (project: ProjectInfo | undefined, path?: string): string | undefined => {
  if (project === undefined || !project.on || path === undefined) return undefined;
  const root = project.roots.find((r) => path.startsWith(r));
  if (root === undefined) return undefined;
  const inside = path.slice(root.length);
  return inside.endsWith(".md") && !inside.split("/").includes("..") ? inside : undefined;
};

export const INDEX_FILE = "MEMORY.md";

// A file as an @-mention, the way Claude Code reads one: ~ for the home folder, quoted when it has a space.
export const mention = (path: string, home: string) => {
  const short = home && path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
  return /\s/.test(short) ? `@"${short}"` : `@${short}`;
};
