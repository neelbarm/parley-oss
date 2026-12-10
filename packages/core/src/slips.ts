/**
 * Ownership: Slip model (`packages/core/src/slips.ts`): groups, corner roles, owner mirror, long-slip clamp, quote inset and unsent states. Pure data; clients draw it.
 */

import { MESSAGE_GROUP_WINDOW_MS, type AgentHandle, type ParticipantHandle } from "./constants";
import { COPY } from "./copy";
import { formatDayDividerLabel, toDateKey } from "./grouping";
import type { RoomMessage } from "./schemas";
import { DESIGN_TOKENS, NUMERIC_TOKENS } from "./tokens";

export type SlipPlatform = "iphone" | "mac";
export type SlipSide = "left" | "right";
export type SlipCornerRole = "single" | "first" | "middle" | "last";

/** Long speech clamps at 14 lines on iPhone and 18 on Mac. */
export const SLIP_CLAMP_LINES: Readonly<Record<SlipPlatform, number>> = {
  iphone: 14,
  mac: 18,
};

/**
 * Rough characters per line inside a slip (max width less padding, at the slip prose size). Clients that can
 * measure real text pass their own number; these keep the clamp decision identical when they cannot.
 */
export const SLIP_CHARS_PER_LINE: Readonly<Record<SlipPlatform, number>> = {
  iphone: 38,
  mac: 72,
};

export type SlipCorners = {
  readonly topLeft: number;
  readonly topRight: number;
  readonly bottomLeft: number;
  readonly bottomRight: number;
};

export type SlipItem = {
  key: string;
  message: RoomMessage;
  /** False for a message with no words (an artifact or ask posted bare): it has a sheet and no slip. */
  hasSlip: boolean;
  /** Corner role among the group's slips; null when `hasSlip` is false. */
  role: SlipCornerRole | null;
  corners: SlipCorners | null;
  /** True when this slip follows another slip of the same group (3 px gap, not 4). */
  tightGap: boolean;
};

export type SlipGroup = {
  kind: "group";
  key: string;
  author: ParticipantHandle;
  isOwner: boolean;
  side: SlipSide;
  /** Agents and Host have a name line; your groups never do. */
  showNameLine: boolean;
  /** Time of the first slip, shown once on the name line. */
  time: number;
  dateKey: string;
  items: SlipItem[];
};

export type SlipDayDivider = {
  kind: "day_divider";
  key: string;
  dateKey: string;
  label: string;
};

export type SlipTimelineItem = SlipDayDivider | SlipGroup;

function radii() {
  const r = NUMERIC_TOKENS.radiusPx;
  return { far: r.slip, join: r.slipJoin, tight: r.slipSpeaker };
}

/**
 * Corner radii for one slip. Agents sit left: the speaker side is the left, the first
 * slip has the one tight corner top-left, and the last slip rounds its bottom-left back to far. You sit right:
 * the mirror, with the tight corner bottom-right on the last slip. Slips of one group meet on 8 px joins.
 */
export function slipCorners(role: SlipCornerRole, side: SlipSide): SlipCorners {
  const { far, join, tight } = radii();
  const opensGroup = role === "single" || role === "first";
  const closesGroup = role === "single" || role === "last";
  if (side === "left") {
    return {
      topLeft: opensGroup ? tight : join,
      topRight: far,
      bottomRight: far,
      bottomLeft: closesGroup ? far : join,
    };
  }
  return {
    topLeft: far,
    bottomLeft: far,
    topRight: opensGroup ? far : join,
    bottomRight: closesGroup ? tight : join,
  };
}

function hasWords(message: RoomMessage): boolean {
  return message.text.trim().length > 0;
}

function sameGroup(
  prev: RoomMessage,
  curr: RoomMessage,
  prevDateKey: string,
  currDateKey: string,
): boolean {
  if (prevDateKey !== currDateKey) return false;
  if (prev.author !== curr.author) return false;
  // The name line says "pasted by you" for the group, so a pasted slip never shares a group with a live one.
  if (prev.author !== "owner" && (prev.via === "paste") !== (curr.via === "paste")) return false;
  const delta = curr.createdAt - prev.createdAt;
  // Exactly three minutes still groups; one millisecond more starts a new group.
  return delta >= 0 && delta <= MESSAGE_GROUP_WINDOW_MS;
}

