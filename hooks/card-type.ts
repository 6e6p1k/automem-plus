// hooks/card-type.ts: what card.py answers, and small helpers over it.

import type { ListAnswer, NoteCard } from "../types";
import { plainText } from "./markdown";

export type Failed = { ok: false; reason: string };

export type Card = NoteCard | Failed;

export type ListResult = ListAnswer | Failed;

export type EditResult = { ok: true; card: NoteCard } | Failed;

export type DeleteResult = { ok: true; indexLines: number } | Failed;

// What the edit form changes; a field left undefined is kept as it is.
export type NoteChange = { description?: string; body?: string; type?: string };

export const TYPES = ["user", "feedback", "project", "reference"] as const;

// The first non-blank line: what a toast or a one-line reason shows.
export const firstLine = (s: string) => s.split("\n").find((l) => l.trim() !== "") ?? s;

// The line a card leads with: a handoff's goal (markdown, drawn plain), a note's description, else its name.
export const headline = (card: NoteCard) =>
  (card.kind === "handoff" && card.summary?.goal ? plainText(card.summary.goal) : undefined) ||
  card.description ||
  card.name;
