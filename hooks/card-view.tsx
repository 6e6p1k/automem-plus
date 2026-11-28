// hooks/card-view.tsx: every state of the card, drawn the same under a tool row and in the viewer.

import type {
  BoxProps,
  ElementConstructor,
  MarkdownProps,
  RenderChildren,
  RenderElement,
  TextProps,
} from "claude-code";
import type { NoteCard } from "../types";
import { firstLine, headline } from "./card-type";
import { clampMarkdown, plainText } from "./markdown";
import { box, text } from "./tw";

export type Ui = {
  Box: ElementConstructor<BoxProps>;
  Text: ElementConstructor<TextProps>;
  Markdown?: ElementConstructor<MarkdownProps>;
};

export type CardView =
  | { kind: "saving"; where: string }
  | { kind: "failed"; reason: string }
  | { kind: "unreadable"; where: string; reason: string }
  | { kind: "deleted"; where: string }
  | { kind: "index"; added: string[]; removed: number; lines?: number }
  | { kind: "saved" | "updated" | "stored"; card: NoteCard };

export type CardOptions = {
  actions?: RenderChildren;
  actionsOnHover?: boolean;
  footer?: RenderChildren;
  hoverKey?: string;
  fullBody?: boolean;
  // Days nobody opened the note, when it's past the review's threshold.
  staleDays?: number;
  // The cells the card's body has across and the surface drawing it, so a short card can cut its
  // markdown to BODY_ROWS rows; without them the body is drawn as plain text.
  columns?: number;
  surface?: string;
};

export const BODY_ROWS = 4;
// Border and padding around a card's body, in cells: the terminal draws px-lg as 3 a side; the desktop's
// steps can be wider, so it counts a little more.
export const cardChrome = (surface?: string) => (surface === "terminal" ? 8 : 11);

const WHEN = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

const format = (f: Intl.DateTimeFormat, d: Date, fallback: string) => (Number.isNaN(d.getTime()) ? fallback : f.format(d));
export const when = (iso: string) => format(WHEN, new Date(iso), iso.slice(0, 10));
export const day = (iso: string) => format(DAY, new Date(iso), iso.slice(0, 10));
// A Unix time in seconds, as card.py records syncs.
export const whenTs = (ts: number) => format(WHEN, new Date(ts * 1000), "");

// Surfaces with a pointer reveal buttons and details on hover; the rest draw them in place.
export const hasPointer = (surface: string) => surface === "desktop" || surface === "vscode";

// A short card's cut, by body, width and surface: laying the text out again on every redraw is waste.
const cuts = new Map<string, string>();
function shortBody(body: string, columns: number, surface: string): string {
  const key = `${surface}|${columns}|${body}`;
  let cut = cuts.get(key);
  if (cut === undefined) {
    cut = clampMarkdown(body, BODY_ROWS, columns, surface).text;
    if (cuts.size >= 200) cuts.delete(cuts.keys().next().value as string);
    cuts.set(key, cut);
  }
  return cut;
}

// The body a card draws: a handoff's next step, the whole note (the viewer), a short cut of it (a tool
// row), or plain text where a surface draws no markdown.
function cardBody(ui: Ui, card: NoteCard, { fullBody, columns, surface }: CardOptions): RenderElement | null {
  const { Text, Markdown } = ui;
  if (!card.body.trim()) return null;
  if (card.kind === "handoff" && !fullBody) {
    return card.summary?.next ? <Text {...text("line-clamp-2")}>{`Next: ${plainText(card.summary.next)}`}</Text> : null;
  }
  if (Markdown && fullBody) return <Markdown text={card.body} />;
  if (Markdown && columns !== undefined) {
    return <Markdown text={shortBody(card.body, columns - cardChrome(surface), surface ?? "desktop")} />;
  }
  return <Text {...text(fullBody ? "" : "line-clamp-4")}>{fullBody ? card.body : plainText(card.body)}</Text>;
}

// "- [CI on Fridays](ci.md) — hook" reads as "CI on Fridays".
export const indexLineText = (line: string) => {
  const link = /\[([^\]]+)\]\(([^)]+)\)/.exec(line);
  return (link ? link[1] : line.replace(/^\s*[-*]\s*/, "")) ?? line;
};

function heading(view: "saved" | "updated" | "stored", card: NoteCard): string {
  if (card.kind === "handoff") {
    if (view === "stored") return card.current ? "Handoff for this branch" : "Handoff";
    return card.current ? "Handoff updated" : "Another branch's handoff updated";
  }
  return { saved: "Saved to memory", updated: "Memory updated", stored: "In memory" }[view];
}

type Tone = "inactive" | "error" | "warning";

