// hooks/markdown.ts: cutting a note's markdown so the Markdown element draws it in a few rows.
//
// The Markdown element has no line limit, so the card cuts the source itself. To know where, this lays
// the text out the way the surface will: markers that draw nothing (`**`, `_`, `` ` ``, `[`, `](url)`,
// `#`, `>`) take no room, list bullets and quote bars take their own, inline code is mono (wider than
// prose on the desktop), headings are larger there, and words wrap whole. The cut closes whatever it
// leaves open (bold, code, a link, a fence) so the rest still renders, and ends in an ellipsis.
//
// Widths are estimates and lean wide, so a card may show a little less than it could, never more.

export type Surface = "terminal" | "desktop" | "vscode" | "mobile" | string;

type Metrics = { prose: number; mono: number; codePad: number; heading: (level: number) => number; headingRows: (level: number) => number; gap: number; codeBlockPad: number };

// Per surface: how many cells a character takes, and how tall things are, in rows of body text.
export function metrics(surface: Surface): Metrics {
  if (surface === "terminal") {
    return { prose: 1, mono: 1, codePad: 0, heading: () => 1, headingRows: () => 1, gap: 1, codeBlockPad: 0 };
  }
  // A proportional font: prose runs narrower than the cells the surface counts in, inline code is mono
  // with a little padding, headings are a size up (and h1/h2 two). Rounded so prose is never undercounted.
  return {
    prose: 0.9,
    mono: 1.05,
    codePad: 1,
    heading: (level) => (level <= 2 ? 1.45 : 1.2),
    headingRows: (level) => (level <= 2 ? 1.6 : 1.3),
    gap: 0.6,
    codeBlockPad: 1,
  };
}

// East Asian wide characters and emoji take two cells.
export function cellWidth(ch: string): number {
  const cp = ch.codePointAt(0) ?? 0;
  if (cp < 0x1100) return 1;
  if (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  ) {
    return 2;
  }
  if (cp >= 0x2600 && cp <= 0x27bf) return 2;
  return 1;
}

// One drawn character: its width in cells, where the source has to be cut to keep it, and what has to be
// appended there to close everything still open at that point.
export type Drawn = { ch: string; w: number; srcEnd: number; close: string };

