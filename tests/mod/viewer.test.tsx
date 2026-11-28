import { expect, mock, test } from "claude-code/testing";
import { CARD, cardPy, LISTING as LISTING_FIXTURE, PATH as CARD_PATH, type Call } from "./fixtures";

const PANE = {
  plugin: "automem-plus",
  component: "Pane",
  requestId: "automem-memories",
  props: {
    title: "Memory",
    isFocused: true,
    bodyColumns: 60,
    placement: "dock",
    scroll: { offset: 0, bodyRows: 60 },
    view: {},
  },
} as const;

const RUN = {
  command: "automem-plus:memories",
  args: "",
  origin: { kind: "composer" },
  presentation: { isFullscreen: false, columns: 80 },
} as const;

test("the viewer shows the handoff, notes by type and by date, index health and sync", async ($, on) => {
  const calls: Call[] = [];
  cardPy(on, calls);
  on("ui.open", () => ({ value: { isPlaced: true } }));
  mock.store(on);

  const { text } = await $.command.run(RUN);
  expect(text).toBe("Memory viewer opened.");
  expect(calls.find((c) => c.args[0] === "list")?.args).toEqual(["list", "/work/tally", "--opened"]);

  for (const surface of ["desktop", "terminal"] as const) {
    const ui = await $.ui.mount({ ...PANE, surface });
    expect((await ui.find({ type: "Text", text: /in auto memory$/ }))?.text).toBe("4 notes in auto memory");
    expect(await ui.find({ type: "Text", text: /^Sync ON$/ })).toBeDefined();
    expect(await ui.find({ type: "Text", text: /^Last sync: 28 Nov/ })).toBeDefined();
    expect(await ui.find({ type: "Text", text: /^1 to reconcile$/ })).toBeDefined(); // in the hover card, red
    expect(await ui.find({ type: "Text", text: /this project: github\.com__someone__tally\/$/ })).toBeDefined();
    expect(await ui.find({ type: "Text", text: /Handoff for this branch/ })).toBeDefined();
    expect(await ui.find({ type: "Text", text: /Next: run the tests/ })).toBeDefined();
    expect(await ui.find({ type: "Text", text: /Branch gone, handoff left: handoff-old-branch\.md/ })).toBeDefined();
    expect(await ui.find({ type: "Text", text: /no line for key\.md/ })).toBeDefined();
    expect(await ui.find({ type: "Text", text: /points at notes that are gone: gone\.md/ })).toBeDefined();
    expect(await ui.find({ type: "Text", text: /^On: the repo owner me is yours$/ })).toBeDefined();
    expect(await ui.find({ type: "Text", text: /^ci\.md differs between machines; both copies are kept\.$/ })).toBeDefined();

    await ui.press({ key: "toggle:project" });
    expect(await ui.find({ type: "Text", text: /\*\*Why:\*\*|the runners are shared/ })).toBeDefined();
    await ui.press({ key: "toggle:project" });

    await ui.press({ key: "mode-recent" });
    expect(await ui.find({ type: "Text", text: /won't sync: secret\?/ })).toBeDefined();
    expect(await ui.find({ type: "Text", text: /not opened in 60 days/ })).toBeDefined();
    await ui.press({ key: "open:terse.md" });
    expect(await ui.find({ type: "Text", text: /^In memory$/ })).toBeDefined();
    await ui.press({ key: "open:terse.md" });
    await ui.press({ key: "mode-types" });

    await ui.input({ key: "query:1", text: "how you want" });
    expect((await ui.find({ type: "Text", text: /match$/ }))?.text).toBe("1 of 4 notes match");
    await ui.input({ key: "query:1", text: "" });
    await ui.unmount();
  }
});

test("Reconcile puts the command in the prompt box instead of running it", async ($, on) => {
  cardPy(on, []);
  on("ui.open", () => ({ value: { isPlaced: true } }));
  const filled: string[] = [];
  on("prompt.fill", (_$, e) => {
    filled.push(e.text);
    return { isFilled: true };
  });
  await $.command.run(RUN);
  const ui = await $.ui.mount({ ...PANE, surface: "desktop" });
  await ui.press({ key: "reconcile" });
  expect(filled).toEqual(["/automem-plus:reconcile"]);
  await ui.unmount();
});

test("::automem memories opens the viewer and never reaches Claude", async ($, on) => {
  const calls: Call[] = [];
  cardPy(on, calls);
  const opened: string[] = [];
  on("ui.open", (_$, e) => {
    opened.push(e.id);
    return { value: { isPlaced: true } };
  });
  on("prompt.submit", (_$, e) => ({ text: e.text }));
  const result = await $.prompt.submit({ wait: false, origin: { kind: "composer" }, text: "::automem memories" });
  expect(result).toEqual({ drop: "Memory viewer opened." });
  expect(opened).toEqual(["automem-memories"]);
});

test("where the widgets are off, the viewer says why", async ($, on) => {
  cardPy(on, [], { list: { ok: true, on: false, why: "auto memory is off for this project" } });
  on("ui.open", () => ({ value: { isPlaced: true } }));
  await $.command.run(RUN);
  const ui = await $.ui.mount({ ...PANE, surface: "desktop" });
  expect(await ui.find({ type: "Text", text: /auto memory is off for this project/ })).toBeDefined();
  await ui.unmount();
});

test("a headless run says there's nowhere to draw the pane", async ($, on) => {
  cardPy(on, [], {}, []);
  const { text } = await $.command.run(RUN);
  expect(text).toContain("No pane can be drawn here");
});

test("before the first read the viewer offers to read the memory", async ($) => {
  const ui = await $.ui.mount({ ...PANE, surface: "desktop" });
  expect(await ui.find({ type: "Text", text: /hasn't been read yet/ })).toBeDefined();
  await ui.unmount();
});

test("without a pointer, the sync details and Reconcile sit under the header", async ($, on) => {
  cardPy(on, []);
  on("ui.open", () => ({ value: { isPlaced: true } }));
  const filled: string[] = [];
  on("prompt.fill", (_$, e) => {
    filled.push(e.text);
    return { isFilled: true };
  });
  await $.command.run(RUN);
  const ui = await $.ui.mount({ ...PANE, surface: "terminal" });
  expect(await ui.find({ type: "Text", text: /^Synced through$/ })).toBeDefined();
  await ui.press({ key: "reconcile" });
  expect(filled).toEqual(["/automem-plus:reconcile"]);
  await ui.unmount();
});

test("Edit in the viewer saves against the note as it is on disk, not as the list last read it", async ($, on) => {
  const calls: Call[] = [];
  cardPy(on, calls, { read: { ...CARD, stamp: "on-disk-now" } }); // the listing still says stamp-1
  on("ui.open", () => ({ value: { isPlaced: true } }));
  mock.store(on);
  await $.command.run(RUN);
  const ui = await $.ui.mount({ ...PANE, surface: "desktop" });
  await ui.press({ key: "toggle:project" });
  await ui.press({ key: "open:ci.md" });
  await ui.press({ key: "edit:viewer:ci.md" });
  await ui.input({ key: "description:viewer:ci.md", text: "CI runs on Mondays", kind: "change" });
  await ui.press({ key: "save:viewer:ci.md" });
  const change = calls.find((c) => c.args[0] === "change");
  expect(JSON.parse(change?.stdin ?? "{}").expected).toBe("on-disk-now");
  await ui.unmount();
});

test("an edit on a tool row's card shows in the viewer at once: both read the same note", async ($, on) => {
  const calls: Call[] = [];
  cardPy(on, calls);
  on("ui.open", () => ({ value: { isPlaced: true } }));
  on("ui.render", ($, e) => {
    const { Text } = $.ui.resolve(e);
    return <Text>engine row</Text>;
  });
  mock.store(on);
  await $.command.run(RUN);
  const row = await $.ui.mount({
    plugin: "automem-plus",
    component: "ToolUse",
    requestId: "toolu_9",
    surface: "desktop",
    props: {
      tool_use_id: "toolu_9",
      tool: "Edit",
      input: { file_path: CARD_PATH, old_string: "a", new_string: "b" },
      isRunning: false,
      isErrored: false,
      isInterrupted: false,
    },
  });
  await row.press({ key: "edit:toolu_9" });
  await row.input({ key: "description:toolu_9", text: "CI runs on Mondays", kind: "change" });
  await row.press({ key: "save:toolu_9" });
  await row.unmount();
  const listReads = calls.filter((c) => c.args[0] === "list").length;
  const ui = await $.ui.mount({ ...PANE, surface: "desktop" });
  await ui.press({ key: "toggle:project" });
  expect(await ui.find({ type: "Button", text: /CI runs on Mondays/ })).toBeDefined();
  expect(calls.filter((c) => c.args[0] === "list").length).toBe(listReads); // no rescan was needed
  await ui.unmount();
});

test("a folder that ends in a slash still gives each note one path", async ($, on) => {
  const calls: Call[] = [];
  cardPy(on, calls, { list: { ...LISTING_FIXTURE, folder: `${LISTING_FIXTURE.folder}/` } });
  on("ui.open", () => ({ value: { isPlaced: true } }));
  mock.store(on);
  await $.command.run(RUN);
  const ui = await $.ui.mount({ ...PANE, surface: "desktop" });
  await ui.press({ key: "toggle:project" });
  await ui.press({ key: "open:ci.md" });
  await ui.press({ key: "delete:viewer:ci.md" });
  expect(calls.find((c) => c.args[0] === "read")?.args[2]).toBe(CARD_PATH);
  await ui.unmount();
});
