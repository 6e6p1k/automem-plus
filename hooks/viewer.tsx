// hooks/viewer.tsx: the /automem-plus:memories pane: this project's handoff, its notes by type or by
// date, what's wrong with MEMORY.md, and how sync stands.

import { atom, read, update, type EngineInterface, type Register, type RenderElement } from "claude-code";
import type { Editing, Listing, NoteCard, NoteState, Viewer } from "../types";
import { reloadIfStale, reloadListing } from "./actions";
import { cardActions, type FormUi } from "./card-form";
import { firstLine, headline } from "./card-type";
import { day, hasPointer, renderCard, type Ui } from "./card-view";
import { plainText } from "./markdown";
import { syncDetails, syncIndicator } from "./sync-view";
import { box, text } from "./tw";

export const VIEWER_PANE = "automem-memories";
// The plugin's skill skills/memories puts /automem-plus:memories in the menu; this hook answers it.
export const VIEWER_COMMAND = "automem-plus:memories";
// The same command typed the plugin's other way, caught at prompt.submit (it isn't a slash command).
export const VIEWER_PROMPT = /^::automem\s+memories\s*$/i;
const PAGE = 20;

const listing = atom(
  { plugin: "automem-plus", key: "listing" } as const,
  null as Listing | null,
  { shape: "listing-2" },
);
const notes = atom(
  { plugin: "automem-plus", key: "notes" } as const,
  {} as Record<string, NoteState>,
  { shape: "notes-1" },
);
const editing = atom({ plugin: "automem-plus", key: "editing" } as const, null as Editing, { shape: "editing-1" });
// Bump a shape tag whenever its type changes, so a hot reload ignores values stored in the old shape.
const viewer = atom(
  { plugin: "automem-plus", key: "viewer" } as const,
  { mode: "types", query: "", openGroups: [], openNote: null, limit: PAGE, searchGen: 0 } as Viewer,
  { shape: "viewer-1" },
);

type Entry = { path: string; card: NoteCard };

const GROUPS: [string, string][] = [
  ["user", "About you"],
  ["feedback", "How you want Claude to work"],
  ["project", "The project"],
  ["reference", "Where things are"],
  ["handoffs", "Other branches' handoffs"],
  ["other", "No type"],
];

const groupOf = (card: NoteCard) =>
  card.kind === "handoff"
    ? "handoffs"
    : card.type && GROUPS.some(([g]) => g === card.type)
      ? card.type
      : "other";

const groupName = (group: string) => GROUPS.find(([g]) => g === group)?.[1] ?? group;

// What a search looks through, lower-cased once per card rather than on every keystroke.
const searchText = new WeakMap<NoteCard, string>();
const matches = (card: NoteCard, q: string) => {
  if (q === "") return true;
  let haystack = searchText.get(card);
  if (haystack === undefined) {
    haystack = [card.description, card.name, card.body, card.file, card.type ?? "", groupName(groupOf(card))]
      .join("\n")
      .toLowerCase();
    searchText.set(card, haystack);
  }
  return haystack.includes(q);
};

// A preview row shows one line: the start of the note is all it needs to strip.
const PREVIEW_CHARS = 400;

const notesCount = (n: number) => `${n} note${n === 1 ? "" : "s"}`;

const newestFirst = (a: Entry, b: Entry) => b.card.updatedAt.localeCompare(a.card.updatedAt);

export const VIEWER_OPENED = "Memory viewer opened.";

// How the viewer was last drawn: tool rows take a docked viewer's width off the surface's.
export const viewerPlace = { columns: 0, docked: false };
const NO_SURFACE = "No pane can be drawn here (nothing is attached to draw it); /automem-plus:status shows the same as text.";

