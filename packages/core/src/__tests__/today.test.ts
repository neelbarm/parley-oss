/**
 * Ownership: Core tests for B5 (`packages/core/src/__tests__/today.test.ts`): New York day keys
 * across both 2026 daylight-saving changes, item checks, roll-over and buckets, the 15-minute alert
 * plan, the strict rundown grammar (with lines that must not parse), and plain item text.
 */

import { describe, expect, it } from "vitest";
import {
  DUE_LIMITS,
  bucketDueItem,
  buildDueRowViewModel,
  compareDueToday,
  countsAsOpen,
  daysBetweenDayKeys,
  isInQuietHours,
  isValidDayKey,
  normalizeDueText,
  normalizeFileItem,
  nyDayKeyOf,
  nyWallToMs,
  parseDueAt,
  parseRundown,
  planAlert,
  shiftDayKey,
  weekdayOfDayKey,
} from "../index";

// 2026 New York: spring forward Sun 8 March at 02:00 EST (07:00Z); fall back Sun 1 November at 02:00 EDT (06:00Z).
const SPRING_MIDNIGHT_UTC = Date.UTC(2026, 2, 8, 5, 0);
const FALL_MIDNIGHT_UTC = Date.UTC(2026, 10, 1, 4, 0);

describe("New York day keys across daylight saving", () => {
  it("spring forward: the 23-hour day starts at 05:00Z and ends 03:59Z next day", () => {
    expect(nyDayKeyOf(SPRING_MIDNIGHT_UTC - 60_000)).toBe("2026-03-07"); // 23:59 EST
    expect(nyDayKeyOf(SPRING_MIDNIGHT_UTC)).toBe("2026-03-08"); // 00:00 EST
    expect(nyDayKeyOf(SPRING_MIDNIGHT_UTC + 60_000)).toBe("2026-03-08"); // 00:01
    expect(nyDayKeyOf(Date.UTC(2026, 2, 9, 3, 59))).toBe("2026-03-08"); // 23:59 EDT
    expect(nyDayKeyOf(Date.UTC(2026, 2, 9, 4, 0))).toBe("2026-03-09"); // 00:00 EDT
  });

  it("fall back: the 25-hour day starts at 04:00Z and ends 04:59Z next day", () => {
    expect(nyDayKeyOf(FALL_MIDNIGHT_UTC - 60_000)).toBe("2026-10-31"); // 23:59 EDT
    expect(nyDayKeyOf(FALL_MIDNIGHT_UTC)).toBe("2026-11-01");
    expect(nyDayKeyOf(FALL_MIDNIGHT_UTC + 60_000)).toBe("2026-11-01");
    expect(nyDayKeyOf(Date.UTC(2026, 10, 2, 4, 59))).toBe("2026-11-01"); // 23:59 EST
    expect(nyDayKeyOf(Date.UTC(2026, 10, 2, 5, 0))).toBe("2026-11-02");
  });

  it("day arithmetic is on the calendar, so no day is skipped or repeated", () => {
    expect(shiftDayKey("2026-03-07", 1)).toBe("2026-03-08");
    expect(shiftDayKey("2026-03-08", 1)).toBe("2026-03-09");
    expect(shiftDayKey("2026-10-31", 1)).toBe("2026-11-01");
    expect(shiftDayKey("2026-11-01", 1)).toBe("2026-11-02");
    expect(shiftDayKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDayKey("2026-03-01", 14)).toBe("2026-03-15");
    expect(shiftDayKey("2026-03-15", -14)).toBe("2026-03-01");
    expect(daysBetweenDayKeys("2026-03-07", "2026-03-09")).toBe(2);
    expect(daysBetweenDayKeys("2026-10-30", "2026-11-02")).toBe(3);
    expect(weekdayOfDayKey("2026-12-09")).toBe(3); // Wednesday
  });

  it("wall times in the skipped hour do not exist; in the repeated hour the first one is used", () => {
    expect(nyWallToMs("2026-03-08", 2, 30)).toBeNull();
    expect(nyWallToMs("2026-03-08", 1, 59)).toBe(Date.UTC(2026, 2, 8, 6, 59));
    expect(nyWallToMs("2026-03-08", 3, 0)).toBe(Date.UTC(2026, 2, 8, 7, 0));
    expect(nyWallToMs("2026-11-01", 1, 30)).toBe(Date.UTC(2026, 10, 1, 5, 30)); // EDT, the first 01:30
    expect(nyWallToMs("2026-11-01", 2, 0)).toBe(Date.UTC(2026, 10, 1, 7, 0)); // EST
    expect(nyWallToMs("2026-12-09", 17, 0)).toBe(Date.UTC(2026, 11, 9, 22, 0));
    expect(nyWallToMs("2026-07-09", 17, 0)).toBe(Date.UTC(2026, 6, 9, 21, 0));
    expect(nyWallToMs("2026-12-09", 24, 0)).toBeNull();
  });

  it("validates day keys as real calendar dates", () => {
    expect(isValidDayKey("2026-12-09")).toBe(true);
    expect(isValidDayKey("2026-02-29")).toBe(false);
    expect(isValidDayKey("2028-02-29")).toBe(true);
    expect(isValidDayKey("2026-13-01")).toBe(false);
    expect(isValidDayKey("12/09/2026")).toBe(false);
    expect(isValidDayKey("2026-1-9")).toBe(false);
  });
});

