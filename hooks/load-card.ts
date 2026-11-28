// hooks/load-card.ts

import type { EngineInterface } from "claude-code";
import type { Card } from "./card-type";
import { cardJson, RETRY_FAILED_AFTER_MS } from "./paths";

// One read per row, shared by every redraw, including those that come while it's still running.
const cache = new Map<string, Promise<Card>>();
const failedAt = new Map<string, number>();

export async function readCardNow($: EngineInterface, path: string): Promise<Card> {
  return cardJson<Card>($, ["read", await $.session.cwd(), path]);
}

// A failed read is kept for a few seconds, so redraws don't each start python, and then tried again.
export function loadCard($: EngineInterface, rowId: string, path: string): Promise<Card> {
  const cached = cache.get(rowId);
  const failed = failedAt.get(rowId);
  if (cached && (failed === undefined || Date.now() - failed < RETRY_FAILED_AFTER_MS)) return cached;

  const card = readCardNow($, path).then((c) => {
    if (c.ok) failedAt.delete(rowId);
    else failedAt.set(rowId, Date.now());
    return c;
  });
  cache.set(rowId, card);
  return card;
}
