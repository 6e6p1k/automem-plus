import { expect, mock, test } from "claude-code/testing";
import { mention } from "../../hooks/paths";
import { indexChange } from "../../hooks/tool-row";
import { CARD as CARD_FIXTURE, cardPy, FOLDER, PATH, promptBox, type Call } from "./fixtures";

const TYPED = { wait: false, origin: { kind: "composer" } } as const;

const ROW = {
  plugin: "automem-plus",
  component: "ToolUse",
  requestId: "toolu_1",
  props: {
    tool_use_id: "toolu_1",
    tool: "Write",
    input: { file_path: PATH, content: "---\nname: ci\n---\n" },
    isRunning: false,
    isErrored: false,
    isInterrupted: false,
    output: { type: "create" },
  },
} as const;

function engineRow(on: Parameters<typeof cardPy>[0]) {
  on("ui.render", ($, e) => {
    const { Text } = $.ui.resolve(e);
    return <Text>engine row</Text>;
  });
}

test("a note's card offers Edit, saves through card.py and tells Claude once, on the next prompt", async ($, on) => {
  const calls: Call[] = [];
  cardPy(on, calls);
  engineRow(on);
  mock.store(on);
  const session = mock.session(on);
  on("prompt.submit", (_$, e) => ({ text: e.text }));

  const ui = await $.ui.mount({ ...ROW, surface: "desktop" });
  expect(await ui.find({ type: "Text", text: /engine row/ })).toBeDefined();
  expect(await ui.find({ type: "Text", text: /Saved to memory/ })).toBeDefined();
  expect(await ui.find({ type: "Text", text: /^CI only runs on Fridays$/ })).toBeDefined();
  expect(await ui.find({ type: "Text", text: /^project \/ ci$/ })).toBeDefined();

  await ui.press({ key: "edit:toolu_1" });
  await ui.input({ key: "description:toolu_1", text: "CI runs on Mondays", kind: "change" });
  await ui.press({ key: "save:toolu_1" });

  const change = calls.find((c) => c.args[0] === "change");
  expect(change?.args).toEqual(["change", "/work/tally", PATH]);
  expect(JSON.parse(change?.stdin ?? "{}")).toEqual({ description: "CI runs on Mondays", expected: "stamp-1" });
  expect(await ui.find({ type: "Text", text: /^CI runs on Mondays$/ })).toBeDefined();

  await $.prompt.submit({ ...TYPED, text: "hi" });
  await $.prompt.submit({ ...TYPED, text: "again" });
  const told = session.appended().map((row) => JSON.stringify(row.message));
  expect(told).toHaveLength(1);
  expect(told[0]).toContain("changed auto-memory notes by hand");
  expect(told[0]).toContain("CI runs on Mondays");
  await ui.unmount();
});

test("Delete asks first, then deletes the note and its index line through card.py", async ($, on) => {
  const calls: Call[] = [];
  cardPy(on, calls);
  engineRow(on);
  mock.store(on);

  const ui = await $.ui.mount({ ...ROW, surface: "terminal" });
  await ui.press({ key: "delete:toolu_1" });
  expect(await ui.find({ type: "Text", text: /its MEMORY\.md line\?/ })).toBeDefined();
  await ui.press({ key: "really-delete:toolu_1" });

  expect(calls.some((c) => c.args[0] === "delete" && c.args[2] === PATH)).toBe(true);
  expect(await ui.find({ type: "Text", text: /deleted by you/ })).toBeDefined();
  await ui.unmount();
});

test("an Edit of MEMORY.md gets a one-line card; a file outside the folder gets none", async ($, on) => {
  cardPy(on, []);
  engineRow(on);
  const index = await $.ui.mount({
    ...ROW,
    surface: "desktop",
    props: {
      ...ROW.props,
      tool: "Edit",
      input: { file_path: `${FOLDER}/MEMORY.md`, old_string: "- [A](a.md) — a", new_string: "- [A](a.md) — a\n- [CI on Fridays](ci.md) — x" },
    },
  });
  expect(await index.find({ type: "Text", text: /Memory index updated/ })).toBeDefined();
  expect(await index.find({ type: "Text", text: /^CI on Fridays$/ })).toBeDefined();
  await index.unmount();

  const elsewhere = await $.ui.mount({
    ...ROW,
    surface: "desktop",
    props: { ...ROW.props, input: { file_path: "/work/tally/notes.md", content: "x" } },
  });
  expect(await elsewhere.find({ type: "Text", text: /memory/i })).toBeUndefined();
  await elsewhere.unmount();
});