/**
 * Builds the thread: day datelines and speaker groups in ascending `seq` order. A group is one speaker's
 * consecutive messages within 3 minutes of the previous one, on one day, with nothing from anyone else between.
 * Replies, artifacts and asks do not break a group (the quote lives inside the slip, sheets attach under it).
 */
export function buildSlipTimeline(
  messages: readonly RoomMessage[],
  options?: { nowTs?: number; timeZone?: string },
): SlipTimelineItem[] {
  const nowTs = options?.nowTs ?? Date.now();
  const timeZone = options?.timeZone;
  const sorted = [...messages].sort((a, b) => a.seq - b.seq);

  const runs: { messages: RoomMessage[]; dateKey: string }[] = [];
  for (const msg of sorted) {
    const dateKey = toDateKey(msg.createdAt, timeZone);
    const run = runs[runs.length - 1];
    const prev = run?.messages[run.messages.length - 1];
    if (run && prev && sameGroup(prev, msg, run.dateKey, dateKey)) {
      run.messages.push(msg);
    } else {
      runs.push({ messages: [msg], dateKey });
    }
  }

  const out: SlipTimelineItem[] = [];
  let lastDateKey: string | null = null;
  for (const run of runs) {
    const first = run.messages[0]!;
    if (run.dateKey !== lastDateKey) {
      out.push({
        kind: "day_divider",
        // The first id keeps the key unique when createdAt does not rise with seq (one day can repeat).
        key: `day:${run.dateKey}:${first.id}`,
        dateKey: run.dateKey,
        label: formatDayDividerLabel(first.createdAt, nowTs, timeZone),
      });
      lastDateKey = run.dateKey;
    }

    const isOwner = first.author === "owner";
    const side: SlipSide = isOwner ? "right" : "left";
    const slipCount = run.messages.filter(hasWords).length;
    let seen = 0;
    const items: SlipItem[] = run.messages.map((message) => {
      if (!hasWords(message)) {
        return { key: message.id, message, hasSlip: false, role: null, corners: null, tightGap: false };
      }
      const role: SlipCornerRole =
        slipCount === 1 ? "single" : seen === 0 ? "first" : seen === slipCount - 1 ? "last" : "middle";
      const item: SlipItem = {
        key: message.id,
        message,
        hasSlip: true,
        role,
        corners: slipCorners(role, side),
        tightGap: seen > 0,
      };
      seen += 1;
      return item;
    });

    out.push({
      kind: "group",
      key: `group:${first.id}`,
      author: first.author,
      isOwner,
      side,
      showNameLine: !isOwner,
      time: first.createdAt,
      dateKey: run.dateKey,
      items,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Long-slip clamp
// ---------------------------------------------------------------------------------------------

type WrappedLine = { start: number; end: number };

/** Greedy word wrap with source offsets. Explicit newlines always start a line; blank lines count. */
function wrapLines(text: string, charsPerLine: number): WrappedLine[] {
  const width = Math.max(1, Math.floor(charsPerLine));
  const lines: WrappedLine[] = [];
  let offset = 0;
  for (const paragraph of text.split("\n")) {
    const paraStart = offset;
    const paraEnd = paraStart + paragraph.length;
    if (paragraph.length === 0) {
      lines.push({ start: paraStart, end: paraStart });
    } else {
      let lineStart = paraStart;
      while (paraEnd - lineStart > width) {
        let cut = lineStart + width;
        const space = paragraph.lastIndexOf(" ", cut - paraStart);
        if (space > lineStart - paraStart) cut = paraStart + space;
        lines.push({ start: lineStart, end: cut });
        lineStart = cut;
        while (lineStart < paraEnd && text[lineStart] === " ") lineStart += 1;
      }
      lines.push({ start: lineStart, end: paraEnd });
    }
    offset = paraEnd + 1; // the newline
  }
  return lines;
}

export type SlipClamp = {
  /** Estimated wrapped line count of the full text. */
  totalLines: number;
  maxLines: number;
  clamped: boolean;
  /** The text to draw while collapsed (the whole text when not clamped). */
  visibleText: string;
  hiddenLines: number;
};

/**
 * Decides whether a slip collapses behind "Show all": more than 14 lines on iPhone, more than 18 on Mac.
 * Exactly 14 (or 18) lines stay whole. `charsPerLine` defaults to `SLIP_CHARS_PER_LINE`.
 */
export function clampSlipText(
  text: string,
  platform: SlipPlatform,
  charsPerLine: number = SLIP_CHARS_PER_LINE[platform],
): SlipClamp {
  const maxLines = SLIP_CLAMP_LINES[platform];
  const lines = wrapLines(text, charsPerLine);
  if (lines.length <= maxLines) {
    return { totalLines: lines.length, maxLines, clamped: false, visibleText: text, hiddenLines: 0 };
  }
  const end = lines[maxLines - 1]!.end;
  return {
    totalLines: lines.length,
    maxLines,
    clamped: true,
    visibleText: text.slice(0, end).trimEnd(),
    hiddenLines: lines.length - maxLines,
  };
}

// ---------------------------------------------------------------------------------------------
// Quote inset and unsent states
// ---------------------------------------------------------------------------------------------

/** One line of the quoted words, as the inset draws it (the view clamps by width; this bounds the data). */
export const SLIP_QUOTE_MAX_CHARS = 140;

export type SlipQuoteInset = {
  messageId: string;
  author: ParticipantHandle;
  text: string;
};

/** Builds the inset for a reply: the quoted author and the first line of their words. */
export function buildSlipQuote(quoted: RoomMessage): SlipQuoteInset {
  const firstLine = quoted.text.trim().split("\n")[0] ?? "";
  const text =
    firstLine.length > SLIP_QUOTE_MAX_CHARS
      ? `${firstLine.slice(0, SLIP_QUOTE_MAX_CHARS - 1).trimEnd()}…`
      : firstLine;
  return { messageId: quoted.id, author: quoted.author, text };
}

export type SlipDeliveryState = "sent" | "sending" | "queued" | "failed";

export type SlipDeliveryView = {
  state: SlipDeliveryState;
  /** Solid fill opacity; the unsent states are hollow and dashed instead. */
  fillOpacity: number;
  dashedOutline: boolean;
  outlineOpacity: number;
  /** Sentence under the slip, right-aligned; null when there is none. */
  sentence: string | null;
  actions: readonly ("retry" | "discard")[];
};

/** Look of your slip while it is not yet said. No colour, no icon. */
export function slipDeliveryView(state: SlipDeliveryState): SlipDeliveryView {
  switch (state) {
    case "sending":
      return { state, fillOpacity: 0.6, dashedOutline: false, outlineOpacity: 0, sentence: null, actions: [] };
    case "queued":
      return {
        state,
        fillOpacity: 0,
        dashedOutline: true,
        outlineOpacity: 0.6,
        sentence: COPY.slips.delivery.queued,
        actions: [],
      };
    case "failed":
      return {
        state,
        fillOpacity: 0,
        dashedOutline: true,
        outlineOpacity: 0.6,
        sentence: COPY.slips.delivery.failed,
        actions: ["retry", "discard"],
      };
    default:
      return { state: "sent", fillOpacity: 1, dashedOutline: false, outlineOpacity: 0, sentence: null, actions: [] };
  }
}

/** Maps an outbox state (and online flag) to the slip's delivery state. */
export function slipDeliveryState(
  status: "pending" | "sent" | "failed" | undefined,
  online: boolean,
): SlipDeliveryState {
  if (status === "failed") return "failed";
  if (status === "pending") return online ? "sending" : "queued";
  return "sent";
}

/** "Instinct, 9:14" style label for a group, used for VoiceOver and the name line text. */
export function slipGroupLabel(name: string, time: string): string {
  return `${name}, ${time}`;
}

/** Slip paper and edge for one participant, day and night, as hex (`participants.paper`). */
export type SlipPaper = { day: string; dayEdge: string; night: string; nightEdge: string };

/**
 * The tokens-v5 paper for an agent: what the schema v2 migration seeds into `participants.paper`.
 * Host and owner get none (Host's edge is translucent and the owner has no edge), so clients use tokens.
 */
export function defaultSlipPaper(handle: AgentHandle): SlipPaper {
  const { day, night } = DESIGN_TOKENS.color;
  return {
    day: day.slip[handle],
    dayEdge: day.slipEdge[handle],
    night: night.slip[handle],
    nightEdge: night.slipEdge[handle],
  };
}
