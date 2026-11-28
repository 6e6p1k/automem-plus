import { expect, test } from "claude-code/testing";
import { renderCard, type CardView } from "../../hooks/card-view";
import { CARD, HANDOFF } from "./fixtures";

// Every state the card can be in, drawn on every surface.
const SAMPLES: [string, CardView, RegExp][] = [
  ["saving", { kind: "saving", where: "ci.md" }, /Saving to memory/],
  ["saved", { kind: "saved", card: CARD }, /Saved to memory/],
  ["updated", { kind: "updated", card: CARD }, /Memory updated/],
  ["secret", { kind: "saved", card: { ...CARD, secret: true } }, /holds a secret/],
  ["handoff", { kind: "updated", card: HANDOFF }, /^Handoff updated$/],
  ["other branch", { kind: "updated", card: { ...HANDOFF, current: false } }, /Another branch's handoff/],
  ["no type", { kind: "saved", card: { ...CARD, type: undefined } }, /^ci\.md$/],
  ["not saved", { kind: "failed", reason: "File has not been read yet." }, /Not saved to memory/],
  ["unreadable", { kind: "unreadable", where: "x.md", reason: "this note is a link" }, /Can't read this note/],
  ["deleted", { kind: "deleted", where: "x.md" }, /deleted by you/],
  ["index edit", { kind: "index", added: ["- [A](a.md) — a"], removed: 0 }, /Memory index updated/],
  ["index trim", { kind: "index", added: [], removed: 2 }, /2 lines removed/],
  ["index write", { kind: "index", added: [], removed: 0, lines: 1 }, /rewritten · 1 line$/],
  ["in the viewer", { kind: "stored", card: CARD }, /^In memory$/],
];

for (const surface of ["desktop", "terminal", "vscode", "mobile"] as const) {
  test(`every card state draws on ${surface}`, async ($, on) => {
    on("ui.render", ($, e) => {
      const ui = $.ui.resolve(e);
      return <ui.Box flexDirection="column">{SAMPLES.map(([label, view]) => <ui.Box key={label}>{renderCard(ui, view)}</ui.Box>)}</ui.Box>;
    });
    const ui = await $.ui.mount({
      plugin: "automem-plus",
      component: "Pane",
      requestId: "samples",
      surface,
      props: { title: "", isFocused: false, bodyColumns: 60, placement: "dock", scroll: { offset: 0, bodyRows: 200 }, view: {} },
    });
    for (const [label, , expected] of SAMPLES) {
      expect({ label, found: (await ui.find({ type: "Text", text: expected })) !== undefined }).toEqual({ label, found: true });
    }
    await ui.unmount();
  });
}