test("where the widgets are off, rows are the engine's alone", async ($, on) => {
  cardPy(on, [], { root: { ok: true, on: false, why: "auto memory is off for this project" } });
  engineRow(on);
  const ui = await $.ui.mount({ ...ROW, surface: "desktop" });
  expect(await ui.find({ type: "Text", text: /engine row/ })).toBeDefined();
  expect(await ui.find({ type: "Text", text: /memory/i })).toBeUndefined();
  await ui.unmount();
});

test("indexChange counts what an Edit adds and removes", () => {
  expect(indexChange("Edit", { old_string: "a\nb", new_string: "a\nc\nd" })).toEqual({ kind: "index", added: ["c", "d"], removed: 1 });
  expect(indexChange("Write", { content: "a\n\nb\n" })).toEqual({ kind: "index", added: [], removed: 0, lines: 2 });
});

test("Add to context puts the note's path in the prompt box as an @-mention", async ($, on) => {
  cardPy(on, [], { root: { ok: true, on: true, why: "", roots: [`${FOLDER}/`], handoff: "handoff-main.md", home: "/config" } });
  engineRow(on);
  mock.store(on);
  const filled: string[] = [];
  on("prompt.fill", (_$, e) => {
    filled.push(e.text);
    return { isFilled: true };
  });
  const ui = await $.ui.mount({ ...ROW, surface: "desktop" });
  await ui.press({ key: "attach:toolu_1" });
  Object.assign(promptBox, { text: "make it shorter", cursor: 15 });
  await ui.press({ key: "attach:toolu_1" });
  Object.assign(promptBox, { text: "", cursor: 0 });
  expect(filled).toEqual(["@~/projects/-work-tally/memory/ci.md ", " @~/projects/-work-tally/memory/ci.md "]);
  await ui.unmount();
});

test("a mention is quoted when the path has a space, and keeps a path outside home whole", () => {
  expect(mention("/Users/me/My Notes/a.md", "/Users/me")).toBe('@"~/My Notes/a.md"');
  expect(mention("/srv/memory/a.md", "/Users/me")).toBe("@/srv/memory/a.md");
});

test("a card's width is capped, so a wide window doesn't let a long body run past four rows", async ($, on) => {
  const long = { ...CARD_FIXTURE, body: "word ".repeat(200).trim() };
  cardPy(on, [], { read: long });
  engineRow(on);
  mock.store(on);
  const ui = await $.ui.mount({ ...ROW, surface: "terminal", viewport: { columns: 400, rows: 50 } } as never);
  const shown = (await ui.find({ type: "Markdown" }))?.text ?? "";
  // capped at 110 - 4 - 8 = 98 cells: four rows of "word " hold at most 4 * 20 words
  expect(shown.endsWith("…")).toBe(true);
  expect(shown.split(" ").length).toBeLessThanOrEqual(80);
  await ui.unmount();
});

test("a delete Claude writes over in the same turn still reaches Claude, saying so", async ($, on) => {
  const calls: Call[] = [];
  cardPy(on, calls);
  engineRow(on);
  mock.store(on);
  const session = mock.session(on);
  on("prompt.submit", (_$, e) => ({ text: e.text }));
  on("tool.call", () => ({ result: {} }));

  const ui = await $.ui.mount({ ...ROW, surface: "desktop" });
  await ui.press({ key: "delete:toolu_1" });
  await ui.press({ key: "really-delete:toolu_1" });
  await ui.unmount();
  await $.tool.call({ tool: "Write", file_path: PATH, content: "---\nname: ci\n---\n" });
  expect(calls.some((c) => c.args[0] === "read" && c.args[3] === "--shown")).toBe(true); // the review counts it

  await $.prompt.submit({ ...TYPED, text: "next" });
  const told = session.appended().map((row) => JSON.stringify(row.message));
  expect(told).toHaveLength(1);
  expect(told[0]).toContain("you then wrote it again");
});