describe("roll-over at the New York day boundary", () => {
  const todo = { kind: "todo" as const, status: "open" as const, dayKey: "2026-11-01" };
  const deadline = { kind: "deadline" as const, status: "open" as const, dayKey: "2026-11-01" };
  const event = { kind: "event" as const, status: "open" as const, dayKey: "2026-11-01" };

  it("an open to-do rolls into the next day; a deadline and an event do not", () => {
    // Just before midnight on the fall-back day (23:59 EST) the day is still 1 November.
    const before = nyDayKeyOf(Date.UTC(2026, 10, 2, 4, 59));
    expect(bucketDueItem(todo, before)).toBe("today");
    expect(bucketDueItem(deadline, before)).toBe("today");
    // One minute later it is 2 November.
    const after = nyDayKeyOf(Date.UTC(2026, 10, 2, 5, 0));
    expect(after).toBe("2026-11-02");
    expect(bucketDueItem(todo, after)).toBe("today");
    expect(bucketDueItem(deadline, after)).toBe("gone");
    expect(bucketDueItem(event, after)).toBe("gone");
  });

  it("rolls across the spring change too, and a to-do keeps rolling for days", () => {
    const sat = { kind: "todo" as const, status: "open" as const, dayKey: "2026-03-07" };
    expect(bucketDueItem(sat, nyDayKeyOf(Date.UTC(2026, 2, 8, 4, 59)))).toBe("today"); // 23:59 EST on the 7th
    expect(bucketDueItem(sat, nyDayKeyOf(Date.UTC(2026, 2, 8, 5, 0)))).toBe("today"); // rolled to the 8th
    expect(bucketDueItem(sat, "2026-03-20")).toBe("today");
  });

  it("future days go to This week for seven days after today, then later", () => {
    const today = "2026-12-09";
    expect(bucketDueItem({ ...todo, dayKey: "2026-12-10" }, today)).toBe("week");
    expect(bucketDueItem({ ...deadline, dayKey: "2026-12-16" }, today)).toBe("week");
    expect(bucketDueItem({ ...deadline, dayKey: "2026-12-17" }, today)).toBe("later");
    expect(bucketDueItem({ ...todo, dayKey: "2026-12-09" }, today)).toBe("today");
  });

  it("a week that spans the spring change still covers seven calendar days", () => {
    const today = "2026-03-05";
    expect(bucketDueItem({ ...deadline, dayKey: "2026-03-12" }, today)).toBe("week");
    expect(bucketDueItem({ ...deadline, dayKey: "2026-03-13" }, today)).toBe("later");
  });

  it("done rows show only on the day they were ticked; suggested and dismissed are hidden", () => {
    const tickedAt = Date.UTC(2026, 11, 9, 15, 0);
    expect(bucketDueItem({ ...todo, status: "done", dayKey: "2026-12-08", doneAt: tickedAt }, "2026-12-09")).toBe("today");
    expect(bucketDueItem({ ...todo, status: "done", dayKey: "2026-12-08", doneAt: tickedAt }, "2026-12-10")).toBe("gone");
    // A This-week row ticked today stays in This week (dimmed) for the rest of the day (review #15).
    expect(bucketDueItem({ ...deadline, status: "done", dayKey: "2026-12-11", doneAt: tickedAt }, "2026-12-09")).toBe("week");
    expect(bucketDueItem({ ...deadline, status: "done", dayKey: "2026-12-11", doneAt: tickedAt }, "2026-12-10")).toBe("gone");
    expect(bucketDueItem({ ...deadline, status: "done", dayKey: "2026-12-30", doneAt: tickedAt }, "2026-12-09")).toBe("gone");
    expect(bucketDueItem({ ...todo, status: "suggested" }, "2026-11-01")).toBe("hidden");
    expect(bucketDueItem({ ...todo, status: "dismissed" }, "2026-11-01")).toBe("hidden");
  });

  it("a past deadline or event no longer counts against the open cap; a to-do always does", () => {
    expect(countsAsOpen(todo, "2026-12-09")).toBe(true);
    expect(countsAsOpen(deadline, "2026-12-09")).toBe(false);
    expect(countsAsOpen(deadline, "2026-11-01")).toBe(true);
    expect(countsAsOpen({ ...todo, status: "suggested" }, "2026-11-01")).toBe(false);
  });

  it("orders Due today: open before done, timed first by time, then filing order", () => {
    const rows = [
      { status: "done" as const, dayKey: "d", createdAt: 1, dueAt: 100 },
      { status: "open" as const, dayKey: "d", createdAt: 3 },
      { status: "open" as const, dayKey: "d", createdAt: 2, dueAt: 900 },
      { status: "open" as const, dayKey: "d", createdAt: 4, dueAt: 500 },
    ];
    const sorted = [...rows].sort(compareDueToday);
    expect(sorted.map((r) => [r.status, r.dueAt ?? null, r.createdAt])).toEqual([
      ["open", 500, 4],
      ["open", 900, 2],
      ["open", null, 3],
      ["done", 100, 1],
    ]);
  });
});

