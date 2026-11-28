// hooks/actions.ts: what the cards and the viewer do, and the note Claude gets about the user's edits.
//
// Notes are keyed by their path inside the memory folder (`ci.md`), which a tool row and the viewer spell
// the same way even when they reach the folder through different paths. One atom holds what the mod knows
// of each note, and every view reads it: a change shows on its card and in the viewer at once.

import { atom, read, update, type EngineInterface } from "claude-code";
import type { Editing, Listing, NoteCard, NoteState, PendingChange } from "../types";
import { firstLine, type DeleteResult, type EditResult, type ListResult, type NoteChange } from "./card-type";
import { readCardNow } from "./load-card";
import { cardJson, mention, projectInfo, sessionFolder } from "./paths";

const notes = atom(
  { plugin: "automem-plus", key: "notes" } as const,
  {} as Record<string, NoteState>,
  { shape: "notes-1" },
);
const editing = atom({ plugin: "automem-plus", key: "editing" } as const, null as Editing, { shape: "editing-1" });
const listing = atom(
  { plugin: "automem-plus", key: "listing" } as const,
  null as Listing | null,
  { shape: "listing-2" },
);

type $ = EngineInterface;
type Pending = Record<string, PendingChange>;

const without = <T>(record: Record<string, T>, key: string): Record<string, T> => {
  const { [key]: _, ...rest } = record;
  return rest;
};

function toastFailure($: $, what: string, reason: string) {
  $.ui.toast(`${what}: ${firstLine(reason)}`);
}

// Shows one note's new state everywhere: a card, deleted, or unknown (a failed read: its row reads it
// again). The viewer's file list gains or loses it too, so a single change doesn't need a rescan.
async function showNote($: $, file: string, state: NoteState | undefined) {
  await update($, notes, (n): Record<string, NoteState> =>
    state === undefined ? (file in n ? without(n, file) : n) : { ...n, [file]: state },
  );
  const present = state !== undefined && state !== "deleted";
  await update($, listing, (l): Listing | null => {
    if (l === null || !l.on || l.files.includes(file) === present) return l;
    return { ...l, files: present ? [...l.files, file].sort() : l.files.filter((f) => f !== file) };
  });
}

export async function listingLoaded($: $) {
  return (await read($, listing)) !== null;
}

// A turn ended while the viewer was hidden: read the folder when it's drawn again, not on every turn.
let listingStale = false;
export function markListingStale() {
  listingStale = true;
}
export function reloadIfStale($: $) {
  if (!listingStale) return;
  listingStale = false;
  void reloadListing($);
}

let lastStarted = 0;
let lastApplied = 0;
let lastListingJson = "";

// Reads the folder again for the viewer. Until the viewer has loaded once, only a forced reload (opening
// it, ↻) runs. A result is dropped only if a newer one has already been stored, an unchanged result isn't
// stored again (that would redraw the viewer for nothing), and a failed read keeps the last listing; it
// says why only when the user asked for the reload.
export async function reloadListing($: $, force = false, opened = false) {
  if (!force && (await read($, listing)) === null) return;
  const run = ++lastStarted;
  const fresh = await cardJson<ListResult>($, ["list", await sessionFolder($), ...(opened ? ["--opened"] : [])]);
  if (run < lastApplied) return;
  if (!fresh.ok) {
    if (force) toastFailure($, "Couldn't read the memory", fresh.reason);
    return;
  }
  lastApplied = run;
  const json = JSON.stringify(fresh);
  if (json === lastListingJson && !force) return;
  lastListingJson = json;
  if (fresh.on) {
    const { notes: cards, ...meta } = fresh;
    await update($, notes, (n): Record<string, NoteState> => ({
      ...n,
      ...Object.fromEntries(cards.map(({ card }) => [card.file, card])),
    }));
    await update($, listing, (): Listing | null => ({ ...meta, files: cards.map(({ card }) => card.file) }));
  } else await update($, listing, (): Listing | null => fresh);
}

function tell($: $, text: string) {
  return $.session.append({ message: { type: "user", content: [{ type: "text", text }] } });
}

function describe(card: NoteCard) {
  const type = card.type ? `type ${card.type}, ` : "";
  return `${type}description ${JSON.stringify(card.description)}, body ${JSON.stringify(card.body)}`;
}

// Pending changes live in $.store (kept on disk) under the session's id, so a restart or resume keeps them.
async function pendingKey($: $) {
  return `pending:${await $.session.id()}`;
}

async function readPending($: $): Promise<Pending> {
  return ((await $.store.get(await pendingKey($))) ?? {}) as Pending;
}

async function writePending($: $, value: Pending) {
  const key = await pendingKey($);
  if (Object.keys(value).length === 0) await $.store.delete(key);
  else await $.store.set(key, value);
}

async function queue($: $, before: NoteCard, after: NoteCard | "deleted") {
  const p = await readPending($);
  await writePending($, { ...p, [before.file]: { before: p[before.file]?.before ?? before, after } });
}

