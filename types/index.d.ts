// types/index.d.ts: the mod's state contract, and the shapes scripts/card.py prints.

// One file of the memory folder as card.py read/list prints it (automem/cards.py: card).
export type NoteCard = {
  ok: true;
  kind: "note" | "handoff" | "index";
  file: string;
  name: string;
  description: string;
  type?: string;
  body: string;
  updatedAt: string;
  stamp: string;
  secret: boolean;
  current?: boolean;
  summary?: { goal?: string; next?: string };
};

export type Override = { kind: "card"; card: NoteCard } | { kind: "deleted" };

export type PendingChange = { before: NoteCard; after: NoteCard | "deleted" };

export type SyncInfo = {
  on: boolean;
  why: string;
  waiting: { file: string; kept: string }[];
  // The last sync of this project, as sync_status records it; absent before the first.
  last?: { ts: number; push: string | null; fetched: boolean; conflicts: string[]; skipped: string[] };
  // Whether the store has a remote to push to; absent where there's no store.
  remote?: boolean;
  // Where this project's notes go; absent where there's no store.
  store?: { path: string; remote: string; web: string; folder: string; folderWeb: string };
};

export type OpenListing = {
  ok: true;
  on: true;
  why: string;
  project: string;
  folder: string;
  handoff: string;
  branch: string;
  notes: { path: string; card: NoteCard }[];
  problems: { file: string; reason: string }[];
  index: { exists: boolean; missing: string[]; dangling: string[] };
  stale: string[];
  staleDays: number;
  orphaned: string[];
  sync: SyncInfo;
};

export type Listing = OpenListing | { ok: true; on: false; why: string };

export type Viewer = {
  mode: "types" | "recent";
  query: string;
  openGroups: string[];
  openNote: string | null;
  limit: number;
  searchGen: number;
};

export type Editing = { rowId: string; path: string; mode: "edit" | "confirm-delete" } | null;

declare module "claude-code" {
  interface PluginState {
    "automem-plus": {
      overrides: Shaped<Record<string, Override>>;
      editing: Shaped<Editing>;
      listing: Shaped<Listing | null>;
      viewer: Shaped<Viewer>;
    };
  }
}
