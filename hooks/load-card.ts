// hooks/load-card.ts: a row's card, read once and shared by every redraw.

import type { EngineInterface } from "claude-code";
import type { Card } from "./card-type";
import { cardJson, RETRY_FAILED_AFTER_MS, sessionFolder } from "./paths";

// By row: the read (shared by redraws that come while it runs) and until when it stands.
const cache = new Map<string, { card: Promise<Card>; until: number }>();

// A note that's gone stays gone for its row: an old row in a resumed session doesn't keep starting python.
const GONE = "this note isn't in memory any more";

// `shown`: the card drawn under Claude's write of the note, which the review counts as the widgets used.
export async function readCardNow($: EngineInterface, path: string, shown = false): Promise<Card> {
  return cardJson<Card>($, ["read", await sessionFolder($), path, ...(shown ? ["--shown"] : [])]);
}

// A card that was read stands; a failed read is tried again after a few seconds, unless the note is gone.
export function loadCard($: EngineInterface, rowId: string, path: string): Promise<Card> {
  const cached = cache.get(rowId);
  if (cached && Date.now() < cached.until) return cached.card;
  const entry = { card: readCardNow($, path), until: Infinity };
  void entry.card.then((c) => {
    if (!c.ok && c.reason !== GONE) entry.until = Date.now() + RETRY_FAILED_AFTER_MS;
  });
  cache.set(rowId, entry);
  return entry.card;
}
