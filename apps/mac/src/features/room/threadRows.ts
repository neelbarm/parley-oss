// Ownership: assembles the virtual list rows via `@parley/core` `buildSlipTimeline` (messages, dividers, roll-call, ping, notices, outbox, floor).
import {
  PARTICIPANT_DEFAULTS,
  buildSlipTimeline,
  inspectUntrustedText,
  slipCorners,
  slipGroupLabel,
  type AgentHandle,
  type OutboxItem,
  type ParticipantHandle,
  type RoomAsk,
  type RoomMessage,
  type SlipCornerRole,
  type SlipCorners,
  type SlipGroup,
  type SlipItem,
} from "@parley/core";
import { COPY } from "@parley/core";
import { isThinkingMessage } from "../../data/live/hostActivity";
import type { PendingActionView, RoomNotice, RoomState, ThinkingRow, UploadRow } from "../../data/types";
import { isAskPing } from "./pendingActions";
import { formatClock } from "../../ui/time";

export const COPY_NOT_SENT = "Not sent to any agent.";


export type ThreadMessageRow = {
  kind: "message";
  key: string;
  message: RoomMessage;
  slip: SlipItem;
  groupKey: string;
  author: ParticipantHandle;
  isOwner: boolean;
  showNameLine: boolean;
  groupTime: number;
  isGroupStart: boolean;
  isGroupEnd: boolean;
  fresh: boolean;
  streaming: boolean;
  shownText: string | null;
  /** The owner's aside (B12): drawn as a hollow note, read as "Your aside", and never the message the read line sits under. */
  aside: boolean;
};

export type ThreadRow =
  | { kind: "day"; key: string; label: string }
  | { kind: "unread"; key: string }
  | ThreadMessageRow
  | { kind: "rollcall"; key: string; ask: RoomAsk }
  | { kind: "ping"; key: string; handle: AgentHandle; afterSeq: number; askId: string | null }
  | { kind: "pending"; key: string; action: PendingActionView }
  | { kind: "upload"; key: string; upload: UploadRow }
  | { kind: "notice"; key: string; notice: RoomNotice }
  | { kind: "outbox"; key: string; item: OutboxItem; stackedTop: boolean; corners: SlipCorners; role: SlipCornerRole }
  | { kind: "thinking"; key: string; row: ThinkingRow }
  /** The read line under the owner's latest message. The row holds no sentence: the component builds it from facts and the clock. */
  | { kind: "readline"; key: string; messageId: string; seq: number; createdAt: number }
  /** "Open to the room since 9:52": under the last answer of a blind ask that has closed. */
  | { kind: "opened"; key: string; at: number };

export type ThreadDisplayRow =
  | Exclude<ThreadRow, ThreadMessageRow>
  | {
      kind: "message_group";
      key: string;
      groupKey: string;
      author: ParticipantHandle;
      isOwner: boolean;
      showNameLine: boolean;
      groupTime: number;
      ariaLabel: string;
      items: ThreadMessageRow[];
    };

function buildMessageGroupAriaLabel(
  author: ParticipantHandle,
  isOwner: boolean,
  groupTime: number,
  items: readonly ThreadMessageRow[],
): string {
  const header = isOwner
    ? COPY.slips.youName
    : slipGroupLabel(PARTICIPANT_DEFAULTS[author].displayName, formatClock(groupTime));
  const texts = items
    .map((item) => {
      const t = item.shownText !== null ? item.shownText.trim() : inspectUntrustedText(item.message.text).displayPlainText.trim();
      // An aside names itself first and ends with the fixed line, so a screen reader never reads it as sent to the room.
      return item.aside && t.length > 0 ? `Your aside, ${formatClock(item.message.createdAt)}: ${t} ${COPY_NOT_SENT}` : t;
    })
    .filter((t) => t.length > 0);
  if (items.every((i) => i.aside) && texts.length > 0) return texts.join(" ");
  return texts.length > 0 ? `${header}. ${texts.join(" ")}` : header;
}

export type MessageGroupRow = Extract<ThreadDisplayRow, { kind: "message_group" }>;
/** Group rows from the previous build, by group key; reused when nothing that draws them changed. */
export type GroupRowCache = Map<string, MessageGroupRow>;

/**
 * Same message as far as drawing goes. The live feed maps every update to fresh objects, so identity alone would
 * never match there; the fields a message draws are compared instead.
 */
