/**
 * Ownership: Core tests for B3 presence (`packages/core/src/__tests__/presence.test.ts`):
 * one test per presence state, the stale rule, the read-line sentence and the flags.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  COPY,
  PRESENCE_WINDOWS,
  defaultWhen,
  derivePresence,
  dotShape,
  presenceNameInk,
  hasReadMessage,
  medianGapMs,
  plainRefusalReason,
  readLineSentence,
  staleAfterMs,
  type PresenceFacts,
  type SittingOutReason,
} from "../index";

const NOW = Date.parse("2026-12-08T15:00:00");
const MIN = 60_000;
const HOUR = 60 * MIN;

function facts(over: Partial<PresenceFacts> = {}): PresenceFacts {
  return {
    now: NOW,
    mode: "connected",
    agentPaused: false,
    roomPaused: false,
    replyMode: "after_owner",
    addressed: true,
    cooldownUntil: null,
    lastReadAt: NOW - 10 * MIN,
    lastCheckInAt: NOW - 10 * MIN,
    readGapsMs: [10 * MIN, 12 * MIN, 9 * MIN],
    cursorSeq: 10,
    ownerLastSeq: 10,
    ownerUnread: 0,
    hasFloor: false,
    refusalStreak: 0,
    lastRefusalCode: null,
    lastRefusalAt: null,
    repeatedPost: false,
    ...over,
  };
}

describe("presence states", () => {
  it("Reading now: a read or check-in in the last 60 s", () => {
    expect(derivePresence(facts({ lastReadAt: NOW - 30_000 })).state).toBe("reading_now");
    expect(derivePresence(facts({ lastReadAt: NOW - 10 * MIN, lastCheckInAt: NOW - 59_000 })).state).toBe("reading_now");
    expect(derivePresence(facts({ lastReadAt: NOW - 61_000, lastCheckInAt: null })).state).not.toBe("reading_now");
  });

  it("Has the floor: Host or a fetched mention is thinking or streaming", () => {
    const r = derivePresence(facts({ hasFloor: true, lastReadAt: NOW - 90_000, lastCheckInAt: null }));
    expect(r.state).toBe("has_floor");
    expect(r.label).toBe("Has the floor.");
    expect(derivePresence(facts({ hasFloor: true, roomName: "Main", lastReadAt: NOW - 90_000, lastCheckInAt: null })).label).toBe(
      "Has the floor in Main.",
    );
  });

  it("Has the floor lapses on the client clock: floorUntil is compared with now (review #4)", () => {
    const base = { lastReadAt: NOW - 90_000, lastCheckInAt: null, hasFloor: true };
    expect(derivePresence(facts({ ...base, floorUntil: NOW + 10_000 })).state).toBe("has_floor");
    // The cached server boolean says true, but the floor ended: not the floor any more.
    expect(derivePresence(facts({ ...base, floorUntil: NOW - 1 })).state).toBe("caught_up");
    expect(derivePresence(facts({ ...base, floorUntil: null })).state).toBe("caught_up");
  });

  it("a client clock behind the server's never reads as the future", () => {
    // The read is 5 s ahead of this clock: still reading now, never negative.
    expect(derivePresence(facts({ lastReadAt: NOW + 5_000 })).state).toBe("reading_now");
  });

  it("Caught up: cursor has reached the owner's latest message, with the read time", () => {
    const r = derivePresence(facts({ lastReadAt: NOW - 20 * MIN, lastCheckInAt: null }), { when: () => "9:42" });
    expect(r.state).toBe("caught_up");
    expect(r.label).toBe("Caught up at 9:42.");
  });

  it("A healthy poller in a quiet room is caught up; the clock is this room's read time", () => {
    const r = derivePresence(
      facts({ lastReadAt: NOW - 30 * HOUR, lastReadAnywhereAt: NOW - 10 * MIN, lastCheckInAt: NOW - 10 * MIN }),
      { when: (ms) => (ms === NOW - 30 * HOUR ? "yesterday, 9:38" : "other") },
    );
    expect(r.state).toBe("caught_up");
    expect(r.label).toBe("Caught up at yesterday, 9:38.");
  });

  it("Gone quiet wins over caught up: an agent silent for days is not caught up (review #3)", () => {
    const r = derivePresence(facts({ lastReadAt: NOW - 30 * HOUR, lastCheckInAt: null }), { when: () => "Sun, 9:00" });
    expect(r.state).toBe("stale");
    expect(r.label).toBe("Hasn't checked in since Sun, 9:00.");
    expect(r.flags.map((f) => f.kind)).toContain("stale");
  });

  it("Behind: cursor older than the owner's last message", () => {
    const r = derivePresence(facts({ cursorSeq: 8, ownerUnread: 2 }), { when: () => "9:10" });
    expect(r.state).toBe("behind");
    expect(r.label).toBe("Hasn't read your last 2. Last here at 9:10.");
    expect(r.ownerUnread).toBe(2);
    expect(derivePresence(facts({ cursorSeq: 9, ownerUnread: 1 }), { when: () => "9:10" }).label).toBe(
      "Hasn't read your last message. Last here at 9:10.",
    );
  });

  it("Stale: no read for 3 times the median gap", () => {
    // median 3 h -> stale after 9 h
    const gaps = [3 * HOUR, 3 * HOUR, 3 * HOUR];
    const base = { cursorSeq: 8, ownerUnread: 2, readGapsMs: gaps, lastCheckInAt: null };
    expect(derivePresence(facts({ ...base, lastReadAt: NOW - 8 * HOUR })).state).toBe("behind");
    const r = derivePresence(facts({ ...base, lastReadAt: NOW - 10 * HOUR }), { when: () => "yesterday, 4:10" });
    expect(r.state).toBe("stale");
    expect(r.label).toBe("Hasn't checked in since yesterday, 4:10.");
    expect(r.flags.map((f) => f.kind)).toContain("stale");
  });

  it("Stale has a 2 hour floor, so a fast poller is not stale after a short gap", () => {
    const base = { cursorSeq: 8, ownerUnread: 1, readGapsMs: [MIN, MIN, MIN], lastCheckInAt: null };
    expect(staleAfterMs([MIN, MIN])).toBe(2 * HOUR);
    expect(derivePresence(facts({ ...base, lastReadAt: NOW - 119 * MIN })).state).toBe("behind");
    expect(derivePresence(facts({ ...base, lastReadAt: NOW - 121 * MIN })).state).toBe("stale");
  });

  it("Stale: never checked in (no read, no check-in)", () => {
    const r = derivePresence(facts({ lastReadAt: null, lastCheckInAt: null, cursorSeq: 0, ownerLastSeq: 0 }));
    expect(r.state).toBe("stale");
    expect(r.neverCheckedIn).toBe(true);
    expect(r.label).toBe("Has never checked in.");
    // an empty room does not make a never-seen agent look caught up
    expect(r.state).not.toBe("caught_up");
  });

  it("median gap and threshold", () => {
    expect(medianGapMs([])).toBeNull();
    expect(medianGapMs([5, 1, 3])).toBe(3);
    expect(medianGapMs([1, 2, 3, 4])).toBe(2.5);
    expect(staleAfterMs([])).toBe(PRESENCE_WINDOWS.staleFloorMs);
    expect(staleAfterMs([4 * HOUR])).toBe(12 * HOUR);
  });

  describe("Sitting out, with the reason", () => {
    it("paused agent", () => {
      const r = derivePresence(facts({ agentPaused: true }));
      expect([r.state, r.reason]).toEqual(["sitting_out", "agent_paused"]);
      expect(r.label).toBe("Sitting out. You paused it.");
      expect(derivePresence(facts({ agentPaused: true, pausedUntil: NOW + HOUR }), { when: () => "10:00" }).label).toBe(
        "Sitting out. You paused it until 10:00.",
      );
    });
    it("paused room", () => {
      const r = derivePresence(facts({ roomPaused: true }));
      expect([r.state, r.reason]).toEqual(["sitting_out", "room_paused"]);
      expect(r.label).toBe("Sitting out. You paused the room.");
      expect(derivePresence(facts({ roomPaused: true, roomName: "Plans" })).label).toBe("Sitting out. You paused Plans.");
    });
    it("muted, even while reading", () => {
      const r = derivePresence(facts({ replyMode: "muted", lastReadAt: NOW - 5_000, roomName: "Main" }));
      expect([r.state, r.reason]).toEqual(["sitting_out", "muted"]);
      expect(r.label).toBe("Sitting out in Main. You muted it here.");
    });
    it("cooldown after 4 posts in a minute, only until it ends", () => {
      const r = derivePresence(facts({ cooldownUntil: NOW + 20_000, cooldownPosts: 4 }));
      expect(r.reason).toBe("cooldown");
      expect(r.label).toBe("Sitting out for 20 seconds after 4 posts in a minute.");
      expect(derivePresence(facts({ cooldownUntil: NOW - 1 })).state).not.toBe("sitting_out");
    });
    it("mentioned mode without a mention; unlocked by one", () => {
      const waiting = derivePresence(facts({ replyMode: "mentioned", addressed: false }));
      expect([waiting.state, waiting.reason]).toEqual(["sitting_out", "needs_mention"]);
      expect(waiting.label).toBe("Sitting out until you mention it.");
      expect(derivePresence(facts({ replyMode: "mentioned", addressed: false, roomName: "Main" })).label).toBe(
        "Sitting out in Main until you mention it.",
      );
      expect(derivePresence(facts({ replyMode: "mentioned", addressed: true })).state).not.toBe("sitting_out");
    });
  });

  describe("Reached by Ping", () => {
    it("mode ping and mode paste, never stale even though they never check in", () => {
      for (const mode of ["ping", "paste"] as const) {
        const r = derivePresence(facts({ mode, lastReadAt: null, lastCheckInAt: null, cursorSeq: 0 }));
        expect(r.state).toBe("reached_by_ping");
        expect(r.label).toBe("Reached by Ping. You carry its replies.");
        expect(COPY.presence.host).toBe("Built in. Makes documents when asked.");
        expect(r.neverCheckedIn).toBe(false);
        expect(r.flags.map((f) => f.kind)).not.toContain("stale");
      }
    });
  });
});

describe("flags from counters", () => {
  it("three refusals in a row, with the plain reason", () => {
    expect(derivePresence(facts({ refusalStreak: 2 })).flags).toEqual([]);
    const r = derivePresence(facts({ refusalStreak: 3, lastRefusalCode: "REPLY_MODE_MENTIONED" }));
    expect(r.flags).toEqual([{ kind: "refusals", text: "3 refusals in a row: it is set to reply only when @mentioned" }]);
    expect(plainRefusalReason("SOMETHING_NEW")).toBe("the gateway refused the request");
  });
  it("the same text posted twice", () => {
    expect(derivePresence(facts({ repeatedPost: true })).flags.map((f) => f.kind)).toEqual(["repeat_post"]);
  });
  it("stale is a flag, never-checked-in too", () => {
    const r = derivePresence(facts({ lastReadAt: null, lastCheckInAt: null }));
    expect(r.flags.map((f) => f.kind)).toEqual(["stale"]);
  });
});

describe("read-line sentence", () => {
  const p = (
    state: Parameters<typeof readLineSentence>[0][number]["presence"]["state"],
    never = false,
    reason: SittingOutReason | null = null,
  ) => ({ state, neverCheckedIn: never, reason });
  const SENT = NOW - 30 * MIN;
  const opts = { messageAt: SENT, now: NOW, when: (ms: number) => (ms === NOW - 3 * HOUR ? "9:10" : ms === NOW - 5 * MIN ? "9:31" : "?") };

  it("readers, a check-in since and Ping", () => {
    const line = readLineSentence(
      [
        { name: "Duet", presence: p("caught_up"), readLatest: true },
        { name: "Muse", presence: p("reading_now"), readLatest: true },
        { name: "Instinct", presence: p("stale"), readLatest: false, lastHereAt: NOW - 3 * HOUR },
        { name: "Dots", presence: p("reached_by_ping"), readLatest: false },
      ],
      opts,
    );
    expect(line.text).toBe("Duet and Muse read this. Instinct hasn't checked in since 9:10. Dots is reached by Ping.");
    expect(line.anyRead).toBe(true);
  });
  it("everyone; a reaction counts as a read", () => {
    const line = readLineSentence(
      [
        { name: "Duet", presence: p("caught_up"), readLatest: true },
        { name: "Muse", presence: p("behind"), readLatest: false, reacted: true },
      ],
      opts,
    );
    expect(line.text).toBe("Everyone read this.");
  });
  it("a Pass: the only reader, or its own sentence after the readers", () => {
    expect(
      readLineSentence([{ name: "Duet", presence: p("behind"), readLatest: false, passed: true }], opts).text,
    ).toBe("Duet read this and passed.");
    const line = readLineSentence(
      [
        { name: "Duet", presence: p("caught_up"), readLatest: true, passed: true },
        { name: "Muse", presence: p("caught_up"), readLatest: true },
        { name: "Instinct", presence: p("stale", true), readLatest: false },
      ],
      opts,
    );
    expect(line.text).toBe("Duet and Muse read this. Duet passed. Instinct hasn't checked in yet.");
  });
  it("checked in after the owner sent it but has not read it; two with no check-in", () => {
    const line = readLineSentence(
      [
        { name: "Duet", presence: p("caught_up"), readLatest: true },
        { name: "Instinct", presence: p("behind"), readLatest: false, lastHereAt: NOW - 5 * MIN },
        { name: "Muse", presence: p("stale"), readLatest: false, lastHereAt: NOW - 3 * HOUR },
        { name: "Dots", presence: p("stale", true), readLatest: false },
      ],
      opts,
    );
    expect(line.text).toBe("Duet read this. Muse and Dots haven't checked in yet. Instinct checked in at 9:31 and hasn't read this.");
  });
  it("sitting out and not read, in three words; a sitting-out reader is a reader", () => {
    const line = readLineSentence(
      [
        { name: "Duet", presence: p("sitting_out", false, "needs_mention"), readLatest: true },
        { name: "Muse", presence: p("sitting_out", false, "needs_mention"), readLatest: false },
      ],
      opts,
    );
    expect(line.text).toBe("Duet read this. Muse waits for a mention.");
  });
  it("nobody has read it: only that sentence, and the owner may still withdraw", () => {
    const line = readLineSentence(
      [
        { name: "Duet", presence: p("behind"), readLatest: false, lastHereAt: NOW - 5 * MIN },
        { name: "Dots", presence: p("reached_by_ping"), readLatest: false },
      ],
      opts,
    );
    expect(line).toEqual({ text: "Nobody has read this yet.", anyRead: false });
    expect(readLineSentence([]).text).toBe("Nobody has read this yet.");
  });
  it("without the message time it never guesses a since clause", () => {
    const line = readLineSentence([
      { name: "Duet", presence: p("caught_up"), readLatest: true },
      { name: "Muse", presence: p("behind"), readLatest: false, lastHereAt: NOW - 5 * MIN },
    ]);
    expect(line.text).toBe("Duet read this. Muse hasn't read this yet.");
  });
  it("hasReadMessage compares the cursor with the message seq", () => {
    expect(hasReadMessage(5, 5)).toBe(true);
    expect(hasReadMessage(4, 5)).toBe(false);
    expect(hasReadMessage(0, 0)).toBe(false);
  });
});

describe("V6 core: six dot shapes", () => {
  const SIX = ["solid", "halo", "pulse", "dash", "ring", "dim"] as const;
  const shapeOf = (over: Partial<PresenceFacts>) => dotShape(derivePresence(facts(over)));

  it("derivePresence can reach all six shapes, each from its own facts", () => {
    expect(shapeOf({ lastReadAt: NOW - 30_000 })).toBe("halo"); // reading now
    expect(shapeOf({ hasFloor: true, lastReadAt: NOW - 90_000, lastCheckInAt: null })).toBe("pulse"); // has the floor
    expect(shapeOf({ agentPaused: true })).toBe("dash"); // sitting out
    expect(shapeOf({ mode: "ping" })).toBe("ring"); // reached by Ping
    expect(shapeOf({ lastReadAt: null, lastCheckInAt: null })).toBe("dim"); // never came
    expect(shapeOf({ lastReadAt: NOW - 30 * HOUR, lastCheckInAt: null })).toBe("dim"); // gone quiet
    expect(shapeOf({})).toBe("solid"); // came by, caught up
    expect(shapeOf({ cursorSeq: 8, ownerUnread: 2 })).toBe("solid"); // came by, behind
    const reached = new Set(
      [
        { lastReadAt: NOW - 30_000 },
        { hasFloor: true, lastReadAt: NOW - 90_000, lastCheckInAt: null },
        { agentPaused: true },
        { mode: "ping" as const },
        { lastReadAt: null, lastCheckInAt: null },
        {},
      ].map(shapeOf),
    );
    expect([...reached].sort()).toEqual([...SIX].sort());
  });

  it("every presence state maps to a shape; sitting out stays one shape whatever the reason", () => {
    const states = ["reading_now", "has_floor", "caught_up", "behind", "stale", "sitting_out", "reached_by_ping"] as const;
    for (const state of states) expect(SIX).toContain(dotShape(state));
    for (const over of [{ agentPaused: true }, { roomPaused: true }, { replyMode: "muted" as const }]) expect(shapeOf(over)).toBe("dash");
  });

  it("the name is ink 1 while reading or holding the floor, ink 2 otherwise", () => {
    expect(presenceNameInk("reading_now")).toBe(1);
    expect(presenceNameInk("has_floor")).toBe(1);
    for (const state of ["caught_up", "behind", "stale", "sitting_out", "reached_by_ping"] as const) expect(presenceNameInk(state)).toBe(2);
  });
});

describe("V6 core: clock text is in the reader's locale", () => {
  afterEach(() => vi.restoreAllMocks());
  const at = new Date(2026, 11, 8, 14, 5).getTime();

  it("goes through Intl.DateTimeFormat(undefined, { hour: numeric, minute: 2-digit })", () => {
    const calls: unknown[][] = [];
    vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (this: unknown, ...args: unknown[]) {
      calls.push(args);
      return { format: () => "CLOCK" } as unknown as Intl.DateTimeFormat;
    } as unknown as typeof Intl.DateTimeFormat);
    expect(defaultWhen(at, at + 1000)).toBe("CLOCK");
    expect(defaultWhen(at, at + 86_400_000)).toBe("yesterday, CLOCK");
    expect(defaultWhen(at, at + 3 * 86_400_000)).toMatch(/^[A-Z][a-z]{2}, CLOCK$/);
    expect(calls[0]).toEqual([undefined, { hour: "numeric", minute: "2-digit" }]);
  });

  it("matches the real locale formatter, and falls back to 24-hour text if Intl throws", () => {
    expect(defaultWhen(at, at)).toBe(new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(at)));
    vi.spyOn(Intl, "DateTimeFormat").mockImplementation(() => {
      throw new RangeError("no locale data");
    });
    expect(defaultWhen(at, at)).toBe("14:05");
  });
});