export function summary({ before, after, rewritten }: PendingChange): string | undefined {
  if (after === "deleted" && rewritten) {
    return (
      `- deleted ${before.file} while you were working (it was: ${describe(before)}), and you then wrote it ` +
      "again. Ask the user whether to keep the note you wrote."
    );
  }
  if (after === "deleted") {
    return (
      `- deleted ${before.file} and its MEMORY.md line (it was: ${describe(before)}). ` +
      "Don't rely on it, and don't save it again unless the user asks."
    );
  }
  if (after.description === before.description && after.body === before.body && after.type === before.type) {
    return undefined;
  }
  return `- edited ${before.file}. It was: ${describe(before)}. It is now: ${describe(after)}. Treat the new text as correct.`;
}

// Puts back what a failed flush took, keeping the oldest `before` for notes changed again meanwhile.
export function restore(taken: Pending, current: Pending): Pending {
  const merged: Pending = { ...taken };
  for (const [file, change] of Object.entries(current)) {
    const old = taken[file];
    merged[file] = old ? { ...change, before: old.before } : change;
  }
  return merged;
}

// On the user's next prompt: one note to Claude about every hand edit since its last turn.
export async function flushPending($: $) {
  const taken = await readPending($);
  await writePending($, {});
  const lines = Object.values(taken)
    .map(summary)
    .filter((line): line is string => line !== undefined);
  if (lines.length === 0) return;

  let refused: string | undefined;
  try {
    const sent = await tell(
      $,
      `Since your last turn, the user changed auto-memory notes by hand (from the automem-plus cards):\n${lines.join("\n")}`,
    );
    refused = sent.deny;
  } catch (err) {
    refused = String(err);
  }
  if (refused !== undefined) {
    await writePending($, restore(taken, await readPending($)));
    throw new Error(refused);
  }
}

// Opens Edit or Delete with the note as it is on disk now, not as the card first drew it.
export async function startEditing($: $, rowId: string, path: string, mode: "edit" | "confirm-delete") {
  const card = await readCardNow($, path);
  if (!card.ok) {
    toastFailure($, "Can't open this note", card.reason);
    return;
  }
  await showNote($, card.file, card); // the form, on a row or in the viewer, reads it
  await update($, editing, (): Editing => ({ rowId, path, mode }));
}

export function closeEditing($: $) {
  return update($, editing, (): Editing => null);
}

// After Claude's own Write or Edit: show the note as it is now, forget the user's queued change (Claude
// had to read the file to write it), and close a form left open on that note.
export async function afterModelWrite($: $, path: string, file: string) {
  const card = await readCardNow($, path, true);
  await showNote($, file, card.ok ? card : undefined);
  // A queued edit is moot: Claude read the file to write it. A queued delete isn't: writing a file needs no
  // read, so Claude may have put back a note the user had just deleted, and it's told so.
  const p = await readPending($);
  const queued = p[file];
  if (queued?.after === "deleted") await writePending($, { ...p, [file]: { ...queued, rewritten: true } });
  else if (queued) await writePending($, without(p, file));
  await update($, editing, (e): Editing => (e?.path === path ? null : e));
}

// What a successful edit or delete does next: show it everywhere, queue it for Claude, close the form.
async function afterUserChange($: $, before: NoteCard, after: NoteCard | "deleted") {
  await showNote($, before.file, after);
  await queue($, before, after);
  await closeEditing($);
  $.ui.toast(`Memory note ${after === "deleted" ? "deleted" : "updated"}. Claude hears about it with your next message.`);
}

export async function changeNote($: $, path: string, before: NoteCard, change: NoteChange): Promise<boolean> {
  if (change.description === undefined && change.body === undefined && change.type === undefined) {
    await closeEditing($);
    return true;
  }
  const r = await cardJson<EditResult>(
    $,
    ["change", await sessionFolder($), path],
    JSON.stringify({ ...change, expected: before.stamp }),
  );
  if (!r.ok) {
    toastFailure($, "Not saved", r.reason);
    return false;
  }
  await afterUserChange($, before, r.card);
  return true;
}

export async function deleteNote($: $, path: string, card: NoteCard) {
  const r = await cardJson<DeleteResult>(
    $,
    ["delete", await sessionFolder($), path],
    JSON.stringify({ expected: card.stamp }),
  );
  if (!r.ok) {
    toastFailure($, "Not deleted", r.reason);
    return;
  }
  await afterUserChange($, card, "deleted");
}

// "Add to context": puts the note's path in the prompt box as an @-mention. On send, Claude Code attaches
// the file itself, as it does any @-mention, so the user sees exactly what goes along.
export async function addToContext($: $, path: string) {
  const at = mention(path, (await projectInfo($))?.home ?? "");
  const box = await $.prompt.read();
  const before = box.text.slice(0, box.cursor);
  const lead = before !== "" && !/\s$/.test(before) ? " " : ""; // glued to a word, it isn't a mention
  const filled = await $.prompt.fill({ text: `${lead}${at} `, mode: "insert" });
  if (filled.isFilled) void cardJson($, ["log", await sessionFolder($), "attached"]); // for the review
  $.ui.toast(filled.isFilled ? "Added to your message; say what to do with the note." : `Type ${at} in your message to attach the note.`);
}