function sameMessage(a: RoomMessage, b: RoomMessage): boolean {
  return (
    a === b ||
    (a.id === b.id &&
      a.text === b.text &&
      a.status === b.status &&
      a.author === b.author &&
      a.artifactId === b.artifactId &&
      a.askId === b.askId &&
      a.via === b.via &&
      a.createdAt === b.createdAt &&
      a.hasControlChars === b.hasControlChars)
  );
}

function sameItem(a: ThreadMessageRow, b: ThreadMessageRow): boolean {
  return (
    a.key === b.key &&
    sameMessage(a.message, b.message) &&
    a.shownText === b.shownText &&
    a.fresh === b.fresh &&
    a.streaming === b.streaming &&
    a.aside === b.aside &&
    a.showNameLine === b.showNameLine &&
    a.isGroupStart === b.isGroupStart &&
    a.isGroupEnd === b.isGroupEnd &&
    a.slip.role === b.slip.role &&
    a.slip.hasSlip === b.slip.hasSlip &&
    a.slip.tightGap === b.slip.tightGap
  );
}

function sameGroup(prev: MessageGroupRow, items: readonly ThreadMessageRow[], first: ThreadMessageRow): boolean {
  if (prev.items.length !== items.length || prev.groupTime !== first.groupTime || prev.showNameLine !== first.showNameLine) return false;
  for (let i = 0; i < items.length; i += 1) if (!sameItem(prev.items[i]!, items[i]!)) return false;
  return true;
}

/**
 * Merges contiguous `message` rows belonging to the same `SlipGroup` so VoiceOver reads each group as one element.
 * With a cache, a group whose items are unchanged comes back as the very same object (so `memo(MessageGroupRow)`
 * skips it) and its label is not rebuilt: a streamed token only rebuilds the streaming group. Rows are never mutated.
 */
export function groupThreadRows(rows: readonly ThreadRow[], cache?: GroupRowCache): ThreadDisplayRow[] {
  const out: ThreadDisplayRow[] = [];
  const next: GroupRowCache = new Map();
  let run: ThreadMessageRow[] = [];
  const flush = () => {
    if (run.length === 0) return;
    const items = run;
    run = [];
    const first = items[0]!;
    const key = first.isGroupStart ? first.groupKey : `${first.groupKey}:${first.key}`;
    const prev = cache?.get(key);
    const row: MessageGroupRow =
      prev && sameGroup(prev, items, first)
        ? prev
        : {
            kind: "message_group",
            key,
            groupKey: first.groupKey,
            author: first.author,
            isOwner: first.isOwner,
            showNameLine: first.showNameLine,
            groupTime: first.groupTime,
            ariaLabel: buildMessageGroupAriaLabel(first.author, first.isOwner, first.groupTime, items),
            items,
          };
    next.set(key, row);
    out.push(row);
  };
  for (const row of rows) {
    if (row.kind !== "message") {
      flush();
      out.push(row);
      continue;
    }
    if (run.length > 0 && run[0]!.groupKey !== row.groupKey) flush();
    run.push(row);
  }
  flush();
  if (cache) {
    cache.clear();
    for (const [k, v] of next) cache.set(k, v);
  }
  return out;
}

function visibleMessages(messages: readonly RoomMessage[]): RoomMessage[] {
  return messages.filter((m) => !isThinkingMessage(m));
}

/**
 * A verdict is drawn once. While its ask's card is in the thread (its question is loaded), the card shows the verdict and opens it,
 * so the agent's announcement row with the same artifact is left out. Without the question there is no card, so it stays.
 */
function withoutDrawnVerdicts(messages: RoomMessage[], s: RoomState): RoomMessage[] {
  const loaded = new Set(messages.map((m) => m.id));
  const drawn = new Set<string>();
  for (const a of Object.values(s.asks)) {
    if (a.verdictArtifactId && (a.blind !== true || typeof a.closedAt === "number") && loaded.has(a.messageId)) drawn.add(a.verdictArtifactId);
  }
  if (drawn.size === 0) return messages;
  return messages.filter((m) => !(m.author !== "owner" && m.artifactId && drawn.has(m.artifactId)));
}

