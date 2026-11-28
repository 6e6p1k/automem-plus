import { expect, test } from "claude-code/testing";
import { cellWidth, clampMarkdown, inline, metrics, plainText, wrap } from "../../hooks/markdown";

const T = metrics("terminal");
const D = metrics("desktop");
const rowsOf = (src: string, columns: number, m = T) => wrap(inline(src, m), columns).rows;
const count = (s: string, sub: string) => s.split(sub).length - 1;

test("short text is left whole", () => {
  expect(clampMarkdown("Hello **world**", 4, 40, "terminal")).toEqual({ text: "Hello **world**", cut: false, rows: 1 });
});

test("markers that draw nothing take no room", () => {
  expect(rowsOf("**abcd** _efgh_", 9)).toBe(1); // draws "abcd efgh": 9 cells
  expect(rowsOf("abcd efgh", 8)).toBe(2);
  expect(rowsOf("[abcd](https://example.com/a/very/long/path) `ef`", 7)).toBe(1);
  expect(rowsOf("snake_case_name stays", 21)).toBe(1); // underscores inside a word are drawn
  expect(inline("snake_case", T).map((d) => d.ch).join("")).toBe("snake_case");
  expect(inline("a \\*b\\*", T).map((d) => d.ch).join("")).toBe("a *b*");
});

test("inline code is wider than prose on the desktop, the same on the terminal", () => {
  const code = "`abcdefghijklmnopqrst`"; // 20 characters
  expect(rowsOf(code, 21, T)).toBe(1);
  expect(rowsOf(code, 21, D)).toBe(2);
  expect(rowsOf("abcdefghijklmnopqrst", 19, D)).toBe(1); // prose runs narrower than the cells
});

test("wide characters take two cells", () => {
  expect(cellWidth("漢")).toBe(2);
  expect(cellWidth("a")).toBe(1);
  expect(rowsOf("漢字漢字漢", 9)).toBe(2);
});

test("a cut closes the bold it was in and ends in an ellipsis", () => {
  const src = `**${"bold words ".repeat(20).trim()}**`;
  const { text, cut } = clampMarkdown(src, 2, 20, "terminal");
  expect(cut).toBe(true);
  expect(text.endsWith("**…")).toBe(true);
  expect(count(text, "**") % 2).toBe(0);
  expect(rowsOf(text, 20)).toBeLessThanOrEqual(2);
});

test("a cut inside a link's text keeps the link", () => {
  const src = `[${"link text ".repeat(10).trim()}](https://example.com/x)`;
  const { text } = clampMarkdown(src, 1, 20, "terminal");
  expect(text.startsWith("[link text")).toBe(true);
  expect(text.endsWith("](https://example.com/x)…")).toBe(true);
});

test("a cut code block is closed", () => {
  const src = "Intro.\n\n```py\na = 1\nb = 2\nc = 3\nd = 4\n```";
  const { text, cut } = clampMarkdown(src, 4, 40, "terminal");
  expect(cut).toBe(true);
  expect(text).toBe("Intro.\n\n```py\na = 1\nb = 2\n```");
});

test("list items take a row each with no gap, paragraphs a gap", () => {
  const items = "- one\n- two\n- three\n- four";
  expect(clampMarkdown(items, 4, 40, "terminal").cut).toBe(false);
  const more = clampMarkdown(`${items}\n- five`, 4, 40, "terminal");
  expect(more.cut).toBe(true);
  expect(more.text).toBe("- one\n- two\n- three\n- four …");
  const loose = clampMarkdown("- one\n\n- two\n\n- three", 3, 40, "terminal"); // a loose list has gaps
  expect(loose.text).toBe("- one\n\n- two …");
  const paras = clampMarkdown("One.\n\nTwo.\n\nThree.", 4, 40, "terminal"); // 1 + gap + 1 + gap = 4
  expect(paras.text).toBe("One.\n\nTwo. …");
});

