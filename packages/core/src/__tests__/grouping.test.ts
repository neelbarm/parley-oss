/**
 * Ownership: Unit tests for message burst grouping and day dividers (`packages/core/src/__tests__/grouping.test.ts`).
 */

import { describe, expect, it } from "vitest";
import { buildTimelineItems, formatDayDividerLabel } from "../grouping";
import type { RoomMessage } from "../schemas";

function makeMsg(overrides: Partial<RoomMessage> & { seq: number }): RoomMessage {
  const base: RoomMessage = {
    id: `m-${overrides.seq}`,
    seq: overrides.seq,
    author: "duet",
    authorType: "agent",
    text: `Message ${overrides.seq}`,
    mentions: [],
    via: "mcp",
    hop: 1,
    createdAt: Date.UTC(2026, 11, 7, 15, 0, 0) + overrides.seq * 1000,
  };
  return { ...base, ...overrides };
}

describe("message grouping and day dividers", () => {
  const nowTs = Date.UTC(2026, 11, 7, 18, 0, 0);

  it("formats Today, Yesterday, same-year, and prior-year labels deterministically in UTC", () => {
    expect(formatDayDividerLabel(Date.UTC(2026, 11, 7, 9, 0), nowTs, "UTC")).toBe(
      "Today",
    );
    expect(formatDayDividerLabel(Date.UTC(2026, 11, 6, 23, 59), nowTs, "UTC")).toBe(
      "Yesterday",
    );
    expect(formatDayDividerLabel(Date.UTC(2026, 11, 5, 12, 0), nowTs, "UTC")).toBe(
      "Dec 5",
    );
    expect(formatDayDividerLabel(Date.UTC(2025, 11, 5, 12, 0), nowTs, "UTC")).toBe(
      "Dec 5, 2025",
    );
  });

  it("clusters same-author messages within 3 minutes and breaks on time, author, replyTo, or artifact", () => {
    const t0 = Date.UTC(2026, 11, 7, 10, 0, 0);
    const msgs: RoomMessage[] = [
      makeMsg({ seq: 1, author: "owner", authorType: "human", via: "app", createdAt: t0 }),
      makeMsg({ seq: 2, author: "owner", authorType: "human", via: "app", createdAt: t0 + 60_000 }),
      makeMsg({ seq: 3, author: "owner", authorType: "human", via: "app", createdAt: t0 + 180_000 }),
      // > 3 min gap breaks cluster
      makeMsg({ seq: 4, author: "owner", authorType: "human", via: "app", createdAt: t0 + 361_000 }),
      // replyTo breaks cluster
      makeMsg({ seq: 5, author: "owner", authorType: "human", via: "app", replyTo: "m-1", createdAt: t0 + 365_000 }),
      // Artifact breaks cluster
      makeMsg({ seq: 6, author: "duet", createdAt: t0 + 370_000 }),
      makeMsg({ seq: 7, author: "duet", artifactId: "art-1", artifactVersion: 1, createdAt: t0 + 375_000 }),
    ];

    const timeline = buildTimelineItems(msgs, { nowTs, timeZone: "UTC" });
    expect(timeline[0]).toMatchObject({ kind: "day_divider", label: "Today" });

    const msgItems = timeline.filter((i) => i.kind === "message");
    expect(msgItems.map((i) => i.group.bubblePosition)).toEqual([
      "first",
      "middle",
      "last",
      "single",
      "single",
      "single",
      "single",
    ]);
    expect(msgItems[1]!.group.showHeader).toBe(false);
    expect(msgItems[1]!.group.tightGap).toBe(true);
    expect(msgItems[3]!.group.showHeader).toBe(true);
  });

  it("inserts day dividers across midnight boundaries and prevents cross-day clustering", () => {
    const msgs: RoomMessage[] = [
      makeMsg({ seq: 1, author: "duet", createdAt: Date.UTC(2026, 11, 6, 23, 59, 0) }),
      makeMsg({ seq: 2, author: "duet", createdAt: Date.UTC(2026, 11, 7, 0, 0, 30) }),
    ];
    const timeline = buildTimelineItems(msgs, { nowTs, timeZone: "UTC" });
    expect(timeline.map((t) => t.kind)).toEqual([
      "day_divider",
      "message",
      "day_divider",
      "message",
    ]);
    expect(timeline[0]).toMatchObject({ label: "Yesterday" });
    expect(timeline[2]).toMatchObject({ label: "Today" });
    if (timeline[3]?.kind === "message") {
      expect(timeline[3].group.bubblePosition).toBe("single");
    }
  });
});