function outboxRole(index: number, total: number, stackedTop: boolean): SlipCornerRole {
  if (total === 1) return stackedTop ? "last" : "single";
  if (index === 0) return stackedTop ? "middle" : "first";
  if (index === total - 1) return "last";
  return "middle";
}

function appendGroupMessages(
  rows: ThreadRow[],
  group: SlipGroup,
  s: RoomState,
  mountedAt: number,
  cardsByMessage: Map<string, PendingActionView[]>,
  noticesByAfter: Map<number, RoomNotice[]>,
  pingHandles: Set<RoomState["participants"][number]["handle"]>,
  unreadState: { placed: boolean },
  realById: ReadonlyMap<string, RoomMessage>,
): void {
  group.items.forEach((slip, idx) => {
    const m = realById.get(slip.message.id) ?? slip.message;
    if (!unreadState.placed && s.unreadAnchorSeq > 0 && m.seq > s.unreadAnchorSeq && m.author !== "owner") {
      rows.push({ kind: "unread", key: "unread" });
      unreadState.placed = true;
    }
    const ask = m.askId ? s.asks[m.askId] : undefined;
    rows.push({
      kind: "message",
      key: m.id,
      message: m,
      slip,
      groupKey: group.key,
      author: group.author,
      isOwner: group.isOwner,
      showNameLine: group.showNameLine && idx === 0,
      groupTime: group.time,
      isGroupStart: idx === 0,
      isGroupEnd: idx === group.items.length - 1,
      fresh: m.createdAt > mountedAt,
      streaming: m.id in s.streaming,
      aside: s.messageMarks[m.id]?.aside === true,
      // The server stores an Ask as "@duet @muse @instinct @dots question"; the owner wrote "@everyone question" and sees that.
      shownText: m.author === "owner" && ask?.messageId === m.id ? `@everyone ${ask.question}` : null,
    });
    // A closed blind ask opens to the room under its last answer: what is said below was written with the answers in view.
    const answered = m.askId ? s.asks[m.askId] : undefined;
    if (answered && answered.blind === true && typeof answered.closedAt === "number" && answered.messageId !== m.id) {
      const last = [...(answered.arrivals ?? [])].sort((x, y) => y.index - x.index)[0];
      if (last && last.messageId === m.id) rows.push({ kind: "opened", key: `opened:${answered.id}`, at: answered.closedAt });
    }
    // Answers and the comparison carry the askId too: the roll-call belongs under the question only.
    // Keep an ask's card after Compare while its verdict is requested or filed; blind cards remain visible throughout.
    if (ask && ask.messageId === m.id && (!ask.compareArtifactId || ask.blind === true || ask.chair != null || ask.verdictArtifactId)) {
      rows.push({ kind: "rollcall", key: `ask:${ask.id}`, ask });
    }
    // A filing line ("Filed x from @dots") and an Ask carry mentions but are not requests to ping: the roll-call seats handle asks.
    if (m.author === "owner" && !m.artifactId && !m.askId) {
      for (const h of m.mentions) {
        if (!pingHandles.has(h)) continue;
        const replied = s.messages.some((x) => x.seq > m.seq && x.author === h);
        if (!replied) rows.push({ kind: "ping", key: `ping:${m.id}:${h}`, handle: h as AgentHandle, afterSeq: m.seq, askId: m.askId ?? null });
      }
    }
    for (const a of cardsByMessage.get(m.id) ?? []) rows.push({ kind: "pending", key: `pending:${a.id}`, action: a });
    for (const n of noticesByAfter.get(m.seq) ?? []) rows.push({ kind: "notice", key: `notice:${n.id}`, notice: n });
  });
}

/** The task's card is drawn from `tasks.card`; its text is only the plain fallback, so it makes no message (as a question card). */
export function isTaskCardMessage(m: Pick<RoomMessage, "topic" | "author">): boolean {
  return m.topic === "task" && m.author === "owner";
}

