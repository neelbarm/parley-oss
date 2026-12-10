// Ownership: Pure room-list rules (DESIGN-V4 §9.17) — summaries, order (Main first), unread sum and "99+", create
// validation (a name and at least one agent), first-screen rule, previews, reorder, and room-titled alert text.
import {
  AGENT_HANDLES,
  MAX_ROOM_NAME_CHARS,
  MAX_ROOM_PURPOSE_CHARS,
  PARTICIPANT_DEFAULTS,
  UNREAD_CAP,
  type AgentHandle,
  type ParticipantHandle,
} from "@parley/core";
import { stripMarkdownForPreview } from "../lib/stripMarkdown";

/** Outbox / cache key for Main before `rooms.list` has told us its real id (and for anything saved before rooms). */
export const MAIN_KEY = "__main__";

/** The one sentence for anything that needs the connection and would otherwise queue and run later. */
export const OFFLINE_TRY_AGAIN = "You're offline. Try again when you're back.";

/** The key a room's draft and composer live under: Main is `__main__` even after its real id is known. */
export function draftKeyOf(state: { isMain: boolean; roomKey: string }): string {
  return state.isMain ? MAIN_KEY : state.roomKey;
}

export type RoomMember = AgentHandle | "host";

export type RoomLast = { author: ParticipantHandle; preview: string; createdAt: number; /** The last message is an aside: the preview marks it (B12). */ aside?: boolean } | null;

export type RoomSummary = {
  id: string;
  slug: string;
  name: string;
  purpose: string | null;
  members: RoomMember[];
  paused: boolean;
  order: number;
  unreadCount: number;
  unreadCapped: boolean;
  lastMessage: RoomLast;
  /** Non-null means this room's ledger is on (`rooms.list`); read from the list, so nothing extra is read for it. */
  ledgerArtifactId?: string | null;
};

export type ArchivedRoom = Omit<RoomSummary, "unreadCount" | "unreadCapped"> & { archivedAt: number };

export type RoomDraft = { name: string; purpose?: string; members: RoomMember[] };
export type RoomPatch = { name?: string; purpose?: string | null; members?: RoomMember[]; paused?: boolean };

const MEMBER_ORDER: readonly RoomMember[] = ["muse", "instinct", "duet", "dots", "host"];
const KNOWN = new Set<string>(MEMBER_ORDER);

/** Keeps only handles the app knows, in the key-stack order; anything else from the server is dropped. */
export function cleanMembers(members: readonly string[]): RoomMember[] {
  const set = new Set(members.filter((m) => KNOWN.has(m)));
  return MEMBER_ORDER.filter((m) => set.has(m));
}

export function isMain(room: Pick<RoomSummary, "slug">): boolean {
  return room.slug === "main";
}

/** Main first, then the owner's order (ties by name so the list never shuffles). */
export function sortRooms<T extends Pick<RoomSummary, "slug" | "order" | "name">>(rooms: readonly T[]): T[] {
  return [...rooms].sort((a, b) => {
    if (isMain(a) !== isMain(b)) return isMain(a) ? -1 : 1;
    return a.order - b.order || a.name.localeCompare(b.name);
  });
}

/** Sum of unread across active rooms for the app badge. A capped room counts as past the cap, so the sum reads "99+". */
export function totalUnread(rooms: readonly Pick<RoomSummary, "unreadCount" | "unreadCapped">[]): number {
  let sum = 0;
  for (const r of rooms) sum += r.unreadCapped ? Math.max(UNREAD_CAP + 1, r.unreadCount) : Math.max(0, r.unreadCount);
  return sum;
}

/** Badge text: "" for none, the number, or "99+". */
export function badgeLabel(n: number): string {
  if (n <= 0) return "";
  return n > UNREAD_CAP ? `${UNREAD_CAP}+` : String(n);
}

/** The readout on a room row: null when nothing is unread (no readout at all), else "3" or "99+". */
export function unreadText(room: Pick<RoomSummary, "unreadCount" | "unreadCapped">): string | null {
  if (room.unreadCount <= 0 && !room.unreadCapped) return null;
  return room.unreadCapped || room.unreadCount > UNREAD_CAP ? `${UNREAD_CAP}+` : String(room.unreadCount);
}

