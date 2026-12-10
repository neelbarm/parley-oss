// Ownership: Playground v0 rules — kind groups, the key and room filters, newest-first order,
// the caps kind word, and the cheap thumbnail data a row can draw with no extra read. Pure.
import type { ParticipantHandle, SinceSeenEntry, VersionPreview } from "@parley/core";

export type ShelfItem = {
  /** `${roomId}:${artifactId}`: unique across rooms. */
  key: string;
  id: string;
  roomId: string;
  roomName: string;
  title: string;
  kind: string;
  author: ParticipantHandle;
  /** Everyone who made a version is not in the list read; the author stands for the contributors in v0. */
  contributors: ParticipantHandle[];
  updatedAt: number;
  version: number;
  preview: VersionPreview | null;
  /** The first lines of the object itself (a document's title and lines, code, a table's rows) for its miniature; absent when not read. */
  excerpt?: Excerpt;
  /** A map, board or list: the stored shape (24 nodes at most) its miniature and its "New" mark are drawn from. */
  liveShape?: LiveShapeLite;
  /** Changes by others since the owner last opened it (`playground.list`'s `changesSinceSeen`); shown as "N new" when above 0. */
  changesSinceSeen?: number;
  /** A task's result card: its author is shown as Parley. */
  resultCard?: boolean;
  /** `playground.list`: when and by whom it last changed, when the owner last looked, and what others did since (counted by core; the owner's own never). Absent in a room read. */
  lastChangeAt?: number | null;
  lastChangeBy?: ParticipantHandle | null;
  ownerSeenAt?: number | null;
  sinceSeen?: SinceSeenEntry[];
  /** Open proposals on it (a document's suggestions, the ledger's proposals). An open proposal alone never puts it on the table. */
  openProposals?: number;
  /** A text kind's first 240 characters (`thumb.lede`), for a document's sheet on the table. */
  lede?: string | null;
  /** This room's ledger: a list the server keeps one of per room. */
  ledger?: boolean;
  /** A saved thumbnail of a file (`thumb.hasImage`): minted as a signed URL for the rows on screen, never the file itself. */
  thumbVersionId?: string | null;
  createdAt?: number;
};

export type LiveShapeLite = { version: number; items: number; containers: number; loose: number; unseen: number; nodes: { depth: number; parent: number; author: ParticipantHandle; unseen: boolean; text: string; done?: boolean }[] };

export type Excerpt = { title?: string; lines: string[]; rows?: string[][] };

export const KIND_SEGMENTS = [
  { id: "all", label: "All" },
  { id: "maps", label: "Maps" },
  { id: "documents", label: "Documents" },
  { id: "boards", label: "Boards" },
  { id: "lists", label: "Lists" },
  { id: "files", label: "Files" },
] as const;
/** "tasks" is added by Playground only while tasks are on (it is not an object kind). */
export type KindSegment = (typeof KIND_SEGMENTS)[number]["id"] | "tasks";

const FILE_KINDS = new Set(["image", "pdf", "office", "audio", "video"]);

/** Which segment an object belongs to. A list is a live kind of its own; anything unknown is a file. */
export function segmentOf(kind: string): Exclude<KindSegment, "all"> {
  if (kind === "map") return "maps";
  if (kind === "board") return "boards";
  if (kind === "list") return "lists";
  if (FILE_KINDS.has(kind)) return "files";
  if (["blocks", "markdown", "code", "json", "csv", "link", "html", "app", "svg"].includes(kind)) return "documents";
  return "files";
}

export type ShelfFilter = { segment: KindSegment; agent: ParticipantHandle | null; roomId: string | null };
export const NO_FILTER: ShelfFilter = { segment: "all", agent: null, roomId: null };

/** Newest first; the filters never reorder. */
export function applyShelfFilter(items: readonly ShelfItem[], f: ShelfFilter): ShelfItem[] {
  return items
    .filter((i) => (f.segment === "all" || segmentOf(i.kind) === f.segment) && (!f.agent || i.contributors.includes(f.agent) || i.author === f.agent) && (!f.roomId || i.roomId === f.roomId))
    .sort((a, b) => b.updatedAt - a.updatedAt || a.key.localeCompare(b.key));
}

const KIND_WORD: Record<string, string> = {
  blocks: "document",
  markdown: "note",
  code: "code",
  json: "data",
  csv: "table",
  link: "link",
  html: "page",
  app: "app",
  svg: "drawing",
  image: "image",
  pdf: "pdf",
  office: "file",
  audio: "audio",
  video: "video",
  map: "mind map",
  board: "board",
  list: "list",
};

/** The kind word for a shelf row, lower case (the caps style uppercases it). */
export function shelfKindWord(kind: string): string {
  return KIND_WORD[kind] ?? "file";
}

/** `3:18` for a duration in milliseconds. */
export function clockOf(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Caps line under a row title: kind, then the one fact a preview gives (audio length, pdf pages), as in the mock. */
export function shelfCaps(item: Pick<ShelfItem, "kind" | "preview" | "version">): string {
  const parts = [shelfKindWord(item.kind)];
  if (item.kind === "audio" && item.preview?.durationMs) parts.push(clockOf(item.preview.durationMs));
  if (item.kind === "pdf" && item.preview?.pageCount) parts.push(`${item.preview.pageCount} ${item.preview.pageCount === 1 ? "page" : "pages"}`);
  if (item.version > 1) parts.push(`v${item.version}`);
  return parts.join(", ");
}

/** "Main, today" / "Health, Mon" / "Wealth, 4 Dec": room, then the day. */
export function roomAndDay(roomName: string, ts: number, now: number): string {
  const d = new Date(ts);
  const n = new Date(now);
  const same = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  let day: string;
  if (same(d, n)) day = "today";
  else if (now - ts < 6 * 86_400_000 && ts < now) day = DAYS[d.getDay()]!;
  else day = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return `${roomName}, ${day}`;
}

/** At most `n` bars from a stored waveform (0-255 values), as heights 0..1. */
export function waveformBars(waveform: readonly number[] | null | undefined, n = 22): number[] {
  if (!waveform?.length) return [];
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const from = Math.floor((i * waveform.length) / n);
    const to = Math.max(from + 1, Math.floor(((i + 1) * waveform.length) / n));
    let peak = 0;
    for (let j = from; j < to && j < waveform.length; j++) peak = Math.max(peak, waveform[j] ?? 0);
    out.push(Math.min(1, peak / 255));
  }
  return out;
}

/**
 * Whether the shelf must reload a room: a new message arrived (its last-message time moved), or it was never read.
 * Reading a room (unread going to 0) is not a reason. The room list doesn't say whether that message carries an
 * artifact, so any new message re-reads that one room (lane B: `lastMessage.hasArtifact` would narrow it).
 */
export function roomStamp(r: { lastMessage: { createdAt: number } | null; unreadCount?: number }): string {
  return String(r.lastMessage?.createdAt ?? 0);
}