export function buildThreadRows(s: RoomState, mountedAt: number, nowTs = Date.now(), opts: { taskCards?: boolean } = {}): ThreadRow[] {
  const rows: ThreadRow[] = [];
  const visible = withoutDrawnVerdicts(visibleMessages(s.messages), s);
  const realById = new Map(visible.map((m) => [m.id, m]));
  // A question card is drawn from its `question`; its text is only the plain-message fallback, so it makes no message (and takes no
  // corner role among the group's messages). The real message is restored on `row.message` below.
  const forTimeline = visible.map((m) => (s.questions[m.id] || (opts.taskCards && isTaskCardMessage(m)) ? { ...m, text: "" } : m));
  const timeline = buildSlipTimeline(forTimeline, { nowTs });
  const pingHandles = new Set(s.participants.filter((p) => p.mode === "ping" && !p.paused).map((p) => p.handle));
  const lastMsg = visible[visible.length - 1];
  const unreadState = { placed: false };
  const noticesByAfter = new Map<number, RoomNotice[]>();
  for (const n of s.notices) noticesByAfter.set(n.afterSeq, [...(noticesByAfter.get(n.afterSeq) ?? []), n]);
  // Host-proposed cards sit under the Host message that proposed them; the rest go at the end.
  const cards = (s.pendingActions ?? []).filter((a) => a.expiresAt > nowTs && !isAskPing(a));
  const messageIds = new Set(s.messages.map((m) => m.id));
  const cardsByMessage = new Map<string, PendingActionView[]>();
  const looseCards: PendingActionView[] = [];
  for (const a of cards) {
    if (a.messageId && messageIds.has(a.messageId)) cardsByMessage.set(a.messageId, [...(cardsByMessage.get(a.messageId) ?? []), a]);
    else looseCards.push(a);
  }
  for (const m of s.messages) {
    if (isThinkingMessage(m)) {
      for (const a of cardsByMessage.get(m.id) ?? []) looseCards.push(a);
    }
  }

  for (const item of timeline) {
    if (item.kind === "day_divider") {
      rows.push({ kind: "day", key: item.key, label: item.label });
      continue;
    }
    appendGroupMessages(rows, item, s, mountedAt, cardsByMessage, noticesByAfter, pingHandles, unreadState, realById);
  }
  // The read line sits right under the owner's latest message, once it is sent and some agent is in the room to have read it.
  const unsentNow = s.outbox.items.some((i) => i.status !== "sent");
  const hasAgent = s.currentRoomMembers.some((h) => h !== "host");
  if (hasAgent && !unsentNow) {
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const r = rows[i];
      if (r && r.kind === "message" && r.isOwner && !r.aside && r.slip.hasSlip && r.message.seq > 0) {
        // The ask's roll-call and a ping chip belong to the owner's message: the read line goes under them.
        let at = i + 1;
        while (rows[at] && (rows[at]!.kind === "rollcall" || rows[at]!.kind === "ping")) at += 1;
        rows.splice(at, 0, { kind: "readline", key: `readline:${r.message.id}`, messageId: r.message.id, seq: r.message.seq, createdAt: r.message.createdAt });
        break;
      }
    }
  }
  for (const a of looseCards) rows.push({ kind: "pending", key: `pending:${a.id}`, action: a });

  const unsent = s.outbox.items.filter((i) => i.status !== "sent");
  // The owner's unsent message joins the owner's last sent one only when nothing sits between them: a ping, an approval or a notice is another
  // speaker, so the message then starts a new block 18 below it (DESIGN-QA M-C 11).
  const lastRow = rows[rows.length - 1];
  const stackedTop = lastMsg?.author === "owner" && lastRow?.kind === "message" && lastRow.isOwner;
  if (stackedTop && unsent.length > 0) {
    // Trailing owner message joins visually with the first unsent message below it.
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const r = rows[i];
      if (r && r.kind === "message" && r.isOwner && r.slip.hasSlip) {
        const nextRole: SlipCornerRole = r.slip.role === "single" ? "first" : "middle";
        r.slip = { ...r.slip, role: nextRole, corners: slipCorners(nextRole, "right") };
        break;
      }
      if (r && r.kind === "message") break;
    }
  }

  unsent.forEach((item, idx) => {
    const role = outboxRole(idx, unsent.length, stackedTop);
    rows.push({
      kind: "outbox",
      key: `out:${item.clientId}`,
      item,
      stackedTop: idx > 0 || stackedTop,
      role,
      corners: slipCorners(role, "right"),
    });
  });

  for (const u of s.uploads ?? []) rows.push({ kind: "upload", key: `upload:${u.id}`, upload: u });
  for (const t of s.thinking) rows.push({ kind: "thinking", key: `think:${t.id}`, row: t });
  return rows;
}
