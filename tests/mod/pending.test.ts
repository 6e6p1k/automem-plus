import { expect, test } from "claude-code/testing";
import { restore, summary } from "../../hooks/actions";
import { CARD } from "./fixtures";

test("several edits collapse to first -> last", () => {
  const line = summary({ before: CARD, after: { ...CARD, description: "CI on Mondays" } });
  expect(line).toContain('- edited ci.md. It was: type project, description "CI only runs on Fridays"');
  expect(line).toContain('It is now: type project, description "CI on Mondays"');
});

test("edits that end where they started say nothing", () => {
  expect(summary({ before: CARD, after: { ...CARD, stamp: "other" } })).toBeUndefined();
});

test("a type change alone is an edit", () => {
  expect(summary({ before: CARD, after: { ...CARD, type: "feedback" } })).toContain("It is now: type feedback");
});

test("a delete says the index line went with it", () => {
  expect(summary({ before: CARD, after: "deleted" })).toContain("deleted ci.md and its MEMORY.md line");
});

test("a failed flush is put back, keeping the oldest before", () => {
  const first = { before: CARD, after: { ...CARD, description: "A" } };
  const later = { before: { ...CARD, description: "A" }, after: { ...CARD, description: "B" } };
  const other = { before: { ...CARD, file: "other.md" }, after: "deleted" as const };
  expect(restore({ "ci.md": first }, { "ci.md": later, "other.md": other })).toEqual({
    "ci.md": { before: CARD, after: { ...CARD, description: "B" } },
    "other.md": other,
  });
});

test("quotes are escaped in the note to Claude", () => {
  const line = summary({ before: CARD, after: { ...CARD, description: 'She said "no"' } });
  expect(line).toContain('description "She said \\"no\\""');
});

test("a note Claude wrote again after the user deleted it is said so", () => {
  const line = summary({ before: CARD, after: "deleted", rewritten: true });
  expect(line).toContain("while you were working");
  expect(line).toContain("Ask the user whether to keep");
});
