// hooks/register.tsx: the automem-plus mod. hooks.json loads it beside the plugin's command hooks.
//
// - a card under every Write or Edit of this project's auto-memory notes, with Edit and Delete;
// - the user's edits from a card reach Claude in one note on their next prompt;
// - /automem-plus:memories (or ::automem memories) opens the memory viewer.
// Everything about the notes comes from scripts/card.py; the mod keeps no copy of the rules.

import type { Register } from "claude-code";
import { closeEditing, flushPending, listingLoaded, markListingStale, reloadListing } from "./actions";
import { forgetProjectInfo } from "./paths";
import { registerToolRow } from "./tool-row";
import { openViewer, registerViewer, VIEWER_PANE, VIEWER_PROMPT } from "./viewer";

// /automem-plus:retire memory_ui and its enable, in either spelling: the widgets' on/off answer changes.
const SWITCHES = /^(?:\/automem-plus:|::automem\s+)(?:retire|enable)\b/i;

export const register: Register = (on) => {
  registerToolRow(on);
  registerViewer(on);

  // Catches what the Write/Edit hooks don't see: Bash moves and deletes, edits outside Claude, a sync.
  // Main conversation only (subagent turns would rescan the folder once each), and only while the
  // viewer is loaded; while it's hidden, the read waits until it's drawn again.
  on("turn.complete", async ($, e, next) => {
    const result = await next(e);
    try {
      if (e.agentId === undefined && (await listingLoaded($))) {
        if ((await $.ui.panes()).some((pane) => pane.id === VIEWER_PANE && pane.isShown)) void reloadListing($);
        else markListingStale();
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
    if (SWITCHES.test(e.text.trim()) || SWITCHES.test(`/${e.command?.name ?? ""}`)) forgetProjectInfo(); // show or hide at once
    try {
      await flushPending($);
    } catch (err) {
      $.ui.toast(`Memory changes not sent to Claude: ${String(err)}`);
    }
    await closeEditing($);
    return next(e);
  }).catch(($, e, next) => next(e));
};