// Opens the pane on a fresh read, and says what happened. The pane's own state (view, open groups)
// outlives it; the search doesn't.
export async function openViewer($: EngineInterface): Promise<string> {
  await update($, viewer, (old): Viewer => ({
    ...old,
    query: "",
    openNote: null,
    limit: PAGE,
    searchGen: old.searchGen + 1,
  }));
  await reloadListing($, true, true);
  // A headless run (claude -p, an SDK host) has no surface to draw a pane on.
  if ((await $.session.surfaces()).length === 0) return NO_SURFACE;
  await $.ui.open({ id: VIEWER_PANE, title: "Memory" });
  return VIEWER_OPENED;
}

export const registerViewer = (on: Parameters<Register>[0]) => {
  on("command.run", { command: VIEWER_COMMAND }, async ($) => {
    return { text: await openViewer($) };
  }).catch(($, e, next) => next(e));

  on("ui.render", { component: "Pane", requestId: VIEWER_PANE }, async ($, e) => {
    viewerPlace.columns = e.props.bodyColumns;
    viewerPlace.docked = e.props.placement === "dock";
    reloadIfStale($);
    const ui = $.ui.resolve(e);
    const { Box, Text, Button, Input } = ui;
    const [data, known] = await Promise.all([read($, listing), read($, notes)]);
    const v = await read($, viewer);
    const open = await read($, editing);
    const pointer = hasPointer(e.surface);
    const set = (change: Partial<Viewer>) => update($, viewer, (old): Viewer => ({ ...old, ...change }));
    const toggleGroup = (group: string) =>
      update($, viewer, (old): Viewer => ({
        ...old,
        openGroups: old.openGroups.includes(group)
          ? old.openGroups.filter((g) => g !== group)
          : [...old.openGroups, group],
      }));

    if (data === null) {
      return (
        <Box {...box("flex-col gap-md p-md")}>
          <Text {...text("dim")}>The memory hasn't been read yet.</Text>
          <Button key="load" label="Read memory" variant="primary" onPress={() => reloadListing($, true)} />
        </Box>
      );
    }
    if (!data.on) {
      return (
        <Box {...box("flex-col gap-md p-md")}>
          <Text {...text("text-heading font-semibold")}>Memory</Text>
          <Text {...text("dim")}>{`Nothing to show here: ${data.why}.`}</Text>
          <Button key="refresh" label="↻ Read again" variant="secondary" onPress={() => reloadListing($, true)} />
        </Box>
      );
    }

    const q = v.query.trim().toLowerCase();
    const searching = q !== "";
    const stale = new Set(data.stale);
    const unindexed = new Set(data.index.exists ? data.index.missing : []);
    // The listed files with what's known of each now: the same cards the tool rows draw.
    const entries: Entry[] = data.files.flatMap((file) => {
      const card = known[file];
      return card && card !== "deleted" ? [{ path: `${data.folder.replace(/\/+$/, "")}/${file}`, card }] : [];
    });
    const current = entries.find((n) => n.card.kind === "handoff" && n.card.current);
    const shown = entries.filter((n) => matches(n.card, q) && (searching || n !== current));

    const fullCard = (entry: Entry, fullBody = true): RenderElement => {
      const rowId = `viewer:${entry.card.file}`;
      const mode = open?.rowId === rowId ? open.mode : undefined;
      const { actions, footer } = cardActions($, ui as FormUi, rowId, entry.path, entry.card, mode);
      return renderCard(
        ui as Ui,
        { kind: "stored", card: entry.card },
        {
          fullBody,
          actions,
          footer,
          actionsOnHover: pointer,
          hoverKey: `card:${rowId}`,
          staleDays: stale.has(entry.card.file) ? data.staleDays : undefined,
        },
      );
    };

    const noteRow = (entry: Entry, showGroup: boolean): RenderElement => {
      const { card } = entry;
      const isOpen = v.openNote === card.file;
      const badges = [
        stale.has(card.file) ? { text: `not opened in ${data.staleDays} days`, tone: "dim" } : undefined,
        card.secret ? { text: "won't sync: secret?", tone: "text-warning" } : undefined,
        unindexed.has(card.file) ? { text: "no index line", tone: "text-warning" } : undefined,
      ].filter((b): b is { text: string; tone: string } => b !== undefined);
      return (
        <Box key={`note:${card.file}`} {...box("flex-col gap-xs")}>
          <Button key={`open:${card.file}`} plain onPress={() => set({ openNote: isOpen ? null : card.file })}>
            {isOpen ? "▾ " : "▸ "}
            {headline(card)}
          </Button>
          {isOpen ? (
            fullCard(entry)
          ) : (
            <Box {...box("justify-between items-center gap-md pl-md")}>
              <Box {...box("grow min-w-0")}>
                <Text {...text("dim text-footnote truncate")}>{plainText(card.body.slice(0, PREVIEW_CHARS))}</Text>
              </Box>
              <Box {...box("gap-sm items-center shrink-0")}>
                {badges.map((b) => (
                  <Text key={b.text} {...text(`${b.tone} text-caption`)}>
                    {b.text}
                  </Text>
                ))}
                {showGroup ? <Text {...text("text-subtle text-caption mono")}>{card.type ?? card.kind}</Text> : null}
                <Text {...text("dim text-caption")}>{day(card.updatedAt)}</Text>
              </Box>
            </Box>
          )}
        </Box>
      );
    };

    const typesView = (): RenderElement => {
      const byGroup = new Map<string, Entry[]>();
      for (const n of shown) {
        const g = groupOf(n.card);
        byGroup.set(g, [...(byGroup.get(g) ?? []), n]);
      }
      return (
        <Box {...box("flex-col gap-sm")}>
          {GROUPS.filter(([g]) => byGroup.has(g)).map(([group, name]) => {
            const notes = [...(byGroup.get(group) ?? [])].sort(newestFirst);
            const isOpen = searching || v.openGroups.includes(group);
            return (
              <Box key={`group:${group}`} {...box("flex-col gap-sm")}>
                <Box {...box("justify-between items-center gap-md")}>
                  {searching ? (
                    <Text>{name}</Text>
                  ) : (
                    <Button key={`toggle:${group}`} plain onPress={() => toggleGroup(group)}>
                      {isOpen ? "▾ " : "▸ "}
                      {name}
                    </Button>
                  )}
                  <Box {...box("w-3 justify-end shrink-0")}>
                    <Text {...text("dim text-caption tabular")}>{String(notes.length)}</Text>
                  </Box>
                </Box>
                {isOpen ? (
                  <Box {...box("flex-col gap-sm pl-md")}>{notes.map((n) => noteRow(n, false))}</Box>
                ) : null}
              </Box>
            );
          })}
        </Box>
      );
    };

    const recentView = (): RenderElement => {
      const sorted = [...shown].sort(newestFirst);
      return (
        <Box {...box("flex-col gap-sm")}>
          {sorted.slice(0, v.limit).map((n) => noteRow(n, true))}
          {sorted.length > v.limit ? (
            <Button
              key="more"
              label={`Show ${Math.min(PAGE, sorted.length - v.limit)} more`}
              variant="secondary"
              onPress={() => set({ limit: v.limit + PAGE })}
            />
          ) : null}
        </Box>
      );
    };

    const handoffSection = (): RenderElement => (
      <Box {...box("flex-col gap-sm")}>
        {current ? (
          fullCardOrSummary(current)
        ) : (
          <Text {...text("dim text-footnote")}>
            {`No handoff for ${data.branch || "this folder"} yet; /automem-plus:handoff has Claude write ${data.handoff}.`}
          </Text>
        )}
        {data.orphaned.length > 0 ? (
          <Text {...text("text-warning text-footnote")}>
            {`Branch gone, handoff left: ${data.orphaned.join(", ")}. Claude is asked to fold them into notes at session start.`}
          </Text>
        ) : null}
      </Box>
    );

    // The handoff shows as a summary card; pressing its line opens it whole, with Edit and Delete.
    function fullCardOrSummary(entry: Entry): RenderElement {
      const isOpen = v.openNote === entry.card.file;
      return (
        <Box {...box("flex-col gap-xs")}>
          <Button
            key={`open:${entry.card.file}`}
            plain
            dimColor
            onPress={() => set({ openNote: isOpen ? null : entry.card.file })}
          >
            {isOpen ? "▾ Handoff, in full" : "▸ Handoff, in full"}
          </Button>
          {fullCard(entry, isOpen)}
        </Box>
      );
    }

    const indexSection = (): RenderElement | null => {
      const { exists, missing, dangling } = data.index;
      const lines: string[] = [];
      if (!exists && entries.length > 0) lines.push("MEMORY.md is missing, so Claude doesn't see any note at session start.");
      if (exists && missing.length) lines.push(`MEMORY.md has no line for ${missing.join(", ")}.`);
      if (dangling.length) lines.push(`MEMORY.md points at notes that are gone: ${dangling.join(", ")}.`);
      if (lines.length === 0) return null;
      return (
        <Box {...box("rounded border-warning border-dim px-md py-sm flex-col gap-xs")}>
          <Text {...text("font-semibold text-footnote")}>Index</Text>
          {lines.map((line) => (
            <Box key={line} {...box("gap-sm items-start")}>
              <Text {...text("text-warning text-footnote")}>●</Text>
              <Box {...box("grow min-w-0")}>
                <Text {...text("text-footnote")}>{line}</Text>
              </Box>
            </Box>
          ))}
        </Box>
      );
    };

    const reconcile = async () => {
      const filled = await $.prompt.fill({ text: "/automem-plus:reconcile" });
      $.ui.toast(
        filled.isFilled
          ? "Press Enter to have Claude reconcile them (one model turn; it proposes before it changes anything)."
          : "Type /automem-plus:reconcile to have Claude reconcile them.",
      );
    };

    const reconcileButton = <Button key="reconcile" label="Reconcile…" variant="secondary" onPress={reconcile} />;

    return (
      <Box {...box("flex-col gap-md p-md")}>
        <Box {...box("justify-between items-start gap-md")}>
          <Box {...box("flex-col gap-xs grow min-w-0")}>
            <Text {...text("text-heading font-semibold truncate")}>{data.project}</Text>
            <Text {...text("dim text-caption")}>
              {searching
                ? `${shown.length} of ${notesCount(entries.length)} match`
                : `${notesCount(entries.length)} in auto memory`}
            </Text>
          </Box>
          {syncIndicator(ui, data.sync, reconcileButton, pointer)}
        </Box>

        {pointer ? null : syncDetails(ui, data.sync, reconcileButton, "inline")}

        <Box {...box("justify-between items-center gap-md")}>
          <Input
            key={`query:${v.searchGen}`}
            placeholder="Search notes"
            submitLabel={"🔍\uFE0E"}
            onInput={(value) => void set({ query: value })}
            onSubmit={(value) => void set({ query: value })}
          />
          <Box {...box("gap-sm items-center shrink-0")}>
            <Button
              key="mode-types"
              label="By type"
              variant={v.mode === "types" ? "primary" : "secondary"}
              onPress={() => set({ mode: "types" })}
            />
            <Button
              key="mode-recent"
              label="Recent"
              variant={v.mode === "recent" ? "primary" : "secondary"}
              onPress={() => set({ mode: "recent", limit: PAGE })}
            />
            <Button key="refresh" label="↻" variant="secondary" onPress={() => reloadListing($, true)} />
          </Box>
        </Box>

        {searching ? null : handoffSection()}

        {shown.length === 0 ? (
          <Text {...text("dim")}>{searching ? "Nothing matches." : "No other notes yet."}</Text>
        ) : v.mode === "types" ? (
          typesView()
        ) : (
          recentView()
        )}

        {indexSection()}

        {data.problems.length > 0 ? (
          <Box {...box("flex-col gap-xs")}>
            {data.problems.map((p) => (
              <Text key={`problem:${p.file}`} {...text("text-warning text-caption")}>
                {`⚠ ${p.file}: ${firstLine(p.reason)}`}
              </Text>
            ))}
          </Box>
        ) : null}

      </Box>
    );
  });
};
