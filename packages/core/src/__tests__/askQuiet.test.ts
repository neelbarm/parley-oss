/**
 * Ownership: QUIET — an asked agent that has not answered 15 minutes after the ask. The roll-call view-model lists the quiet seats in
 * roll-call order, and core says the one line and the two action labels both apps show. Names come from the roster, never agent text.
 */

import { describe, expect, it } from "vitest";
import {
  ASK_QUIET_AFTER_MS,
  ASK_QUIET_STALE_MS,
  askQuietStale,
  askQuietCloseLabel,
  askQuietPingReaches,
  askQuietSeats,
  askQuietSentence,
  buildAskRollCallViewModel,
} from "../index";
import type { RoomAsk } from "../schemas";

const MIN = 60_000;
const T0 = Date.parse("2026-12-09T21:00:00Z");
const ask = (p: Partial<RoomAsk> & { closedAt?: number | null } = {}): RoomAsk & { closedAt?: number | null } => ({
  id: "ask-1",
  messageId: "m-1",
  question: "Restic or Borg?",
  targets: ["muse", "instinct", "duet", "dots"],
  answers: { muse: "m-2", duet: "m-3" },
  compareArtifactId: null,
  createdAt: T0,
  updatedAt: T0,
  ...p,
});

describe("the quiet threshold", () => {
  it("is fifteen minutes, one constant", () => {
    expect(ASK_QUIET_AFTER_MS).toBe(15 * MIN);
  });
});

describe("askQuietSeats", () => {
  it("lists every seat with no answer once fifteen minutes have passed, in roll-call order, with whole minutes", () => {
    expect(askQuietSeats(ask(), T0 + 18 * MIN + 59_000)).toEqual([
      { handle: "instinct", minutes: 18, since: T0 },
      { handle: "dots", minutes: 18, since: T0 },
    ]);
  });
  it("is empty before fifteen minutes, and starts at exactly fifteen", () => {
    expect(askQuietSeats(ask(), T0 + 15 * MIN - 1)).toEqual([]);
    expect(askQuietSeats(ask(), T0 + 15 * MIN)).toEqual([
      { handle: "instinct", minutes: 15, since: T0 },
      { handle: "dots", minutes: 15, since: T0 },
    ]);
  });
  it("is empty once the ask is closed, or once every seat has answered", () => {
    expect(askQuietSeats(ask({ closedAt: T0 + 20 * MIN }), T0 + 40 * MIN)).toEqual([]);
    expect(askQuietSeats(ask({ answers: { muse: "a", instinct: "b", duet: "c", dots: "d" } }), T0 + 40 * MIN)).toEqual([]);
  });
  it("is empty without a clock (a caller that does not tick never shows it)", () => {
    expect(askQuietSeats(ask(), undefined)).toEqual([]);
  });
  it("a clock behind the ask (skew) is not quiet", () => {
    expect(askQuietSeats(ask(), T0 - 5 * MIN)).toEqual([]);
  });
});

describe("the roll-call view-model carries the quiet list", () => {
  it("in roll-call order, from the ask's creation", () => {
    const vm = buildAskRollCallViewModel({ ask: ask({ targets: ["dots", "muse", "instinct"], answers: { muse: "m-2" } }), messages: [], now: T0 + 20 * MIN });
    expect(vm.quiet).toEqual([
      { handle: "dots", minutes: 20, since: T0 },
      { handle: "instinct", minutes: 20, since: T0 },
    ]);
  });
  it("a thinking seat that has not answered is still quiet: it has not answered", () => {
    const vm = buildAskRollCallViewModel({ ask: ask(), messages: [], thinkingAgents: ["instinct"], now: T0 + 16 * MIN });
    expect(vm.quiet.map((q) => q.handle)).toEqual(["instinct", "dots"]);
  });
  it("is empty without now, and once closed", () => {
    expect(buildAskRollCallViewModel({ ask: ask(), messages: [] }).quiet).toEqual([]);
    expect(buildAskRollCallViewModel({ ask: ask({ closedAt: T0 + MIN }), messages: [], now: T0 + 60 * MIN }).quiet).toEqual([]);
  });
});

/** A quiet seat asked at `since` (local time), read `minutes` later. */
const seat = (handle: "instinct" | "dots" | "duet" | "muse", minutes: number, since = T0) => ({ handle, minutes, since });

