import { expect, test } from "claude-code/testing";
import { lastSyncText } from "../../hooks/sync-view";
import type { SyncInfo } from "../../types";

const TS = Math.round(Date.UTC(2026, 10, 28, 12, 0) / 1000);
const ON: SyncInfo = {
  on: true,
  why: "the repo owner me is yours",
  problem: "",
  last: { ts: TS, says: "pushed", conflicts: [], skipped: [] },
  waiting: [],
};

test("the last sync in words: when, and what card.py says became of it", () => {
  expect(lastSyncText(ON)).toMatch(/^Last sync 28 Nov at \d\d:\d\d, pushed$/);
  expect(lastSyncText({ ...ON, last: null })).toBeUndefined();
});
