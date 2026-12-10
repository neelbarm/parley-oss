/**
 * Ownership: Unit tests for unread calculation, monotonic cursor updates, and agent read-line labels.
 */

import { describe, expect, it } from "vitest";
import {
  advanceReadCursor,
  computeUnreadCount,
  formatAgentReadLine,
  getFirstUnreadSeq,
} from "../unread";

describe("unread and cursor logic", () => {
  it("advances cursors monotonically and never moves backwards", () => {
    expect(advanceReadCursor(10, 15)).toBe(15);
    expect(advanceReadCursor(15, 12)).toBe(15);
    expect(advanceReadCursor(0, -5)).toBe(0);
  });

  it("computes unread count and first unread seq excluding owner messages", () => {
    const msgs = [
      { seq: 1, author: "owner" as const },
      { seq: 2, author: "duet" as const },
      { seq: 3, author: "owner" as const },
      { seq: 4, author: "muse" as const },
      { seq: 5, author: "instinct" as const },
    ];
    expect(computeUnreadCount(msgs, 1)).toBe(3);
    expect(getFirstUnreadSeq(msgs, 1)).toBe(2);
    expect(computeUnreadCount(msgs, 2)).toBe(2);
    expect(getFirstUnreadSeq(msgs, 2)).toBe(4);
    expect(computeUnreadCount(msgs, 5)).toBe(0);
    expect(getFirstUnreadSeq(msgs, 5)).toBeNull();
  });

  it("formats agent read-line labels accurately", () => {
    expect(
      formatAgentReadLine([{ participant: "owner", lastSeq: 100, updatedAt: 1 }]),
    ).toBeNull();

    expect(
      formatAgentReadLine([
        { participant: "owner", lastSeq: 220, updatedAt: 1 },
        { participant: "duet", lastSeq: 218, updatedAt: 1 },
        { participant: "muse", lastSeq: 218, updatedAt: 1 },
        { participant: "instinct", lastSeq: 210, updatedAt: 1 },
      ]),
    ).toEqual({
      seq: 218,
      participants: ["duet", "muse"],
      label: "Duet & Muse caught up to #218",
    });
  });
});
