import { expect, test } from "claude-code/testing";
import { lastSyncText, syncProblem } from "../../hooks/sync-view";
import type { SyncInfo } from "../../types";

const TS = Math.round(Date.UTC(2026, 10, 28, 12, 0) / 1000);
const LAST = { ts: TS, push: "pushed", fetched: true, conflicts: [], skipped: [] };
const ON: SyncInfo = { on: true, why: "the repo owner me is yours", waiting: [], remote: true, last: LAST };

test("the problem is the worst thing first, and none when sync is fine or off", () => {
  expect(syncProblem(ON)).toBeUndefined();
  expect(syncProblem({ ...ON, on: false })).toBeUndefined(); // off is said by the indicator itself
  expect(syncProblem({ ...ON, waiting: [{ file: "a.md", kept: "local" }] })).toBe("1 to reconcile");
  expect(syncProblem({ ...ON, last: undefined })).toBe("Not synced yet");
  expect(syncProblem({ ...ON, last: { ...LAST, fetched: false } })).toBe("Store unreachable");
  expect(syncProblem({ ...ON, last: { ...LAST, push: "push failed" } })).toBe("Push failed");
  expect(syncProblem({ ...ON, last: { ...LAST, push: null } })).toBe("Not pushed yet");
  expect(syncProblem({ ...ON, remote: false, last: { ...LAST, push: null } })).toBeUndefined();
});

test("the last sync in words", () => {
  expect(lastSyncText(ON)).toMatch(/^Last sync 28 Nov at \d\d:\d\d, pushed$/);
  expect(lastSyncText({ ...ON, remote: false, last: { ...LAST, push: null } })).toContain("saved in the local store");
  expect(lastSyncText({ ...ON, last: { ...LAST, push: "conflict" } })).toContain("couldn't be merged");
  expect(lastSyncText({ ...ON, last: undefined })).toBeUndefined();
});