// The small cards for everything that isn't a readable note: an icon, a label, maybe where, maybe why.
// Errors and warnings are drawn loud in their colour; the rest quiet.
function statusCard(
  { Box, Text }: Ui,
  tone: Tone,
  icon: string,
  label: string,
  { where, reason, struck = false }: { where?: string; reason?: string; struck?: boolean } = {},
): RenderElement {
  const loud = tone === "inactive" ? (struck ? "dim line-through" : "dim") : `text-${tone} font-semibold`;
  return (
    <Box {...box(`rounded border-${tone} border-dim px-md py-sm flex-col gap-xs`)}>
      <Box {...box("gap-sm items-center")}>
        <Text {...text(tone === "inactive" ? "dim" : loud)}>{icon}</Text>
        <Text {...text(loud)}>{label}</Text>
        {where ? <Text {...text("text-subtle text-caption")}>{where}</Text> : null}
      </Box>
      {reason ? <Text {...text("dim text-footnote line-clamp-3")}>{firstLine(reason)}</Text> : null}
    </Box>
  );
}

function indexCard(ui: Ui, view: Extract<CardView, { kind: "index" }>): RenderElement {
  const { Box, Text } = ui;
  const [first, ...more] = view.added;
  const label =
    view.lines !== undefined
      ? `Memory index rewritten, ${view.lines} line${view.lines === 1 ? "" : "s"}`
      : first !== undefined
        ? "Memory index updated"
        : `Memory index: ${view.removed} line${view.removed === 1 ? "" : "s"} removed`;
  return (
    <Box {...box("rounded border-inactive border-dim px-md py-sm gap-sm items-center")}>
      <Text {...text("dim")}>≡</Text>
      <Text {...text("dim")}>{label}</Text>
      {first !== undefined && view.lines === undefined ? (
        <Box {...box("grow min-w-0")}>
          <Text {...text("text-subtle text-footnote truncate")}>
            {indexLineText(first) + (more.length ? ` (+${more.length} more)` : "")}
          </Text>
        </Box>
      ) : null}
    </Box>
  );
}

export function renderCard(ui: Ui, view: CardView, options: CardOptions = {}): RenderElement {
  const { Box, Text } = ui;
  switch (view.kind) {
    case "saving":
      return statusCard(ui, "inactive", "◌", "Saving to memory", { where: view.where });
    case "failed":
      return statusCard(ui, "error", "✕", "Not saved to memory", { reason: view.reason });
    case "unreadable":
      return statusCard(ui, "warning", "!", "Can't read this note", { where: view.where, reason: view.reason });
    case "deleted":
      return statusCard(ui, "inactive", "🗑", view.where, { where: "deleted by you", struck: true });
    case "index":
      return indexCard(ui, view);

    case "saved":
    case "updated":
    case "stored": {
      const { card } = view;
      const { actions, actionsOnHover, footer, hoverKey, staleDays } = options;
      const isHandoff = card.kind === "handoff";
      const meta = [`Updated ${when(card.updatedAt)}`, staleDays ? `not opened in ${staleDays} days` : undefined].filter(
        (part): part is string => Boolean(part),
      );
      const body = cardBody(ui, card, options);

      return (
        <Box
          key={hoverKey}
          {...box(
            `rounded border-success px-lg py-1 flex-col gap-md ${hoverKey ? "border-dim hover:border-bright" : ""}`,
          )}
        >
          <Box {...box("justify-between items-center gap-md")}>
            <Box {...box("gap-sm items-center")}>
              <Text {...text("text-success")}>{isHandoff ? "⇄" : "●"}</Text>
              <Text {...text("text-success font-semibold text-footnote")}>{heading(view.kind, card)}</Text>
            </Box>
            <Text {...text("text-subtle text-caption mono")}>
              {[card.type, card.file.replace(/\.md$/, "")].filter(Boolean).join(" / ")}
            </Text>
          </Box>

          <Box {...box("flex-col gap-xs")}>
            <Text {...text("text-heading font-semibold")}>{headline(card)}</Text>
            {body}
          </Box>

          {card.secret ? (
            <Text {...text("text-warning text-footnote")}>
              ⚠ This looks like it holds a secret, so sync won't push it to your other machines.
            </Text>
          ) : null}

          {/* tall enough for the buttons that appear on hover, so the card doesn't change height */}
          <Box {...box(`relative justify-between items-end gap-md ${actions && actionsOnHover ? "min-h-2" : ""}`)}>
            <Box {...box("gap-md items-center")}>
              {meta.map((part) => (
                <Text key={part} {...text("dim text-caption")}>
                  {part}
                </Text>
              ))}
            </Box>
            {actions ? (
              <Box
                {...box(`gap-sm items-end ${actionsOnHover ? "absolute bottom-0 hidden hover:flex" : ""}`)}
                // a little into the right padding, so the buttons' gap to the border matches the one below them
                right={actionsOnHover ? -0.75 : undefined}
              >
                {actions}
              </Box>
            ) : null}
          </Box>

          {footer ? <Box {...box("flex-col gap-sm")}>{footer}</Box> : null}
        </Box>
      );
    }

    default: {
      const unreachable: never = view;
      return unreachable;
    }
  }
}