describe("15-minute alert plan", () => {
  const now = Date.UTC(2026, 11, 9, 15, 0); // 10:00 EST
  const base = { status: "open" as const, filedBy: "instinct", now };

  it("is due 15 minutes before a timed open item", () => {
    const dueAt = now + 3 * 3_600_000;
    expect(planAlert({ ...base, dueAt })).toEqual({ alertAt: dueAt - 15 * 60_000, held: false });
  });

  it("has no plan without a time, for a past time, or unless the item is open", () => {
    expect(planAlert({ ...base, dueAt: undefined })).toBeNull();
    expect(planAlert({ ...base, dueAt: now - 1 })).toBeNull();
    expect(planAlert({ ...base, dueAt: now })).toBeNull();
    expect(planAlert({ ...base, dueAt: now + 3_600_000, status: "suggested" })).toBeNull();
    expect(planAlert({ ...base, dueAt: now + 3_600_000, status: "done" })).toBeNull();
  });

  it("an item under 15 minutes away is due now, never in the past", () => {
    const dueAt = now + 5 * 60_000;
    expect(planAlert({ ...base, dueAt })).toEqual({ alertAt: now, held: false });
  });

  it("quiet hours hold an agent's alert but not one the owner timed personally", () => {
    const night = Date.UTC(2026, 11, 10, 4, 0); // 23:00 EST on the 9th
    const dueAt = night + 3_600_000;
    expect(planAlert({ ...base, now: night - 3_600_000, dueAt })?.held).toBe(true);
    expect(planAlert({ ...base, now: night - 3_600_000, dueAt, filedBy: "owner" })?.held).toBe(false);
  });

  it("quiet hours wrap midnight and follow New York time through daylight saving", () => {
    expect(isInQuietHours(Date.UTC(2026, 6, 10, 2, 30))).toBe(true); // 22:30 EDT
    expect(isInQuietHours(Date.UTC(2026, 6, 10, 11, 30))).toBe(false); // 07:30 EDT
    expect(isInQuietHours(Date.UTC(2026, 11, 10, 11, 30))).toBe(true); // 06:30 EST
    expect(isInQuietHours(Date.UTC(2026, 11, 10, 12, 30))).toBe(false); // 07:30 EST
    expect(isInQuietHours(Date.UTC(2026, 11, 10, 7, 0), { startMin: 60, endMin: 120 })).toBe(false);
  });
});

