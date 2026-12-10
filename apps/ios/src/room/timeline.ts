// Ownership: Pure room timeline composition on core's slip model: `buildSlipTimeline` makes the day
// datelines, speaker groups and corner roles; this file adds the unread divider, agent read line, roll-call card,
// proposed cards, notices, unsent slips (joined to your trailing group), live floor rows and Host follow-up chips.
// A row that lands inside a group (a card, a notice) splits it for display only; every slip keeps core's corners.
import {
  buildSlipTimeline,
  PARTICIPANT_DEFAULTS,
  slipCorners,
  type OutboxItem,
  type ParticipantHandle,
  type ReadCursorEntry,
  type RoomAsk,
  type SlipCornerRole,
  type SlipCorners,
  type SlipItem,
} from "@parley/core";
import { stripMarkdownForPreview } from "../lib/stripMarkdown";
import type { FeedMessage, LiveRow, PendingActionView, RoomNotice } from "../data/types";
import { asideSpoken } from "./asideWords";
import { isFiledLine } from "./messageMenu";
import { isAskPing } from "./pendingActions";

/** One message inside a group: core's slip (role, corners, gap) plus what the owner sees. */
export type SlipRow = {
  key: string;
  message: FeedMessage;
  /** The words drawn on the slip: an Ask reads as the owner wrote it, a "Filed …" line is empty (its card is the message). */
  shownText: string;
  slip: SlipItem;
};

export type SlipGroupItem = {
  kind: "group";
  key: string;
  /** Core's group key: display pieces of one split group share it. */
  groupKey: string;
  author: ParticipantHandle;
  isOwner: boolean;
  /** Agents and Host name the group once; a continuation after a card does not repeat it. */
  showNameLine: boolean;
  /** Time of the group's first slip (one per group). */
  time: number;
  /** "pasted by you" joins the time on the name line. */
  provenance: string | null;
  /** True when this piece continues a group split by a card or notice (3 px above, not 18). */
  continues: boolean;
  rows: SlipRow[];
};

export type RoomItem =
  | { kind: "day"; key: string; label: string }
  | { kind: "unread"; key: string }
  | { kind: "readline"; key: string; label: string }
  | SlipGroupItem
  | { kind: "rollcall"; key: string; ask: RoomAsk }
  | { kind: "notice"; key: string; notice: RoomNotice }
  | { kind: "outbox"; key: string; item: OutboxItem; role: SlipCornerRole; corners: SlipCorners; tightGap: boolean }
  | { kind: "live"; key: string; row: LiveRow }
  | { kind: "pending"; key: string; action: PendingActionView }
  | { kind: "hostChips"; key: string; afterMessageId: string };

export type TimelineInput = {
  messages: readonly FeedMessage[];
  outbox: readonly OutboxItem[];
  live: readonly LiveRow[];
  notices: readonly RoomNotice[];
  asks: readonly RoomAsk[];
  cursors: readonly ReadCursorEntry[];
  /** Seq the unread divider was anchored to when the room opened (null = none). */
  unreadAnchorSeq: number | null;
  hostChipsDismissedFor: string | null;
  nowTs: number;
  /** Cards Host or an agent proposed; each sits under the message that proposed it, the rest at the end. */
  pending?: readonly PendingActionView[];
  /**
   * Something is on the floor or streaming, though `live` was left out: the room builds the thread without its live
   * rows (so a streamed chunk doesn't rebuild every group) and appends them itself.
   */
  liveActive?: boolean;
};

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
}

/** "Duet & Muse are caught up" — the read line never shows message numbers (v3). */
export function readLineLabel(cursors: readonly ReadCursorEntry[]): { seq: number; label: string } | null {
  const agents = cursors.filter((c) => c.participant !== "owner" && c.participant !== "host" && c.lastSeq > 0);
  if (!agents.length) return null;
  const seq = Math.max(...agents.map((c) => c.lastSeq));
  const names = agents.filter((c) => c.lastSeq === seq).map((c) => PARTICIPANT_DEFAULTS[c.participant].displayName);
  return { seq, label: `${joinNames(names)} ${names.length > 1 ? "are" : "is"} caught up` };
}

/** What the owner sees on the slip for one message (V5 keeps v4's two owner rewrites). */
export function shownTextOf(m: FeedMessage, asks: readonly RoomAsk[]): string {
  // A question card is a sheet drawn from `question`; the message's text is the plain line old clients read, never shown.
  if (m.question) return "";
  // A task's card is a card of its own, drawn from the task; the message's text is the plain line old clients read.
  if (m.topic === "task" && m.author === "owner") return "";
  if (m.author !== "owner") return m.text;
  // A file the owner shared: the card is the message (its footer says "filed by you"); the server's "Filed …" line is not shown.
  if (m.artifactId && isFiledLine(m.text)) return "";
  // A live Ask is stored with its mentions in front ("@duet @muse … question"); the owner wrote "@everyone question".
  const ask = asks.find((a) => a.messageId === m.id);
  return ask ? `@everyone ${ask.question}` : m.text;
}

