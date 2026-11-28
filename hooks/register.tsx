// hooks/register.tsx: the automem-plus mod. hooks.json loads it beside the plugin's command hooks.
//
// - a card under every Write or Edit of this project's auto-memory notes, with Edit and Delete;
// - the user's edits from a card reach Claude in one note on their next prompt;
// - /automem-plus:memories (or ::automem memories) opens the memory viewer.
// Everything about the notes comes from scripts/card.py; the mod keeps no copy of the rules.

import type { Register } from "claude-code";
import { closeEditing, flushPending, reloadListing } from "./actions";
import { forgetProjectInfo } from "./paths";
import { registerToolRow } from "./tool-row";
import { openViewer, registerViewer, VIEWER_PANE, VIEWER_PROMPT } from "./viewer";

export const register: Register = (on) => {
  registerToolRow(on);
  registerViewer(on);

  // Catches what the Write/Edit hooks don't see: Bash moves and deletes, edits outside Claude, a sync.
  // Main conversation only (subagent turns would rescan the folder once each), and only while the
  // viewer is open: opening it reads the folder anyway.
  on("turn.complete", async ($, e, next) => {
    const result = await next(e);
    try {
      if (e.agentId === undefined && (await $.ui.panes()).some((pane) => pane.id === VIEWER_PANE)) {
        void reloadListing($);
      }
    } catch {
      // no surface to ask (a headless run): no pane is open either
    }
    return result;
  });

  on("prompt.submit", async ($, e, next) => {
    if (e.command === undefined && VIEWER_PROMPT.test(e.text.trim())) {
      return { drop: await openViewer($) };
    }
    forgetProjectInfo(); // the prompt may retire or enable the widgets, or follow a branch switch
    try {
      await flushPending($);
    } catch (err) {
      $.ui.toast(`Memory changes not sent to Claude: ${String(err)}`);
    }
    await closeEditing($);
    return next(e);
  }).catch(($, e, next) => next(e));
};