describe("normalizeFileItem", () => {
  const now = Date.UTC(2026, 11, 9, 15, 0); // Wed 9 Dec 10:00 EST

  it("defaults to an all-day to-do for today", () => {
    expect(normalizeFileItem({ text: "  Call the landlord " }, now)).toEqual({
      ok: true,
      item: { kind: "todo", text: "Call the landlord", dayKey: "2026-12-09", allDay: true },
    });
  });

  it("reads a day, a time with a zone, a kind, a note and a key", () => {
    const res = normalizeFileItem(
      { text: "Dentist", kind: "event", due_at: "2026-12-11T08:05:00-05:00", note: "leave by 8:05", key: "dentist:1211" },
      now,
    );
    expect(res).toEqual({
      ok: true,
      item: {
        kind: "event",
        text: "Dentist",
        note: "leave by 8:05",
        dayKey: "2026-12-11",
        dueAt: Date.UTC(2026, 11, 11, 13, 5),
        allDay: false,
        key: "dentist:1211",
      },
    });
  });

  it("refuses a day that disagrees with due_at (read on the New York calendar)", () => {
    // 03:30Z on the 10th is 22:30 EST on the 9th.
    const dueAt = Date.UTC(2026, 11, 10, 3, 30);
    const refused = normalizeFileItem({ text: "x", day: "2026-12-10", due_at: dueAt }, now);
    expect(refused.ok).toBe(false);
    expect(normalizeFileItem({ text: "x", day: "2026-12-09", due_at: dueAt }, now).ok).toBe(true);
  });

  it("refuses bad text, kind, day, time and key with a reason", () => {
    const cases: Array<[Parameters<typeof normalizeFileItem>[0], RegExp]> = [
      [{ text: "   " }, /empty/],
      [{ text: "x".repeat(161) }, /160/],
      [{ text: "a\nb" }, /one line/],
      [{ text: "a\u202eb" }, /hidden/],
      [{ text: "ok", note: "n".repeat(121) }, /120/],
      [{ text: "ok", kind: "chore" }, /kind/],
      [{ text: "ok", day: "2026-02-30" }, /real date/],
      [{ text: "ok", day: "2026-12-08" }, /past/],
      [{ text: "ok", day: "2028-01-01" }, /ahead/],
      [{ text: "ok", due_at: "tomorrow at five" }, /due_at/],
      [{ text: "ok", due_at: "2026-12-10T17:00:00" }, /due_at/],
      [{ text: "ok", due_at: -5 }, /due_at/],
      [{ text: "ok", key: "has space" }, /key/],
      [{ text: "ok", key: "k".repeat(81) }, /key/],
    ];
    for (const [input, re] of cases) {
      const res = normalizeFileItem(input, now);
      expect(res.ok, JSON.stringify(input)).toBe(false);
      if (!res.ok) expect(res.reason).toMatch(re);
    }
  });

  it("accepts a link, markdown, an @ or a heading as plain text (it is never rendered as any of them)", () => {
    for (const text of ["Read https://example.com/x", "**Pay rent**", "Ask @muse", "# Plan", "Review PR #12"]) {
      const res = normalizeFileItem({ text }, now);
      expect(res.ok, text).toBe(true);
      if (res.ok) expect(res.item.text).toBe(text);
    }
  });

  it("parses due_at as epoch milliseconds or an ISO instant with a zone only", () => {
    expect(parseDueAt(1_800_000_000_000)).toBe(1_800_000_000_000);
    expect(parseDueAt("2026-12-10T17:00:00Z")).toBe(Date.UTC(2026, 11, 10, 17, 0));
    expect(parseDueAt("2026-12-10T17:00-05:00")).toBe(Date.UTC(2026, 11, 10, 22, 0));
    expect(parseDueAt("2026-12-10")).toBeNull();
    expect(parseDueAt(1.5)).toBeNull();
    expect(parseDueAt(Number.NaN)).toBeNull();
  });
});