/** What VoiceOver says for the unread readout: "3 unread", "99+ unread". */
export function unreadA11y(room: Pick<RoomSummary, "unreadCount" | "unreadCapped">): string | null {
  const t = unreadText(room);
  return t === null ? null : `${t} unread`;
}

export function hasAgent(members: readonly string[]): boolean {
  return AGENT_HANDLES.some((h) => members.includes(h));
}

/** "Create room" (and Save in room settings) is enabled only with a name and at least one agent (Host alone is not enough). */
export function canCreateRoom(name: string, purpose: string, members: readonly string[]): boolean {
  const n = name.trim();
  if (n.length === 0 || n.length > MAX_ROOM_NAME_CHARS) return false;
  if (purpose.trim().length > MAX_ROOM_PURPOSE_CHARS) return false;
  return hasAgent(members);
}

/** One line under a room's name: the speaker's bare mark and a plain preview (never raw markdown), or the pause line. */
export function roomPreview(room: Pick<RoomSummary, "paused" | "lastMessage">): { author: ParticipantHandle | null; text: string; paused: boolean; aside: boolean } {
  if (room.paused) return { author: null, text: "Paused by you", paused: true, aside: false };
  if (!room.lastMessage) return { author: null, text: "No messages yet", paused: false, aside: false };
  const text = stripMarkdownForPreview(room.lastMessage.preview) || "Shared a document";
  return { author: room.lastMessage.author, text, paused: false, aside: room.lastMessage.aside === true };
}

/** At most four member keys, then "+N" as a count (§9.17). */
export function memberStack(members: readonly RoomMember[]): { keys: RoomMember[]; more: number } {
  const ordered = cleanMembers(members);
  return { keys: ordered.slice(0, 4), more: Math.max(0, ordered.length - 4) };
}

/** Moves one non-Main room up or down; Main never moves and nothing moves above it. Returns ids in the new order. */
export function moveRoom(ids: readonly string[], mainId: string | null, id: string, delta: -1 | 1): string[] {
  const out = [...ids];
  const i = out.indexOf(id);
  const j = i + delta;
  if (i < 0 || id === mainId || j < 0 || j >= out.length || out[j] === mainId) return out;
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

/** `order` values for the non-Main rooms after a reorder (1, 2, 3…), only for rows whose order changed. */
export function orderPatches(rooms: readonly Pick<RoomSummary, "id" | "slug" | "order">[], ids: readonly string[]): { id: string; order: number }[] {
  const byId = new Map(rooms.map((r) => [r.id, r]));
  const out: { id: string; order: number }[] = [];
  let n = 1;
  for (const id of ids) {
    const r = byId.get(id);
    if (!r || isMain(r)) continue;
    if (r.order !== n) out.push({ id, order: n });
    n += 1;
  }
  return out;
}

/** Alert text for an agent post: the room name is the title, "Muse: …" the body (§9.17). Ping text never names a room. */
export function notificationFor(input: { roomName: string; author: ParticipantHandle; text: string; showPreview: boolean }): { title: string; body: string } {
  const speaker = PARTICIPANT_DEFAULTS[input.author].displayName;
  const preview = input.showPreview ? stripMarkdownForPreview(input.text).slice(0, 140).trim() : "";
  return { title: input.roomName, body: `${speaker}: ${preview || "New message"}` };
}

/** An agent Maker's draft keeps its topic so the made document lands in the right thread when the owner sends it. */
export type DraftMeta = { topic: string; target: string };

/** Adds words to a draft on a new line; words already in it (a second tap) are not added again; an agent Maker's topic stays. */
export function appendTo(drafts: Map<string, string>, metas: Map<string, DraftMeta>, key: string, text: string, meta?: DraftMeta): void {
  const add = text.trim();
  if (!add) return;
  const have = drafts.get(key) ?? "";
  if (!have.includes(add)) drafts.set(key, have.trim() ? `${have.replace(/\s+$/, "")}\n${add}` : add);
  if (meta) metas.set(key, meta);
}
