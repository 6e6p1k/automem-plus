import { expect, test } from "claude-code/testing";
import { lastSyncText, shortWhen, syncBadge } from "../../hooks/sync-view";
import type { SyncInfo } from "../../types";

const NOW = Date.UTC(2026, 10, 28, 15, 0) ;
const TS = Math.round(Date.UTC(2026, 10, 28, 12, 0) / 1000);
const ON: SyncInfo = { on: true, why: "the repo owner me is yours", lines: [], waiting: [], remote: true, last: { ts: TS, push: "pushed", fetched: true, conflicts: [], skipped: [] } };

test("the badge says the worst thing first", () => {
  expect(syncBadge({ ...ON, on: false }, NOW)).toEqual({ tone: "inactive", label: "Sync off" });
  expect(syncBadge({ ...ON, waiting: [{ file: "a.md", kept: "local" }] }, NOW).label).toBe("1 to reconcile");
  expect(syncBadge({ ...ON, last: undefined }, NOW).label).toBe("Not synced yet");
  expect(syncBadge({ ...ON, last: { ...ON.last!, fetched: false } }, NOW)).toEqual({ tone: "warning", label: "Store unreachable" });
  expect(syncBadge({ ...ON, last: { ...ON.last!, push: "push failed" } }, NOW).label).toBe("Push failed");
  expect(syncBadge({ ...ON, last: { ...ON.last!, push: null } }, NOW).label).toBe("Not pushed yet");
  expect(syncBadge({ ...ON, remote: false, last: { ...ON.last!, push: null } }, NOW).tone).toBe("success");
  expect(syncBadge(ON, NOW)).toEqual({ tone: "success", label: `Synced ${shortWhen(TS, NOW)}` });
});

test("a sync today shows its time, an older one its day", () => {
  expect(shortWhen(TS, NOW)).toMatch(/^\d\d:\d\d$/);
  expect(shortWhen(TS - 3 * 86400, NOW)).toBe("25 Nov");
});

test("the last sync in words", () => {
  expect(lastSyncText(ON)).toMatch(/^Last sync 28 Nov at \d\d:\d\d, pushed$/);
  expect(lastSyncText({ ...ON, remote: false, last: { ...ON.last!, push: null } })).toContain("saved in the local store");
  expect(lastSyncText({ ...ON, last: undefined })).toBeUndefined();
});