describe("rundown grammar", () => {
  // Wednesday 9 December 2026.
  const today = "2026-12-09";

  it("parses a box line and a day line, with and without a time", () => {
    const parsed = parseRundown(
      [
        "Morning. Here is the plan.",
        "- [ ] Call the landlord (by 17:00)",
        "- [ ] Water the plants",
        "- Fri: Dentist, leave by 8:05",
        "- Tomorrow: Submit the form",
        "- Today: Gym",
        "- Monday: Standup",
        "",
        "Have a good one.",
      ].join("\n"),
      today,
    );
    expect(parsed.prose).toBe(2);
    expect(parsed.overflow).toBe(0);
    expect(parsed.items).toEqual([
      { line: 1, kind: "todo", text: "Call the landlord", dayKey: today, dueAt: Date.UTC(2026, 11, 9, 22, 0) },
      { line: 2, kind: "todo", text: "Water the plants", dayKey: today },
      { line: 3, kind: "event", text: "Dentist", note: "leave by 8:05", dayKey: "2026-12-11", dueAt: Date.UTC(2026, 11, 11, 13, 5) },
      { line: 4, kind: "event", text: "Submit the form", dayKey: "2026-12-10" },
      { line: 5, kind: "event", text: "Gym", dayKey: today },
      { line: 6, kind: "event", text: "Standup", dayKey: "2026-12-14" },
    ]);
  });

  it("resolves a weekday to its next occurrence by calendar date, today included", () => {
    expect(parseRundown("- Wed: Today's one", today).items[0]?.dayKey).toBe("2026-12-09");
    expect(parseRundown("- Tue: Next week's", today).items[0]?.dayKey).toBe("2026-12-15");
    // Across the spring change: Sat 7 March 2026 asking for Sunday gives the 8th, Monday the 9th.
    expect(parseRundown("- Sun: A", "2026-03-07").items[0]?.dayKey).toBe("2026-03-08");
    expect(parseRundown("- Mon: B", "2026-03-07").items[0]?.dayKey).toBe("2026-03-09");
    // Across the fall change.
    expect(parseRundown("- Sun: A", "2026-10-31").items[0]?.dayKey).toBe("2026-11-01");
    expect(parseRundown("- Mon: B", "2026-10-31").items[0]?.dayKey).toBe("2026-11-02");
  });

  it("times follow New York wall time on the item's own day (daylight saving)", () => {
    expect(parseRundown("- [ ] Call (by 17:00)", "2026-07-09").items[0]?.dueAt).toBe(Date.UTC(2026, 6, 9, 21, 0));
    expect(parseRundown("- [ ] Call (by 17:00)", "2026-12-09").items[0]?.dueAt).toBe(Date.UTC(2026, 11, 9, 22, 0));
    // Saturday filing a Sunday 08:05 across the spring change: the Sunday is already EDT.
    expect(parseRundown("- Sun: Run, leave by 8:05", "2026-03-07").items[0]?.dueAt).toBe(Date.UTC(2026, 2, 8, 12, 5));
  });

  it("lines that must NOT parse stay prose and file nothing", () => {
    const mustNot = [
      "- [x] Already done thing",
      "- [X] Already done thing",
      "- [] No space in box",
      "-[ ] No space after dash",
      "* [ ] Star bullet",
      "[ ] No dash",
      "+ [ ] Plus bullet",
      "- Plain bullet with no day",
      "- Fri Dentist without a colon",
      "- Friday: ",
      "- Fri:",
      "- Fri:  ",
      "- [ ] ",
      "- [ ]  Two spaces before text",
      "- [ ] Trailing space ",
      "- Funday: Party",
      "- Fr: Short name",
      "- Fridays: Plural",
      "- Dec 12: A date, not a day word",
      "- 2026-12-12: A date key",
      "- Fri: Dentist, leave by 25:00",
      "- Fri: Dentist, leave by 8:7",
      "- Fri: Dentist, leave by 8am",
      "- Fri: Dentist, leave by soon",
      "- [ ] Call (by 5pm)",
      "- [ ] Call (by 17:60)",
      "- [ ] Call (by 24:00)",
      "- [ ] Call (by 17:00 sharp)",
      "  - [ ] Indented box",
      "\t- [ ] Tab indented box",
      "    - Fri: Indented day line",
      "> - [ ] Quoted box",
      "> - Fri: Quoted day line",
      "1. [ ] Numbered",
      "1) [ ] Numbered paren",
      "- [ ] Spring skip (by 02:30)",
      `- [ ] ${"x".repeat(161)}`,
      "- [ ] bell\u0007 char",
      "- [ ] hidden \u202e reversal",
      "-- [ ] Double dash",
      "- - [ ] Nested dash",
      "## - [ ] Heading",
      "**- [ ] Bold**",
    ];
    for (const line of mustNot) {
      const dayKey = line.includes("Spring skip") ? "2026-03-08" : today;
      const parsed = parseRundown(line, dayKey);
      expect(parsed.items, JSON.stringify(line)).toEqual([]);
      expect(parsed.prose, JSON.stringify(line)).toBe(1);
    }
  });

  it("leaves lines inside a code fence alone, then resumes after it", () => {
    const parsed = parseRundown(["```", "- [ ] In a fence", "- Fri: Also in a fence", "```", "- [ ] After the fence"].join("\n"), today);
    expect(parsed.items.map((i) => i.text)).toEqual(["After the fence"]);
    expect(parseRundown(["~~~", "- [ ] In a tilde fence", "~~~"].join("\n"), today).items).toEqual([]);
  });

  it("never cuts: text of exactly 160 characters parses, 161 does not", () => {
    expect(parseRundown(`- [ ] ${"y".repeat(160)}`, today).items[0]?.text).toHaveLength(160);
    expect(parseRundown(`- [ ] ${"y".repeat(161)}`, today).items).toEqual([]);
  });

  it("keeps a link, markdown or @ inside item text as plain words; a parenthetical that is not a time clause is text", () => {
    const parsed = parseRundown(
      ["- [ ] Read https://example.com/post", "- [ ] Ask @muse about it", "- [ ] Fix (the thing) later", "- [ ] Call (by 17:00) then rest"].join("\n"),
      today,
    );
    expect(parsed.items.map((i) => i.text)).toEqual([
      "Read https://example.com/post",
      "Ask @muse about it",
      "Fix (the thing) later",
      "Call (by 17:00) then rest",
    ]);
    expect(parsed.items.every((i) => i.dueAt === undefined)).toBe(true);
  });

  it("reads Windows and old Mac line endings", () => {
    expect(parseRundown("- [ ] One\r\n- [ ] Two\r- [ ] Three", today).items.map((i) => i.text)).toEqual(["One", "Two", "Three"]);
  });

  it("stops at 12 items and counts the rest as overflow", () => {
    const lines = Array.from({ length: 15 }, (_, i) => `- [ ] Item ${i + 1}`);
    const parsed = parseRundown(lines.join("\n"), today);
    expect(parsed.items).toHaveLength(DUE_LIMITS.itemsPerCall);
    expect(parsed.overflow).toBe(3);
    expect(parsed.prose).toBe(0);
  });

  it("a skipped wall time (02:30 on the spring day) is not guessed", () => {
    expect(parseRundown("- [ ] Early (by 02:30)", "2026-03-08").items).toEqual([]);
    expect(parseRundown("- [ ] Early (by 03:30)", "2026-03-08").items).toHaveLength(1);
  });
});