const PUNCT = /[!-/:-@[-`{-~]/;

// Lays out inline markdown as the characters it draws.
export function inline(src: string, m: Metrics, scale = 1): Drawn[] {
  const out: Drawn[] = [];
  const stack: { marker: string; closer: string; endAt?: number; resumeAt?: number }[] = [];
  const closers = () => stack.map((s) => s.closer).reverse().join("");
  const emit = (ch: string, srcEnd: number, mono = false, extra = 0) => {
    for (const c of Array.from(ch)) {
      out.push({ ch: c, w: cellWidth(c) * (mono ? m.mono : m.prose) * scale + extra, srcEnd, close: closers() });
      extra = 0;
    }
  };
  let i = 0;
  while (i < src.length) {
    const link = stack.findIndex((s) => s.endAt === i);
    if (link >= 0) {
      // the end of a link's text: skip "](url)" and go on after it; emphasis opened inside the text and
      // never closed there ends with it
      const resume = stack[link]?.resumeAt ?? i + 1;
      stack.splice(link);
      i = resume;
      continue;
    }
    const c = src[i] ?? "";
    if (c === "\\" && PUNCT.test(src[i + 1] ?? "")) {
      emit(src[i + 1] ?? "", i + 2);
      i += 2;
      continue;
    }
    if (c === "\n") {
      emit(" ", i + 1);
      i += 1;
      continue;
    }
    if (c === "`") {
      let k = 1;
      while (src[i + k] === "`") k += 1;
      const fence = "`".repeat(k);
      const end = src.indexOf(fence, i + k);
      if (end > i) {
        const code = src.slice(i + k, end);
        stack.push({ marker: fence, closer: fence });
        let pad = m.codePad;
        for (let j = 0; j < code.length; j += 1) {
          emit(code[j] === "\n" ? " " : (code[j] ?? ""), i + k + j + 1, true, pad);
          pad = 0;
        }
        stack.pop();
        if (code.length && out.length) out[out.length - 1] = { ...(out[out.length - 1] as Drawn), srcEnd: end + k, close: closers() };
        i = end + k;
        continue;
      }
    }
    if (c === "[" || (c === "!" && src[i + 1] === "[")) {
      const open = c === "!" ? i + 1 : i;
      const close = src.indexOf("](", open);
      const paren = close >= 0 ? src.indexOf(")", close + 2) : -1;
      if (close > open && paren > close && !src.slice(open + 1, close).includes("\n\n")) {
        const url = src.slice(close + 2, paren);
        stack.push({ marker: "[", closer: `](${url})`, endAt: close, resumeAt: paren + 1 });
        i = open + 1;
        continue;
      }
    }
    if (c === "<") {
      const auto = /^<(https?:\/\/[^\s>]+)>/.exec(src.slice(i));
      if (auto?.[1]) {
        const url = auto[1];
        stack.push({ marker: "<", closer: ">" });
        for (let j = 0; j < url.length; j += 1) emit(url[j] ?? "", i + 2 + j);
        stack.pop();
        i += url.length + 2;
        continue;
      }
    }
    if (c === "*" || c === "_" || c === "~") {
      let k = 1;
      while (src[i + k] === c) k += 1;
      const run = c.repeat(k);
      const before = src[i - 1] ?? " ";
      const after = src[i + k] ?? " ";
      const closing = stack.findIndex((s) => s.marker === run);
      if (closing >= 0 && !/\s/.test(before)) {
        stack.splice(closing);
        i += k;
        continue;
      }
      const opens = !/\s/.test(after) && (c !== "_" || !/[A-Za-z0-9]/.test(before)) && (c !== "~" || k === 2);
      // emphasis opened inside a link's text has to close there too
      const inLink = [...stack].reverse().find((s) => s.endAt !== undefined);
      const match = src.indexOf(run, i + k + 1);
      if (opens && match > 0 && (inLink?.endAt === undefined || match < inLink.endAt)) {
        stack.push({ marker: run, closer: run });
        i += k;
        continue;
      }
    }
    emit(c, i + 1);
    i += 1;
  }
  return out;
}

// Greedy word wrap, as a surface wraps text: how many rows `drawn` takes at `columns` cells. Given a
// budget of rows, `fits` is the index after the last whole word that fits in it with room left on its
// row for an ellipsis; past the budget, `rows` is only known to be more than it.
export function wrap(drawn: Drawn[], columns: number, maxRows = Infinity): { rows: number; fits: number } {
  const width = Math.max(4, columns);
  let rows = drawn.length ? 1 : 0;
  let x = 0;
  let lastFit = 0;
  let i = 0;
  while (i < drawn.length) {
    const here = drawn[i] as Drawn;
    if (here.ch === " ") {
      if (x > 0) x += here.w; // a space at the start of a row isn't drawn
      i += 1;
      continue;
    }
    let j = i;
    let w = 0;
    while (j < drawn.length && (drawn[j] as Drawn).ch !== " ") w += (drawn[j++] as Drawn).w;
    if (x > 0 && x + w > width) {
      rows += 1;
      x = 0;
    }
    for (let k = i; k < j; k += 1) {
      const cw = (drawn[k] as Drawn).w; // a word wider than the row breaks where it must
      if (x > 0 && x + cw > width) {
        rows += 1;
        x = 0;
      }
      x += cw;
    }
    if (rows > maxRows) return { rows, fits: lastFit };
    if (rows < maxRows || x + 1 <= width) lastFit = j;
    i = j;
  }
  return { rows, fits: drawn.length };
}

type Block =
  | { kind: "text"; prefix: string; join: string; content: string; indent: number; level?: number }
  | { kind: "code"; open: string; lines: string[]; close: string }
  | { kind: "rule"; src: string }
  | { kind: "table"; rows: string[] };

