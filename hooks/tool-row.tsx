// hooks/tool-row.tsx: a card under every Write or Edit of this project's auto-memory notes.

import { atom, read, type Register } from "claude-code";
import type { Editing, Override } from "../types";
import { afterModelWrite } from "./actions";
import { cardActions, type FormUi } from "./card-form";
import { renderCard, type CardView } from "./card-view";
import { loadCard } from "./load-card";
import { INDEX_FILE, notePath, projectInfo } from "./paths";
import { box } from "./tw";

const overrides = atom(
  { plugin: "automem-plus", key: "overrides" } as const,
  {} as Record<string, Override>,
  { shape: "overrides-1" },
);
const editing = atom({ plugin: "automem-plus", key: "editing" } as const, null as Editing, { shape: "editing-1" });

const WRITES = ["Write", "Edit"];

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
    if (!WRITES.includes(tool)) return next(e);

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
      const open = await read($, editing);
      const mode = open?.rowId === tool_use_id ? open.mode : undefined;
      const { actions, footer } = cardActions($, ui as FormUi, tool_use_id, path, view.card, mode);
      options = { actions, footer, actionsOnHover: e.surface === "desktop" || e.surface === "vscode" };
    }

    return (
      <Box {...box("flex-col gap-xs")}>
        {row}
        {renderCard(ui, view, { ...options, hoverKey })}
      </Box>
    );
  });
};