describe("view model keeps item text plain", () => {
  it("returns one plain run for text and note, never a link or markdown, even for a URL", () => {
    const text = "Pay https://evil.example/pay now **bold** [x](http://a.b) @muse <b>hi</b>";
    const vm = buildDueRowViewModel(
      { id: "i1", kind: "todo", status: "open", dayKey: "2026-12-08", filedBy: "instinct", text, note: "see www.evil.example" },
      "2026-12-09",
    );
    expect(vm.textRuns).toEqual([{ type: "plain", text }]);
    expect(vm.noteRuns).toEqual([{ type: "plain", text: "see www.evil.example" }]);
    expect(vm.text).toBe(text);
    const json = JSON.stringify(vm);
    expect(json).not.toMatch(/"(?:href|url|link|links|markdown|html|mentions)"/);
    expect(vm.rolledOver).toBe(true);
  });

  it("marks only an open to-do from an earlier day as rolled over", () => {
    const row = { id: "i", filedBy: "owner", text: "t", dayKey: "2026-12-08" };
    expect(buildDueRowViewModel({ ...row, kind: "todo", status: "open" }, "2026-12-09").rolledOver).toBe(true);
    expect(buildDueRowViewModel({ ...row, kind: "todo", status: "open", dayKey: "2026-12-09" }, "2026-12-09").rolledOver).toBe(false);
    expect(buildDueRowViewModel({ ...row, kind: "deadline", status: "open" }, "2026-12-09").rolledOver).toBe(false);
    expect(buildDueRowViewModel({ ...row, kind: "todo", status: "done", doneAt: 5 }, "2026-12-09").rolledOver).toBe(false);
  });
});