test("a heading is taller on the desktop", () => {
  const src = "# Title\n\nline one\n\nline two\n\nline three";
  expect(clampMarkdown(src, 6, 40, "terminal").cut).toBe(true); // 1+1+1+1+1+1 = 6, line three left out
  const desktop = clampMarkdown(src, 4, 40, "desktop");
  expect(desktop.text.startsWith("# Title\n\nline one")).toBe(true);
  expect(desktop.text.includes("line three")).toBe(false);
});

test("a long note fits its rows at the width it was cut for", () => {
  const note =
    "A throwaway note written to see how the automem-plus memory card draws in the desktop app.\n\n" +
    "**Why:** the cards had only been checked by tests, never looked at.\n" +
    "**How to apply:** delete it once the check is done.";
  for (const columns of [30, 50, 80]) {
    for (const surface of ["terminal", "desktop"]) {
      const m = metrics(surface);
      const { text } = clampMarkdown(note, 4, columns, surface);
      const rows = text
        .split("\n\n")
        .map((p) => wrap(inline(p, m), columns).rows)
        .reduce((a, b, i) => a + b + (i ? m.gap : 0), 0);
      expect({ columns, surface, ok: rows <= 4 }).toEqual({ columns, surface, ok: true });
    }
  }
});

test("plainText drops the markers", () => {
  expect(plainText("## Goal\n\n**Why:** see [the doc](https://x.y) and `make test`\n- one\n- two")).toBe(
    "Goal Why: see the doc and make test one two",
  );
});

test("a cut right after inline code doesn't add its backticks again", () => {
  const src = `Run \`make test\` ${"before pushing anything at all ".repeat(6)}`;
  for (let columns = 12; columns <= 40; columns += 1) {
    const { text } = clampMarkdown(src, 1, columns, "terminal");
    expect({ columns, ok: !text.includes("``") && count(text, "`") % 2 === 0 }).toEqual({ columns, ok: true });
  }
});

test("a link ends even when emphasis opened inside its text", () => {
  const drawn = inline("[see *the docs](https://x.y/a/long/path) and *more*", T)
    .map((d) => d.ch)
    .join("");
  expect(drawn).toBe("see *the docs and more");
});

test("the ellipsis after a whole block never takes a row more", () => {
  // the second paragraph fills its row exactly; the third doesn't fit, so the second gets the ellipsis
  for (let columns = 8; columns <= 30; columns += 1) {
    const second = "x".repeat(columns);
    const { text, cut } = clampMarkdown(`One.\n\n${second}\n\nThree.`, 3, columns, "terminal");
    const rows = text.split("\n\n").map((p) => wrap(inline(p, T), columns).rows).reduce((a, b) => a + b + 1, -1);
    expect({ columns, cut, ok: rows <= 3 }).toEqual({ columns, cut: true, ok: true });
  }
  const words = clampMarkdown("One.\n\nabcd efgh\n\nThree.", 3, 9, "terminal").text;
  expect(words).toBe("One.\n\nabcd…");
});

test("a block that can't fit at all still leaves the ellipsis on the one before", () => {
  const { text, cut } = clampMarkdown(`One two.\n\n${"x".repeat(60)}`, 3, 20, "terminal");
  expect(cut).toBe(true);
  expect(text).toBe("One two. …");
});

test("a heading keeps a # that ends a word, and drops a closing run", () => {
  expect(plainText("## Using C#")).toBe("Using C#");
  expect(plainText("## Title ##")).toBe("Title");
  expect(clampMarkdown("## Using C#\n\nbody", 4, 40, "terminal").text).toBe("## Using C#\n\nbody");
});

test("a four-backtick block isn't closed by three backticks inside it", () => {
  const src = "````md\n```js\nx()\n```\n````\n\nafter";
  expect(clampMarkdown(src, 20, 40, "terminal").text).toBe(src);
  expect(plainText(src)).toBe("```js x() ``` after");
});