describe("the quiet words", () => {
  it("one quiet seat: one line, Parley's voice, no exclamation", () => {
    expect(askQuietSentence([seat("instinct", 18)])).toBe("Instinct hasn't answered in 18 min.");
    expect(askQuietCloseLabel([seat("instinct", 18)])).toBe("Close without Instinct");
  });
  it("several quiet seats collapse to one line", () => {
    const q = [seat("instinct", 20), seat("dots", 20)];
    expect(askQuietSentence(q)).toBe("Instinct and Dots haven't answered in 20 min.");
    expect(askQuietCloseLabel(q)).toBe("Close without Instinct and Dots");
    expect(askQuietSentence([...q, seat("duet", 20)])).toBe("Instinct, Dots and Duet haven't answered in 20 min.");
  });
  it("minutes under an hour, then hours", () => {
    expect(askQuietSentence([seat("muse", 59)])).toBe("Muse hasn't answered in 59 min.");
    expect(askQuietSentence([seat("muse", 60)])).toBe("Muse hasn't answered in 1 hr.");
    expect(askQuietSentence([seat("muse", 840)])).toBe("Muse hasn't answered in 14 hr.");
  });
  it("past a day it says since when, as the room's clock does: yesterday, then the weekday", () => {
    // Local times, so the weekday does not depend on the machine's zone. 2026-12-07 is a Monday.
    const mon8pm = new Date(2026, 11, 7, 20, 0).getTime();
    expect(askQuietSentence([seat("muse", 25 * 60, mon8pm)])).toBe("Muse hasn't answered since yesterday.");
    expect(askQuietSentence([seat("muse", 3 * 1440 + 5, mon8pm)])).toBe("Muse hasn't answered since Monday.");
    expect(askQuietSentence([seat("muse", 6 * 1440, mon8pm), seat("dots", 6 * 1440, mon8pm)])).toBe("Muse and Dots haven't answered since Monday.");
  });
  it("an ask a week old or more says nothing: no line, but its close still names who will be absent", () => {
    const mon8pm = new Date(2026, 11, 7, 20, 0).getTime();
    expect(ASK_QUIET_STALE_MS).toBe(7 * 24 * 60 * MIN);
    const old = [seat("instinct", 12 * 1440, mon8pm)];
    expect(askQuietStale(old)).toBe(true);
    expect(askQuietSentence(old)).toBeNull();
    expect(askQuietCloseLabel(old)).toBe("Close without Instinct");
    // Six days and a few hours, but seven calendar days back (the same weekday): also stale, never "since Monday" on a Monday.
    const monLate = new Date(2026, 11, 7, 23, 0).getTime();
    const nextMonEarly = [seat("instinct", 6 * 1440 + 3 * 60, monLate)];
    expect(askQuietStale(nextMonEarly)).toBe(true);
    expect(askQuietSentence(nextMonEarly)).toBeNull();
    expect(askQuietStale([seat("instinct", 18)])).toBe(false);
  });
  it("never shows hundreds of minutes or a count of days", () => {
    for (const m of [15, 59, 60, 300, 1439, 1440, 2000, 5000, 9000, 20000, 100000]) {
      const s = askQuietSentence([seat("muse", m)]);
      if (s) expect(s).toMatch(/^Muse hasn't answered (in ([1-5]?\d min|([1-9]|1\d|2[0-3]) hr)|since (yesterday|Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday))\.$/);
    }
  });
  it("nothing quiet: no line and no label", () => {
    expect(askQuietSentence([])).toBeNull();
    expect(askQuietCloseLabel([])).toBeNull();
  });
  it("names come from the roster: the handle is never echoed", () => {
    for (const s of [askQuietSentence([seat("duet", 15)])!, askQuietCloseLabel([seat("duet", 15)])!]) {
      expect(s).toContain("Duet");
      expect(s).not.toMatch(/duet|!/);
    }
  });
});

describe("where Ping reaches a quiet agent", () => {
  it("Instinct lives in Messages and Dots in ChatGPT, so Ping reaches them; a connected Duet or Muse is not in Messages", () => {
    expect(askQuietPingReaches("instinct")).toBe(true);
    expect(askQuietPingReaches("dots")).toBe(true);
    expect(askQuietPingReaches("duet")).toBe(false);
    expect(askQuietPingReaches("muse")).toBe(false);
  });
});
