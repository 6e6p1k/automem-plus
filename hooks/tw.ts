// hooks/tw.ts
//
// box("rounded border-success px-md gap-xs hover:border-bright")  -> BoxProps
// text("text-heading font-semibold text-success")                 -> TextProps
//
// An unknown class throws, so a typo shows up as a skipped hook instead of
// silently drawing nothing.

import type { BoxHoverProps, BoxProps, Color, Space, TextProps } from "claude-code";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type Box = Mutable<Omit<BoxProps, "hover">> & { hover?: Mutable<BoxHoverProps> };
type Text = Mutable<Omit<TextProps, "hover">>;

const STEPS = ["xs", "sm", "md", "lg", "xl"];
const BORDERS: Record<string, string> = {
  border: "single",
  rounded: "round",
  "border-double": "double",
  "border-bold": "bold",
  "border-dashed": "dashed",
  "border-classic": "classic",
  "border-quote": "quote",
};
const SIZES = ["caption", "footnote", "body", "heading", "title"];
const WEIGHTS = ["regular", "medium", "semibold", "bold"];

const space = (v: string): Space | undefined =>
  STEPS.includes(v) ? (v as Space) : /^\d+$/.test(v) ? Number(v) : undefined;

const color = (v: string): Color => (v.startsWith("[") && v.endsWith("]") ? v.slice(1, -1) : v);

const length = (v: string): number | string | undefined => {
  if (v === "full") return "100%";
  const frac = /^(\d+)\/(\d+)$/.exec(v);
  if (frac) return `${(Number(frac[1]) / Number(frac[2])) * 100}%`;
  return /^\d+$/.test(v) ? Number(v) : undefined;
};

const SPACING: Record<string, keyof Box> = {
  p: "padding", px: "paddingX", py: "paddingY",
  pt: "paddingTop", pb: "paddingBottom", pl: "paddingLeft", pr: "paddingRight",
  m: "margin", mx: "marginX", my: "marginY",
  mt: "marginTop", mb: "marginBottom", ml: "marginLeft", mr: "marginRight",
  gap: "gap", "gap-x": "columnGap", "gap-y": "rowGap",
};

const FIXED: Record<string, Partial<Box>> = {
  "flex-row": { flexDirection: "row" },
  "flex-col": { flexDirection: "column" },
  "flex-row-reverse": { flexDirection: "row-reverse" },
  "flex-col-reverse": { flexDirection: "column-reverse" },
  "items-start": { alignItems: "flex-start" },
  "items-center": { alignItems: "center" },
  "items-end": { alignItems: "flex-end" },
  "items-stretch": { alignItems: "stretch" },
  "self-start": { alignSelf: "flex-start" },
  "self-center": { alignSelf: "center" },
  "self-end": { alignSelf: "flex-end" },
  "justify-start": { justifyContent: "flex-start" },
  "justify-center": { justifyContent: "center" },
  "justify-end": { justifyContent: "flex-end" },
  "justify-between": { justifyContent: "space-between" },
  "justify-around": { justifyContent: "space-around" },
  "justify-evenly": { justifyContent: "space-evenly" },
  grow: { flexGrow: 1 },
  "shrink-0": { flexShrink: 0 },
  "flex-wrap": { flexWrap: "wrap" },
  hidden: { display: "none" },
  flex: { display: "flex" },
  absolute: { position: "absolute" },
  relative: { position: "relative" },
  "overflow-hidden": { overflow: "hidden" },
  "border-dim": { borderDimColor: true },
  "border-bright": { borderDimColor: false },
  mono: { mono: true },
};

function boxClass(c: string, out: Box): boolean {
  if (c.startsWith("hover:")) {
    const inner: Box = {};
    if (!boxClass(c.slice(6), inner)) return false;
    out.hover = { ...out.hover, ...(inner as Mutable<BoxHoverProps>) };
    return true;
  }
  const fixed = FIXED[c];
  if (fixed) return Object.assign(out, fixed), true;
  const border = BORDERS[c];
  if (border) return (out.borderStyle = border), true;

  const m = /^([a-z]+(?:-[a-z])?)-(.+)$/.exec(c);
  if (!m) return false;
  const [, prefix = "", value = ""] = m;

  const spacing = SPACING[prefix];
  const step = space(value);
  if (spacing && step !== undefined) return ((out as Record<string, unknown>)[spacing] = step), true;
  switch (prefix) {
    case "border": return (out.borderColor = color(value)), true;
    case "bg": return (out.backgroundColor = color(value)), true;
    case "blur": return (out.blur = Number(value)), Number.isFinite(out.blur);
    case "w": return (out.width = length(value)) !== undefined;
    case "h": return (out.height = length(value)) !== undefined;
    case "min-w": return (out.minWidth = length(value)) !== undefined;
    case "min-h": return (out.minHeight = length(value)) !== undefined;
    case "top": return (out.top = Number(value)), true;
    case "left": return (out.left = Number(value)), true;
    case "right": return (out.right = Number(value)), true;
    case "bottom": return (out.bottom = Number(value)), true;
  }
  return false;
}

function textClass(c: string, out: Text): boolean {
  switch (c) {
    case "italic": return (out.italic = true);
    case "underline": return (out.underline = true);
    case "line-through": return (out.strikethrough = true);
    case "dim": return (out.dimColor = true);
    case "mono": return (out.mono = true);
    case "inverse": return (out.inverse = true);
    case "tabular": return (out.tabular = true);
    case "truncate": return (out.wrap = "truncate-end"), true;
  }
  const m = /^([a-z]+(?:-[a-z]+)?)-(.+)$/.exec(c);
  if (!m) return false;
  const [, prefix = "", value = ""] = m;
  switch (prefix) {
    case "text":
      if (SIZES.includes(value)) return (out.size = value as Text["size"]), true;
      return (out.color = color(value)), true;
    case "bg": return (out.backgroundColor = color(value)), true;
    case "font": return WEIGHTS.includes(value) ? ((out.weight = value as Text["weight"]), true) : false;
    case "line-clamp": return (out.maxLines = Number(value)), Number.isInteger(out.maxLines);
  }
  return false;
}

function parse<T extends object>(classes: string, apply: (c: string, out: T) => boolean): T {
  const out = {} as T;
  for (const c of classes.split(/\s+/).filter(Boolean)) {
    if (!apply(c, out)) throw new Error(`tw: unknown class "${c}"`);
  }
  return out;
}

// Class strings are nearly all literals, so each one is parsed once and the frozen result reused on
// every redraw. A string that fails isn't kept, so it throws again (and names the class) every time.
const boxCache = new Map<string, BoxProps>();
const textCache = new Map<string, TextProps>();

function cached<P extends object>(cache: Map<string, P>, classes: string, make: () => P): P {
  let props = cache.get(classes);
  if (!props) {
    props = Object.freeze(make());
    cache.set(classes, props);
  }
  return props;
}

export const box = (classes: string): BoxProps => cached(boxCache, classes, () => parse<Box>(classes, boxClass));
export const text = (classes: string): TextProps => cached(textCache, classes, () => parse<Text>(classes, textClass));
