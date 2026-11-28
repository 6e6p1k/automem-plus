// hooks/paths.ts: running scripts/card.py, and telling which files are this project's memory notes.

import type { EngineInterface } from "claude-code";
import { firstLine, type Failed } from "./card-type";

// The folder card.py works out the project from: where the session started, or where /cd or a worktree
// move took it. A shell cd doesn't move it, so the cards follow the same project as the plugin's hooks.
export function sessionFolder($: EngineInterface): Promise<string> {
  return $.session.root();
}

function cardScript($: EngineInterface): string {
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
// its memory folder a tool's path may use, and the home folder (for @-mentions).
export type ProjectInfo = { on: boolean; roots: readonly string[]; home: string };

type RootAnswer = { ok: true; on: boolean; roots?: string[]; home?: string };

// How long an answer is kept: a retire, an enable or a branch switch shows within this long.
const KEEP_INFO_MS = 30_000;
// A failed card.py call is tried again after this long, so redraws don't each start python.
export const RETRY_FAILED_AFTER_MS = 5000;

let info: { answer: Promise<ProjectInfo | undefined>; until: number } | undefined;

async function askInfo($: EngineInterface): Promise<ProjectInfo | undefined> {
  const r = await cardJson<RootAnswer>($, ["root", await sessionFolder($)]);
  return r.ok ? { on: r.on, roots: r.roots ?? [], home: r.home ?? "" } : undefined;
}

// Asked once and kept a while; rows drawn while the answer is on its way share it.
export function projectInfo($: EngineInterface): Promise<ProjectInfo | undefined> {
  if (info === undefined || Date.now() > info.until) {
    const asked = { answer: askInfo($), until: Date.now() + KEEP_INFO_MS };
    void asked.answer.then((a) => {
      if (a === undefined) asked.until = Date.now() + RETRY_FAILED_AFTER_MS;
    });
    info = asked;
  }
  return info.answer;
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
