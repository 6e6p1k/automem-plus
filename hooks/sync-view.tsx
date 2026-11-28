// hooks/sync-view.tsx: how sync stands, for the viewer's top-right corner: a two-line indicator, and its
// details (where the notes go, what's wrong, Reconcile) on hover, or under the header where there's no pointer.

import type { BoxProps, ElementConstructor, LinkProps, RenderElement, TextProps } from "claude-code";
import type { SyncInfo } from "../types";
import { box, text } from "./tw";

type Ui = { Box: ElementConstructor<BoxProps>; Text: ElementConstructor<TextProps>; Link?: ElementConstructor<LinkProps> };


export type Tone = "success" | "warning" | "inactive";
export type Badge = { tone: Tone; label: string };

const TIME = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const WHEN = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// "12:00" today, "27 Nov" before.
export function shortWhen(ts: number, now = Date.now()): string {
  const d = new Date(ts * 1000);
  return d.toDateString() === new Date(now).toDateString() ? TIME.format(d) : DATE.format(d);
}

const FAILED: Record<string, string> = {
  "push failed": "Push failed",
  conflict: "Merge failed",
  "commit failed": "Commit failed",
};

// The one-glance state, worst first: off, waiting for reconcile, never synced, a failure, then fine.
export function syncBadge(sync: SyncInfo, now = Date.now()): Badge {
  if (!sync.on) return { tone: "inactive", label: "Sync off" };
  if (sync.waiting.length) return { tone: "warning", label: `${sync.waiting.length} to reconcile` };
  const last = sync.last;
  if (!last) return { tone: "inactive", label: "Not synced yet" };
  if (!last.fetched) return { tone: "warning", label: "Store unreachable" };
  const failed = last.push ? FAILED[last.push] : undefined;
  if (failed) return { tone: "warning", label: failed };
  if (last.push === null && sync.remote) return { tone: "inactive", label: "Not pushed yet" };
  return { tone: "success", label: `Synced ${shortWhen(last.ts, now)}` };
}

const PUSHED: Record<string, string> = {
  pushed: "pushed",
  "pushed after merge": "pushed after merging another machine's changes",
  "push failed": "the push failed; the next sync retries",
  conflict: "the store's remote couldn't be merged",
  "commit failed": "the commit to the store failed",
};

// The last sync in words: when, and what became of it.
export function lastSyncText(sync: SyncInfo): string | undefined {
  const last = sync.last;
  if (!last) return undefined;
  const result =
    last.push === null
      ? sync.remote
        ? "committed to the store, not pushed yet"
        : "saved in the local store (it has no remote)"
      : (PUSHED[last.push] ?? last.push);
  return `Last sync ${WHEN.format(new Date(last.ts * 1000))}, ${result}${last.fetched ? "" : "; the remote couldn't be reached"}`;
}

// The viewer's top-right corner, on two lines: a green or red dot with "Sync ON" or "Sync OFF", then when
// it last synced. Green is on and fine; anything else is red, and the details card says why.
export function syncIndicator(ui: Ui, sync: SyncInfo, reconcile: RenderElement, hasPointer: boolean): RenderElement {
  const { Box, Text } = ui;
  const fine = sync.on && syncBadge(sync).tone === "success";
  const when = sync.last ? WHEN.format(new Date(sync.last.ts * 1000)) : "never";
  return (
    <Box key="sync-indicator" {...box("relative flex-col items-end shrink-0")}>
      <Box {...box("gap-xs items-center")}>
        <Text {...text(fine ? "text-success" : "text-error")}>●</Text>
        <Text {...text("font-semibold text-footnote")}>{`Sync ${sync.on ? "ON" : "OFF"}`}</Text>
      </Box>
      <Text {...text("dim text-caption")}>{`Last sync: ${when}`}</Text>
      {hasPointer ? syncDetails(ui, sync, reconcile, "hover") : null}
    </Box>
  );
}

// The indicator's details: where the notes are synced, links to the store's repo and this project's
// folder in it, and what's wrong when something is. With a pointer, an absolute child of the keyed
// indicator, hidden until it's hovered (the pointer on the card counts as on the indicator, so it stays
// up). Without one (the terminal, the phones), the viewer draws them in the flow under the header.
export function syncDetails(ui: Ui, sync: SyncInfo, reconcile: RenderElement, place: "hover" | "inline"): RenderElement {
  const { Box, Text, Link } = ui;
  const badge = syncBadge(sync);
  const where = sync.store;
  const last = lastSyncText(sync);
  const link = (href: string, label: string) =>
    href && Link ? <Link href={href} label={label} /> : <Text {...text("text-caption")}>{label}</Text>;
  return (
    <Box
      {...box(
        place === "hover"
          ? "absolute right-0 top-2 rounded border-inactive bg-inverseText px-md py-sm flex-col gap-sm w-52 hidden hover:flex"
          : "rounded border-inactive border-dim px-md py-sm flex-col gap-sm",
      )}
    >
      {sync.on && badge.tone !== "success" ? (
        <Text {...text("text-error text-footnote font-semibold")}>{badge.label}</Text>
      ) : null}
      {sync.waiting.length > 0 ? (
        <Box {...box("flex-col gap-xs")}>
          <Text {...text("text-footnote")}>
            {`${sync.waiting.map((w) => w.file).join(", ")} differ${sync.waiting.length === 1 ? "s" : ""} between machines; both copies are kept.`}
          </Text>
          <Box {...box("justify-start")}>{reconcile}</Box>
        </Box>
      ) : null}
      {(sync.last?.conflicts ?? []).length ? (
        <Text {...text("dim text-caption")}>{`Both machines changed ${sync.last?.conflicts.join(", ")}; one copy was kept, the other saved.`}</Text>
      ) : null}
      {(sync.last?.skipped ?? []).length ? (
        <Text {...text("text-warning text-caption")}>{`Not synced, looked like a secret: ${sync.last?.skipped.join(", ")}`}</Text>
      ) : null}
      <Text {...text("text-footnote")}>{`${sync.on ? "On" : "Off"}: ${sync.why}`}</Text>
      {where ? (
        <Box {...box("flex-col gap-xs")}>
          <Text {...text("dim text-caption")}>Synced through</Text>
          <Text {...text("mono text-caption")}>{where.path}</Text>
          {where.remote ? <Text {...text("mono text-caption dim truncate")}>{where.remote}</Text> : null}
          {where.folder ? <Text {...text("mono text-caption dim truncate")}>{`this project: ${where.folder}/`}</Text> : null}
          <Box {...box("gap-md items-center")}>
            {where.web ? link(where.web, "Open the repo") : null}
            {where.folderWeb ? link(where.folderWeb, "Open this project's folder") : null}
          </Box>
        </Box>
      ) : null}
      {last ? <Text {...text("dim text-caption")}>{last}</Text> : null}
    </Box>
  );
}