/** Corner role of an unsent slip among the unsent ones, joined under a trailing owner group when there is one. */
export function outboxRole(index: number, total: number, stackedTop: boolean): SlipCornerRole {
  if (total === 1) return stackedTop ? "last" : "single";
  if (index === 0) return stackedTop ? "middle" : "first";
  if (index === total - 1) return "last";
  return "middle";
}

export function buildRoomTimeline(input: TimelineInput): RoomItem[] {
  const byId = new Map(input.messages.map((m) => [m.id, m]));
  const shown = new Map(input.messages.map((m) => [m.id, shownTextOf(m, input.asks)]));
  // Core groups what the owner sees: a filed line has no words, so it is a sheet with no slip and takes no corner role.
  const timeline = buildSlipTimeline(
    input.messages.map((m) => ({ ...m, text: shown.get(m.id) ?? m.text })),
    { nowTs: input.nowTs },
  );
  const read = readLineLabel(input.cursors);
  const lastSeq = input.messages[input.messages.length - 1]?.seq ?? 0;
  const lastMessage = input.messages[input.messages.length - 1];
  const askByMessage = new Map(input.asks.map((a) => [a.messageId, a]));
  const cards = (input.pending ?? []).filter((a) => !isAskPing(a));
  const cardsByMessage = new Map<string, PendingActionView[]>();
  const looseCards: PendingActionView[] = [];
  for (const a of cards) {
    if (a.messageId && byId.has(a.messageId)) cardsByMessage.set(a.messageId, [...(cardsByMessage.get(a.messageId) ?? []), a]);
    else looseCards.push(a);
  }
  const noticesBySeq = new Map<number, RoomNotice[]>();
  for (const n of input.notices) noticesBySeq.set(n.afterSeq, [...(noticesBySeq.get(n.afterSeq) ?? []), n]);

  const out: RoomItem[] = [];
  let unreadPlaced = false;

  for (const item of timeline) {
    if (item.kind === "day_divider") {
      out.push({ kind: "day", key: item.key, label: item.label });
      continue;
    }
    const first = byId.get(item.items[0]!.message.id);
    let piece: SlipGroupItem | null = null;
    const open = (continues: boolean, at: string): SlipGroupItem => ({
      kind: "group",
      key: continues ? `${item.key}:${at}` : item.key,
      groupKey: item.key,
      author: item.author,
      isOwner: item.isOwner,
      showNameLine: item.showNameLine && !continues,
      time: item.time,
      provenance: first?.via === "paste" ? "pasted by you" : null,
      continues,
      rows: [],
    });
    const close = () => {
      if (piece?.rows.length) out.push(piece);
      piece = null;
    };
    let started = false;
    for (const slip of item.items) {
      const m = byId.get(slip.message.id) ?? (slip.message as FeedMessage);
      if (!unreadPlaced && input.unreadAnchorSeq !== null && m.seq > input.unreadAnchorSeq && m.author !== "owner") {
        close();
        out.push({ kind: "unread", key: "unread" });
        unreadPlaced = true;
      }
      if (!piece) {
        piece = open(started, m.id);
        started = true;
      }
      (piece as SlipGroupItem).rows.push({ key: m.id, message: m, shownText: shown.get(m.id) ?? m.text, slip });

      const extras: RoomItem[] = [];
      const ask = askByMessage.get(m.id);
      if (ask) extras.push({ kind: "rollcall", key: `ask:${ask.id}`, ask });
      for (const a of cardsByMessage.get(m.id) ?? []) extras.push({ kind: "pending", key: `pending:${a.id}`, action: a });
      for (const n of noticesBySeq.get(m.seq) ?? []) extras.push({ kind: "notice", key: `notice:${n.id}`, notice: n });
      if (read && read.seq === m.seq && m.seq < lastSeq) extras.push({ kind: "readline", key: "readline", label: read.label });
      if (extras.length) {
        close();
        out.push(...extras);
      }
    }
    close();
  }

  // Follow-up chips sit under Host's reply only while it is the latest turn and nothing is pending.
  if (
    lastMessage &&
    lastMessage.author === "host" &&
    input.outbox.length === 0 &&
    input.live.length === 0 &&
    !input.liveActive &&
    input.hostChipsDismissedFor !== lastMessage.id
  ) {
    out.push({ kind: "hostChips", key: `chips:${lastMessage.id}`, afterMessageId: lastMessage.id });
  }

  for (const a of looseCards) out.push({ kind: "pending", key: `pending:${a.id}`, action: a });

  // Unsent slips join your trailing group: the last sent slip gives up its tight corner to the one below (mock: sent
  // "first", unsent "last"). Only when nothing else sits between them.
  const tail = out[out.length - 1];
  const stackedTop = lastMessage?.author === "owner" && tail?.kind === "group" && tail.isOwner && input.outbox.length > 0;
  if (stackedTop && tail?.kind === "group") {
    for (let i = tail.rows.length - 1; i >= 0; i -= 1) {
      const r = tail.rows[i]!;
      if (!r.slip.hasSlip) continue;
      const role: SlipCornerRole = r.slip.role === "single" || r.slip.role === "first" ? "first" : "middle";
      // A new group object: groups are reused across rebuilds (`reuseGroups`), so one is never changed in place.
      const rows = [...tail.rows];
      rows[i] = { ...r, slip: { ...r.slip, role, corners: slipCorners(role, "right") } };
      out[out.length - 1] = { ...tail, rows };
      break;
    }
  }
  input.outbox.forEach((o, idx) => {
    const role = outboxRole(idx, input.outbox.length, stackedTop);
    out.push({ kind: "outbox", key: `out:${o.clientId}`, item: o, role, corners: slipCorners(role, "right"), tightGap: idx > 0 || stackedTop });
  });
  for (const row of input.live) out.push({ kind: "live", key: row.id, row });
  return out;
}