const FENCE = /^\s{0,3}(`{3,}|~{3,})(.*)$/;
// The closing #s of a heading need a space before them: "## Using C#" keeps its #.
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+(?:\[[ xX]\]\s+)?)(.*)$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;

// The note's blocks, each with what the cut needs to rebuild its source. `loose` is a blank line
// before the block, which draws as a gap.
function blocks(src: string): { block: Block; loose: boolean }[] {
  const out: { block: Block; loose: boolean }[] = [];
  let blank = false;
  let fence: { block: Extract<Block, { kind: "code" }>; marker: string } | undefined;
  const last = () => out[out.length - 1]?.block;
  const add = (block: Block) => {
    out.push({ block, loose: blank && out.length > 0 });
    blank = false;
  };
  for (const line of src.split("\n")) {
    if (fence) {
      const close = FENCE.exec(line);
      // a fence closes on a run of its own character at least as long as the one that opened it
      const run = close?.[1] ?? "";
      if (run[0] === fence.marker[0] && run.length >= fence.marker.length && !close?.[2]?.trim()) {
        fence.block.close = line;
        fence = undefined;
      } else fence.block.lines.push(line);
      continue;
    }
    const opening = FENCE.exec(line);
    if (opening?.[1]) {
      const block: Extract<Block, { kind: "code" }> = { kind: "code", open: line, lines: [], close: "" };
      add(block);
      fence = { block, marker: opening[1] };
      continue;
    }
    if (!line.trim()) {
      blank = true;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      add({ kind: "text", prefix: `${heading[1]} `, join: " ", content: heading[2] ?? "", indent: 0, level: heading[1]?.length });
      continue;
    }
    if (RULE.test(line)) {
      add({ kind: "rule", src: line });
      continue;
    }
    if (/^\s*\|/.test(line)) {
      const prev = last();
      if (prev?.kind === "table" && !blank) prev.rows.push(line);
      else add({ kind: "table", rows: [line] });
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      const depth = Math.floor((item[1] ?? "").replace(/\t/g, "  ").length / 2);
      const marker = item[2] ?? "-";
      // a bullet draws as "• ", a number as itself and a space; nested items indent further
      const indent = depth * 2 + (/\d/.test(marker) ? marker.length + 1 : 2);
      add({ kind: "text", prefix: `${item[1]}${marker}${item[3]}`, join: "\n", content: item[4] ?? "", indent });
      continue;
    }
    const quote = QUOTE.exec(line);
    if (quote) {
      const prev = last();
      if (prev?.kind === "text" && prev.prefix.trimStart().startsWith(">") && !blank) prev.content += `\n${quote[1]}`;
      else add({ kind: "text", prefix: "> ", join: "\n> ", content: quote[1] ?? "", indent: 2 });
      continue;
    }
    const prev = last();
    if (prev?.kind === "text" && prev.level === undefined && !blank) {
      prev.content += `\n${line.trim()}`; // a paragraph or a list item goes on
      continue;
    }
    add({ kind: "text", prefix: "", join: "\n", content: line.trim(), indent: 0 });
  }
  return out;
}

function textSource(block: Extract<Block, { kind: "text" }>, content: string) {
  return block.prefix + content.split("\n").join(block.join);
}

export type Clamped = { text: string; cut: boolean; rows: number };

// The note's markdown cut to about `maxRows` rows of body text at `columns` cells on `surface`.
export function clampMarkdown(src: string, maxRows: number, columns: number, surface: Surface): Clamped {
  const m = metrics(surface);
  const parts: string[] = [];
  const seps: string[] = [];
  // the last text block kept whole, with what's needed to cut it again if the ellipsis doesn't fit
  // the last part pushed, when it's a text block kept whole: what's needed to cut it again for the ellipsis
  let lastWhole:
    | { at: number; block: Extract<Block, { kind: "text" }>; drawn: Drawn[]; scale: number; avail: number; rows: number }
    | undefined;
  let used = 0;
  let cut = false;
  const list = blocks(src.replace(/\r\n?/g, "\n").trim());
  for (const [n, { block, loose }] of list.entries()) {
    const gap = n === 0 ? 0 : block.kind === "text" && block.indent > 0 && !loose && !block.prefix.startsWith(">") ? 0 : m.gap;
    const left = maxRows - used - gap;
    if (left < 1) {
      cut = true;
      break;
    }
    seps.push(n === 0 ? "" : loose ? "\n\n" : "\n");
    if (block.kind === "rule") {
      parts.push(block.src);
      used += gap + 1;
      continue;
    }
    if (block.kind === "table") {
      const fit = Math.floor(left);
      if (fit >= block.rows.length) {
        parts.push(block.rows.join("\n"));
        used += gap + block.rows.length;
        continue;
      }
      if (fit >= 3) parts.push(block.rows.slice(0, fit).join("\n")); // header, rule and a row at least
      cut = true;
      break;
    }
    if (block.kind === "code") {
      let rows = m.codeBlockPad;
      const kept: string[] = [];
      for (const line of block.lines) {
        const r = Math.max(1, wrap(inline(`\`${line || " "}\``, m), columns - 2).rows);
        if (rows + r > left) break;
        rows += r;
        kept.push(line);
      }
      if (kept.length === 0) {
        cut = true;
        break;
      }
      const whole = kept.length === block.lines.length;
      parts.push([block.open, ...kept, block.close || block.open.trim().replace(/[^`~]/g, "")].join("\n"));
      used += gap + rows;
      if (!whole) {
        cut = true;
        break;
      }
      continue;
    }
    const scale = block.level !== undefined ? m.heading(block.level) : 1;
    const rowHeight = block.level !== undefined ? m.headingRows(block.level) : 1;
    const drawn = inline(block.content, m, scale);
    const avail = columns - block.indent;
    const budget = Math.floor(left / rowHeight);
    const { rows, fits } = wrap(drawn, avail, budget);
    if (rows <= budget) {
      parts.push(textSource(block, block.content));
      used += gap + rows * rowHeight;
      lastWhole = { at: parts.length - 1, block, drawn, scale, avail, rows };
      continue;
    }
    cut = true;
    if (fits > 0) {
      const at = drawn[fits - 1] as Drawn;
      parts.push(`${textSource(block, block.content.slice(0, at.srcEnd))}${at.close}…`);
    }
    break;
  }
  if (cut && parts.length) {
    const lastPart = parts[parts.length - 1] ?? "";
    if (lastWhole?.at === parts.length - 1) {
      // " …" after a block that filled its last row would wrap to a row more: cut the block's last words
      const { block, drawn, scale, avail, rows } = lastWhole;
      const dots = inline(" …", m, scale).map((d) => ({ ...d, srcEnd: block.content.length, close: "" }));
      const withDots = wrap([...drawn, ...dots], avail, rows);
      if (withDots.rows <= rows) parts[parts.length - 1] = `${lastPart} …`;
      else if (withDots.fits > 0) {
        const at = drawn[Math.min(withDots.fits, drawn.length) - 1] as Drawn;
        parts[parts.length - 1] = `${textSource(block, block.content.slice(0, at.srcEnd))}${at.close}…`;
      } else parts.pop();
    }
  }
  const text = parts.map((part, k) => (seps[k] ?? "") + part).join("");
  return { text, cut, rows: Math.min(used, maxRows) };
}

// The note as one line of plain text: what a preview row shows, without the markers.
export function plainText(src: string): string {
  const m = metrics("terminal");
  return blocks(src.replace(/\r\n?/g, "\n").trim())
    .map(({ block }) =>
      block.kind === "text"
        ? inline(block.content, m)
            .map((d) => d.ch)
            .join("")
        : block.kind === "code"
          ? block.lines.join(" ")
          : block.kind === "table"
            ? block.rows.filter((r) => !/^\s*\|?[\s:|-]+$/.test(r)).map((r) => r.replace(/\|/g, " ").trim()).join(" ")
            : "",
    )
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}
