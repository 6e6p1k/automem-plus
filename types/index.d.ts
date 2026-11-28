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

// What the mod knows of one note, by its path in the memory folder: its card, or that the user deleted it.
export type NoteState = NoteCard | "deleted";

// A hand edit waiting for the user's next prompt; `rewritten` when Claude wrote the note after the user
// deleted it.
export type PendingChange = { before: NoteCard; after: NoteCard | "deleted"; rewritten?: true };

export type SyncInfo = {
  on: boolean;
  why: string;
  // The one problem worth a red dot, worst first ("1 to reconcile", "Push failed"); "" when off or fine.
  problem: string;
  // The last sync of this project: when, and what became of it in words; null before the first.
  last: { ts: number; says: string; conflicts: string[]; skipped: string[] } | null;
  // Notes whose copies differed between machines, waiting for reconcile.
  waiting: string[];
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

// What card.py list answers.
export type ListAnswer = OpenListing | { ok: true; on: false; why: string };

// What the viewer keeps of it: everything but the cards, which go to the notes every view reads, and
// the files in the order the viewer lists them.
export type Listing = (Omit<OpenListing, "notes"> & { files: string[] }) | { ok: true; on: false; why: string };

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
      notes: Shaped<Record<string, NoteState>>;
      editing: Shaped<Editing>;
      listing: Shaped<Listing | null>;
      viewer: Shaped<Viewer>;
    };
  }
}