const messageKeys = new WeakMap<object, string>();
/** Everything a slip, its sheets and its capsules draw from one message (the live feed hands fresh objects every chunk). */
function messageKey(m: FeedMessage): string {
  let k = messageKeys.get(m);
  if (k === undefined) {
    k = JSON.stringify(m);
    messageKeys.set(m, k);
  }
  return k;
}

function sameCorners(a: SlipCorners | null, b: SlipCorners | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.topLeft === b.topLeft && a.topRight === b.topRight && a.bottomLeft === b.bottomLeft && a.bottomRight === b.bottomRight;
}

function sameGroup(a: SlipGroupItem, b: SlipGroupItem): boolean {
  if (a.key !== b.key || a.groupKey !== b.groupKey || a.author !== b.author || a.isOwner !== b.isOwner || a.showNameLine !== b.showNameLine) return false;
  if (a.time !== b.time || a.provenance !== b.provenance || a.continues !== b.continues || a.rows.length !== b.rows.length) return false;
  return a.rows.every((r, i) => {
    const o = b.rows[i]!;
    return (
      r.key === o.key &&
      r.shownText === o.shownText &&
      r.slip.hasSlip === o.slip.hasSlip &&
      r.slip.role === o.slip.role &&
      r.slip.tightGap === o.slip.tightGap &&
      sameCorners(r.slip.corners, o.slip.corners) &&
      (r.message === o.message || messageKey(r.message) === messageKey(o.message))
    );
  });
}

/**
 * Hands back last build's group object for every group that draws the same (by key and content), so a memoised group
 * skips its render; `cache` is replaced with this build's groups. Other rows pass through.
 */
export function reuseGroups(items: RoomItem[], cache: Map<string, SlipGroupItem>): RoomItem[] {
  const next = new Map<string, SlipGroupItem>();
  const out = items.map((item) => {
    if (item.kind !== "group") return item;
    const prev = cache.get(item.key);
    const kept = prev && sameGroup(prev, item) ? prev : item;
    next.set(item.key, kept);
    return kept;
  });
  cache.clear();
  for (const [k, v] of next) cache.set(k, v);
  return out;
}

/** The list index of the row that holds this message (a quote's tap scrolls there); -1 when it is not in the loaded window. */
export function indexOfMessage(items: readonly RoomItem[], messageId: string): number {
  return items.findIndex((i) => i.kind === "group" && i.rows.some((r) => r.message.id === messageId));
}

/** The web build's label for a group's region ("Instinct, 9:14", "You"): its slips are read after it, in order. */
export function groupHeadLabel(group: Pick<SlipGroupItem, "author" | "isOwner" | "provenance"> & { rows?: readonly { message: Pick<FeedMessage, "aside"> }[] }, time: string): string {
  if (group.isOwner) return group.rows?.length && group.rows.every((r) => r.message.aside) ? "Your aside" : "You";
  const name = PARTICIPANT_DEFAULTS[group.author].displayName;
  return group.provenance ? `${name}, ${group.provenance}, ${time}` : `${name}, ${time}`;
}

/** What VoiceOver reads for a group: "Instinct, 9:14. Fly Tuesday…"; yours read "You: …". */
export function groupLabel(group: Pick<SlipGroupItem, "author" | "isOwner" | "provenance" | "rows">, time: string): string {
  // Spoken as plain words: markdown markers ("**€180**") are not read out.
  const words = group.rows.map((r) => (r.message.author === "owner" ? r.shownText : stripMarkdownForPreview(r.shownText)).trim()).filter(Boolean).join(" ");
  // An aside reads as its own thing, with the time and the fixed line, never as a message to the room.
  if (group.isOwner && group.rows.some((r) => r.message.aside)) {
    return group.rows
      .map((r) => (r.message.aside ? asideSpoken(r.message.createdAt, r.shownText) : r.shownText.trim() ? `You: ${r.shownText.trim()}` : ""))
      .filter(Boolean)
      .join(" ");
  }
  if (group.isOwner) return words ? `You: ${words}` : "You";
  const name = PARTICIPANT_DEFAULTS[group.author].displayName;
  const head = group.provenance ? `${name}, ${group.provenance}, ${time}` : `${name}, ${time}`;
  return words ? `${head}. ${words}` : head;
}
