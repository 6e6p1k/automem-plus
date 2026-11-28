// hooks/sync-view.tsx: how sync stands, for the viewer's top-right corner: a two-line indicator, and its
// details (where the notes go, what's wrong, Reconcile) on hover, or under the header where there's no pointer.

import type { ElementConstructor, LinkProps, RenderElement } from "claude-code";
import type { SyncInfo } from "../types";
import { whenTs, type Ui as CardUi } from "./card-view";
import { box, text } from "./tw";

type Ui = CardUi & { Link?: ElementConstructor<LinkProps> };

// What a sync's push result means: a short label when it's a problem, and the words for the details.
const PUSH: Record<string, { problem?: string; says: string }> = {
  pushed: { says: "pushed" },
  "pushed after merge": { says: "pushed after merging another machine's changes" },
  "push failed": { problem: "Push failed", says: "the push failed; the next sync retries" },
  conflict: { problem: "Merge failed", says: "the store's remote couldn't be merged" },
  "commit failed": { problem: "Commit failed", says: "the commit to the store failed" },
};

// What's wrong with sync while it's on, worst first; undefined when it's on and fine, or off.
export function syncProblem(sync: SyncInfo): string | undefined {
  if (!sync.on) return undefined;
  if (sync.waiting.length) return `${sync.waiting.length} to reconcile`;
  const last = sync.last;
  if (!last) return "Not synced yet";
  if (!last.fetched) return "Store unreachable";
  if (last.push === null) return sync.remote ? "Not pushed yet" : undefined;
  return PUSH[last.push]?.problem;
}

// The last sync in words: when, and what became of it.
export function lastSyncText(sync: SyncInfo): string | undefined {
  const last = sync.last;
  if (!last) return undefined;
  const result =
    last.push === null
      ? sync.remote
        ? "committed to the store, not pushed yet"
        : "saved in the local store (it has no remote)"
      : (PUSH[last.push]?.says ?? last.push);
  return `Last sync ${whenTs(last.ts)}, ${result}${last.fetched ? "" : "; the remote couldn't be reached"}`;
}

// The viewer's top-right corner, on two lines: a green or red dot with "Sync ON" or "Sync OFF", then when
// it last synced. Green is on and fine; anything else is red, and the details card says why.
export function syncIndicator(ui: Ui, sync: SyncInfo, reconcile: RenderElement, hasPointer: boolean): RenderElement {
  const { Box, Text } = ui;
  const fine = sync.on && syncProblem(sync) === undefined;
  const when = sync.last ? whenTs(sync.last.ts) : "never";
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
  const problem = syncProblem(sync);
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
      {problem ? <Text {...text("text-error text-footnote font-semibold")}>{problem}</Text> : null}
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
