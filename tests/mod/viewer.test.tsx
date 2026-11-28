import { expect, mock, test } from "claude-code/testing";
import { cardPy, type Call } from "./fixtures";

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
    expect((await ui.find({ type: "Text", text: /notes$/ }))?.text).toBe("4 notes");
    expect(await ui.find({ type: "Text", text: /Handoff for this branch/ })).toBeDefined();
    expect(await ui.find({ type: "Text", text: /Next: run the tests/ })).toBeDefined();
    expect(await ui.find({ type: "Text", text: /Branch gone, handoff left: handoff-old-branch\.md/ })).toBeDefined();
    expect(await ui.find({ type: "Text", text: /no line for key\.md/ })).toBeDefined();
    expect(await ui.find({ type: "Text", text: /points at notes that are gone: gone\.md/ })).toBeDefined();
    expect(await ui.find({ type: "Text", text: /Sync here: on/ })).toBeDefined();
    expect(await ui.find({ type: "Text", text: /1 note differed between machines: ci\.md/ })).toBeDefined();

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
    expect((await ui.find({ type: "Text", text: /notes$/ }))?.text).toBe("1 of 4 notes");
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
