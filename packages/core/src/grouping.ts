/**
 * Ownership: Message grouping (3-minute bursts) and day-divider formatting (`packages/core/src/grouping.ts`).
 */

import { MESSAGE_GROUP_WINDOW_MS, type ParticipantHandle } from "./constants";
import type { RoomMessage } from "./schemas";

export type BubblePosition = "single" | "first" | "middle" | "last";

export type MessageGroupMeta = {
  isGroupStart: boolean;
  isGroupEnd: boolean;
  showHeader: boolean;
  tightGap: boolean;
  bubblePosition: BubblePosition;
};

export type TimelineItem =
  | {
      kind: "day_divider";
      key: string;
      dateKey: string;
      label: string;
    }
  | {
      kind: "message";
      key: string;
      message: RoomMessage;
      group: MessageGroupMeta;
    };

const MONTH_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

type DateParts = { year: number; month: number; day: number };

function getDateParts(ts: number, timeZone?: string): DateParts {
  if (!timeZone) {
    const d = new Date(ts);
    return {
      year: d.getFullYear(),
      month: d.getMonth() + 1,
      day: d.getDate(),
    };
  }
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = formatter.formatToParts(new Date(ts));
  const year = Number(parts.find((p) => p.type === "year")?.value ?? "1970");
  const month = Number(parts.find((p) => p.type === "month")?.value ?? "1");
  const day = Number(parts.find((p) => p.type === "day")?.value ?? "1");
  return { year, month, day };
}

/** Returns a stable `YYYY-MM-DD` key for `ts` in the given or local timezone. */
export function toDateKey(ts: number, timeZone?: string): string {
  const { year, month, day } = getDateParts(ts, timeZone);
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Formats day divider labels (`Today`, `Yesterday`, `Dec 6`, or `Dec 6, 2025`). */
export function formatDayDividerLabel(
  ts: number,
  nowTs: number,
  timeZone?: string,
): string {
  const target = getDateParts(ts, timeZone);
  const now = getDateParts(nowTs, timeZone);

  const targetUtc = Date.UTC(target.year, target.month - 1, target.day);
  const nowUtc = Date.UTC(now.year, now.month - 1, now.day);
  const diffDays = Math.round((nowUtc - targetUtc) / 86_400_000);

  if (diffDays === 0) {
    return "Today";
  }
  if (diffDays === 1) {
    return "Yesterday";
  }
  const monthName = MONTH_SHORT[target.month - 1] ?? "Jan";
  if (target.year === now.year) {
    return `${monthName} ${target.day}`;
  }
  return `${monthName} ${target.day}, ${target.year}`;
}

function canCluster(
  prev: RoomMessage,
  curr: RoomMessage,
  prevDateKey: string,
  currDateKey: string,
): boolean {
  if (prevDateKey !== currDateKey) return false;
  if (prev.author !== curr.author) return false;
  if (prev.artifactId || curr.artifactId) return false;
  if (prev.askId || curr.askId) return false;
  if (curr.replyTo) return false;
  const delta = curr.createdAt - prev.createdAt;
  return delta >= 0 && delta <= MESSAGE_GROUP_WINDOW_MS;
}

/** Computes message groupings and day dividers in ascending `seq` order. */
export function buildTimelineItems(
  messages: readonly RoomMessage[],
  options?: { nowTs?: number; timeZone?: string },
): TimelineItem[] {
  const nowTs = options?.nowTs ?? Date.now();
  const timeZone = options?.timeZone;
  const sorted = [...messages].sort((a, b) => a.seq - b.seq);

  const items: TimelineItem[] = [];
  let lastDateKey: string | null = null;

  for (let i = 0; i < sorted.length; i += 1) {
    const msg = sorted[i]!;
    const dateKey = toDateKey(msg.createdAt, timeZone);
    if (dateKey !== lastDateKey) {
      items.push({
        kind: "day_divider",
        key: `day:${dateKey}`,
        dateKey,
        label: formatDayDividerLabel(msg.createdAt, nowTs, timeZone),
      });
      lastDateKey = dateKey;
    }

    const prev = i > 0 ? sorted[i - 1] : undefined;
    const next = i + 1 < sorted.length ? sorted[i + 1] : undefined;

    const prevDateKey = prev ? toDateKey(prev.createdAt, timeZone) : "";
    const nextDateKey = next ? toDateKey(next.createdAt, timeZone) : "";

    const groupedWithPrev = prev
      ? canCluster(prev, msg, prevDateKey, dateKey)
      : false;
    const groupedWithNext = next
      ? canCluster(msg, next, dateKey, nextDateKey)
      : false;

    const isGroupStart = !groupedWithPrev;
    const isGroupEnd = !groupedWithNext;

    let bubblePosition: BubblePosition;
    if (isGroupStart && isGroupEnd) {
      bubblePosition = "single";
    } else if (isGroupStart) {
      bubblePosition = "first";
    } else if (isGroupEnd) {
      bubblePosition = "last";
    } else {
      bubblePosition = "middle";
    }

    items.push({
      kind: "message",
      key: msg.id,
      message: msg,
      group: {
        isGroupStart,
        isGroupEnd,
        showHeader: isGroupStart,
        tightGap: groupedWithPrev,
        bubblePosition,
      },
    });
  }

  return items;
}

/** Returns true if an author handle represents the human owner. */
export function isOwnerAuthor(author: ParticipantHandle): boolean {
  return author === "owner";
}
