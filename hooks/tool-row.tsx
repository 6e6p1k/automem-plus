// hooks/tool-row.tsx: a card under every Write or Edit of this project's auto-memory notes.

import { atom, read, type EngineInterface, type Register } from "claude-code";
import type { Editing, Override } from "../types";
import { afterModelWrite } from "./actions";
import { cardActions, type FormUi } from "./card-form";
import { hasPointer, renderCard, type CardView } from "./card-view";
import { loadCard } from "./load-card";
import { INDEX_FILE, notePath, projectInfo } from "./paths";
import { box } from "./tw";
import { VIEWER_PANE, viewerPlace } from "./viewer";

const overrides = atom(
  { plugin: "automem-plus", key: "overrides" } as const,
  {} as Record<string, Override>,
  { shape: "overrides-1" },
);
const editing = atom({ plugin: "automem-plus", key: "editing" } as const, null as Editing, { shape: "editing-1" });


type WriteInput = { file_path?: string; content?: string; old_string?: string; new_string?: string };

// The lines an Edit of MEMORY.md adds, and how many it takes away; a Write says how long the index is now.
export function indexChange(tool: string, input: WriteInput): Extract<CardView, { kind: "index" }> {
  if (tool === "Write") return { kind: "index", added: [], removed: 0, lines: (input.content ?? "").split("\n").filter((l) => l.trim()).length };
  const before = new Set((input.old_string ?? "").split("\n").filter((l) => l.trim()));
  const after = (input.new_string ?? "").split("\n").filter((l) => l.trim());
  const kept = new Set(after);
  return {
    kind: "index",
    added: after.filter((l) => !before.has(l)),
    removed: [...before].filter((l) => !kept.has(l)).length,
  };
}

// The cells a card under a tool row has across. The viewport is the whole surface: a docked viewer takes
// its width off, and the rest is capped, since a pane another plugin docks can't be seen from here and a
// transcript is seldom wider than this. The row sits indented a few cells more than the card's chrome.
export const MAX_TRANSCRIPT_COLUMNS = 110;

// Whether the viewer is shown, asked of the host at most every half second: every memory row's redraw wants it.
let viewerShown: { answer: Promise<boolean>; at: number } | undefined;
function isViewerShown($: EngineInterface): Promise<boolean> {
  if (viewerShown === undefined || Date.now() - viewerShown.at > 500) {
    const answer = $.ui
      .panes()
      .then((panes) => panes.some((p) => p.id === VIEWER_PANE && p.isShown))
      .catch(() => false); // no surface to ask: nothing is docked
    viewerShown = { answer, at: Date.now() };
  }
  return viewerShown.answer;
}

async function transcriptColumns($: EngineInterface, viewport?: number): Promise<number> {
  let columns = viewport ?? 80;
  if (viewerPlace.docked && (await isViewerShown($))) columns -= viewerPlace.columns + 2;
  return Math.min(columns, MAX_TRANSCRIPT_COLUMNS) - 4;
}

// Whether a row said "saved" or "updated" when it was first drawn, so a later hand edit doesn't flip it.
const headings = new Map<string, "saved" | "updated">();

export const registerToolRow = (on: Parameters<Register>[0]) => {
  on("tool.call", async ($, e, next) => {
    const result = await next(e);
    if ((e.tool === "Write" || e.tool === "Edit") && !result.deny && !result.isError) {
      const path = e.file_path;
      const file = notePath(await projectInfo($), path);
      if (file !== undefined && file !== INDEX_FILE) await afterModelWrite($, path, file);
    }
    return result;
  }).catch(($, e, next) => next(e));

  on("ui.render", { component: "ToolUse" }, async ($, e, next) => {
    const { tool, tool_use_id, isRunning, isErrored, isInterrupted, output } = e.props;
    if (tool !== "Write" && tool !== "Edit") return next(e);

    const input = (e.props.input ?? {}) as WriteInput;
    const path = input.file_path;
    const file = notePath(await projectInfo($), path);
    if (file === undefined || path === undefined) return next(e);

    const row = await next(e);
    if (isInterrupted) return row;

    const ui = $.ui.resolve(e);
    const { Box } = ui;
    const hoverKey = `card:${tool_use_id}`;

    let view: CardView;
    if (isRunning) {
      view = { kind: "saving", where: file };
    } else if (isErrored) {
      view = { kind: "failed", reason: String(output ?? "") };
    } else if (file === INDEX_FILE) {
      view = indexChange(tool, input);
    } else {
      const override = (await read($, overrides))[file];
      if (override?.kind === "deleted") {
        view = { kind: "deleted", where: file };
      } else {
        const card = override?.kind === "card" ? override.card : await loadCard($, tool_use_id, path);
        if (!card.ok) {
          view = { kind: "unreadable", where: file, reason: card.reason };
        } else {
          const created = (output as { type?: string } | undefined)?.type === "create";
          const heading = headings.get(tool_use_id) ?? (tool === "Write" && created ? "saved" : "updated");
          headings.set(tool_use_id, heading);
          view = { kind: heading, card };
        }
      }
    }

    let options = {};
    if (view.kind === "saved" || view.kind === "updated") {
      const [open, columns] = await Promise.all([read($, editing), transcriptColumns($, e.viewport?.columns)]);
      const mode = open?.rowId === tool_use_id ? open.mode : undefined;
      const { actions, footer } = cardActions($, ui as FormUi, tool_use_id, path, view.card, mode);
      options = { actions, footer, actionsOnHover: hasPointer(e.surface), surface: e.surface, columns };
    }

    return (
      <Box {...box("flex-col gap-xs")}>
        {row}
        {renderCard(ui, view, { ...options, hoverKey })}
      </Box>
    );
  });
};