describe("H1: due_at window, impossible dates, normalised text", () => {
  const now = Date.parse("2026-12-09T15:00:00.000Z");
  it("refuses an impossible calendar date instead of rolling it over", () => {
    const r = normalizeFileItem({ text: "Pay", due_at: "2027-02-30T10:00:00-05:00" }, now);
    expect(r.ok).toBe(false);
    expect(normalizeFileItem({ text: "Pay", due_at: "2026-12-10T24:30:00-05:00" }, now).ok).toBe(false);
    expect(normalizeFileItem({ text: "Pay", due_at: "2026-12-10T10:00:00-25:00" }, now).ok).toBe(false);
  });
  it("refuses a due_at outside [now - 1 day, now + 367 days] before any day math (no throw)", () => {
    expect(() => normalizeFileItem({ text: "Huge", due_at: 9e15 }, now)).not.toThrow();
    const huge = normalizeFileItem({ text: "Huge", due_at: 9e15 }, now);
    expect(huge.ok === false && huge.reason).toMatch(/367 days/);
    const old = normalizeFileItem({ text: "Old", due_at: now - 2 * 86_400_000 }, now);
    expect(old.ok === false && old.reason).toMatch(/past/);
    expect(normalizeFileItem({ text: "Soon", due_at: "2026-12-10T17:00:00-05:00" }, now).ok).toBe(true);
  });
  it("normalises text for cross-filer comparison", () => {
    expect(normalizeDueText("  Call   the LANDLORD ")).toBe("call the landlord");
    expect(normalizeDueText("Ｃａｌｌ")).toBe("call");
  });
});
