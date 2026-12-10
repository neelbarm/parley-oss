// Ownership: tests for the Mac's alert plan (MAC11): D3 14.5 banner copy, one alert per event, quiet hours, the never rules, the badge.
import { alertClock, alertSentence, approvalAlertSentence, buildPushPayload, heldAlertsSentence } from "@parley/core";
import { describe, expect, it } from "vitest";
import { badgeLabel } from "../platform/native";
import { dockBadgeOf, planHeldRelease, planMacAlerts, type MacAlertItem } from "./alertPlan";

// 2026-12-09 10:00 in New York (EST, UTC-5): outside quiet hours. 23:00 NY is inside.
const DAY = Date.UTC(2026, 11, 9, 15, 0, 0);
const NIGHT = Date.UTC(2026, 11, 10, 4, 0, 0);
const base = { now: DAY, quietHours: null, previews: false };

const msg = (author: string, over: Partial<Extract<MacAlertItem, { kind: "message" }>> = {}): MacAlertItem => ({
  kind: "message",
  author,
  roomName: "Main",
  text: "The password is hunter2",
  mentionsOwner: false,
  repliesToOwner: false,
  isQuestion: false,
  ...over,
});

describe("planMacAlerts: D3 14.5 copy, previews off", () => {
  it("nothing for nothing", () => {
    expect(planMacAlerts([], base)).toEqual({ alerts: [], held: 0, heldItems: [] });
  });
  it("a mention: room title, one sentence, with sound", () => {
    const { alerts } = planMacAlerts([msg("muse", { mentionsOwner: true })], base);
    expect(alerts).toEqual([{ title: "Main", body: "Muse mentioned you.", silent: false }]);
    expect(JSON.stringify(alerts)).not.toContain("hunter2");
  });
  it("an answer to the owner", () => {
    const { alerts } = planMacAlerts([msg("instinct", { roomName: "Health", repliesToOwner: true })], base);
    expect(alerts).toEqual([{ title: "Health", body: "Instinct answered you.", silent: false }]);
  });
  it("a question", () => {
    const { alerts } = planMacAlerts([msg("duet", { isQuestion: true })], base);
    expect(alerts).toEqual([{ title: "Main", body: "Duet asks you a question.", silent: false }]);
  });
  it("other messages group per room, never with text, even with previews on", () => {
    const four = [msg("muse"), msg("instinct"), msg("muse"), msg("instinct")];
    for (const previews of [false, true]) {
      const { alerts } = planMacAlerts(four, { ...base, previews });
      expect(alerts).toEqual([{ title: "Main", body: "4 new messages from Muse and Instinct.", silent: false }]);
    }
  });
  it("one other message reads as a group of one, per room", () => {
    const { alerts } = planMacAlerts([msg("muse"), msg("duet", { roomName: "Wealth" })], base);
    expect(alerts).toEqual([
      { title: "Main", body: "1 new message from Muse.", silent: false },
      { title: "Wealth", body: "1 new message from Duet.", silent: false },
    ]);
  });
  it("Needs you", () => {
    const { alerts } = planMacAlerts([{ kind: "needs", source: "connection_call", agent: "host", roomName: "Main" }], base);
    expect(alerts).toEqual([{ title: "Needs you", body: "Host is waiting for your approval in Main.", silent: false }]);
  });
  it("a due item the owner timed personally, and one an agent filed", () => {
    const at = Date.UTC(2026, 11, 9, 15, 0, 0);
    const own = planMacAlerts([{ kind: "due", filedBy: "owner", dueAt: at, text: "Call the landlord" }], base).alerts[0]!;
    expect(own.body).toBe("A to-do you timed.");
    expect(own.title).toMatch(/^Due at \d{1,2}:\d{2} [AP]M$/);
    const theirs = planMacAlerts([{ kind: "due", filedBy: "muse", dueAt: at, text: "Call the landlord" }], base).alerts[0]!;
    expect(theirs.body).toBe("A to-do is due.");
  });
  it("the rundown: Today, silent, once", () => {
    const { alerts } = planMacAlerts([{ kind: "rundown", author: "instinct", text: "Three things today." }], base);
    expect(alerts).toEqual([{ title: "Today", body: "Instinct's rundown is in.", silent: true }]);
  });
});

describe("planMacAlerts: previews on", () => {
  const on = { ...base, previews: true };
  it("a mention: 'Muse in Main', then the start of the message as plain text", () => {
    const { alerts } = planMacAlerts([msg("muse", { mentionsOwner: true, text: "**Two** drives\nbring it down ‮ to $520" })], on);
    expect(alerts).toEqual([{ title: "Muse in Main", body: "Two drives bring it down to $520", silent: false }]);
  });
  it("a long message is cut with an ellipsis", () => {
    const { alerts } = planMacAlerts([msg("duet", { isQuestion: true, text: "word ".repeat(80) })], on);
    expect(alerts[0]!.body.length).toBeLessThanOrEqual(141);
    expect(alerts[0]!.body.endsWith("…")).toBe(true);
  });
  it("Needs you with no summary of the request keeps the previews-off sentence", () => {
    const { alerts } = planMacAlerts([{ kind: "needs", source: "action", agent: "host", roomName: "Main" }], on);
    expect(alerts[0]).toEqual({ title: "Needs you", body: "Host is waiting for your approval in Main.", silent: false });
  });
  it("a due item shows its text as the body", () => {
    const { alerts } = planMacAlerts([{ kind: "due", filedBy: "owner", dueAt: DAY, text: "Call the landlord about the lease" }], on);
    expect(alerts[0]!.body).toBe("Call the landlord about the lease");
  });
  it("the rundown: title is the keeper's, body its first lines", () => {
    const { alerts } = planMacAlerts([{ kind: "rundown", author: "instinct", text: "# Today\nThree things." }], on);
    expect(alerts[0]).toMatchObject({ title: "Instinct's rundown", silent: true });
    expect(alerts[0]!.body).toContain("Three things.");
  });
});

describe("planMacAlerts: never rules, one per event, bursts", () => {
  it("plans nothing for the owner's own messages, Jobs, asides, desk posts, batches, proposals", () => {
    const items: MacAlertItem[] = [
      msg("owner", { mentionsOwner: true }),
      msg("muse", { mentionsOwner: true, fromJobs: true }),
      msg("muse", { mentionsOwner: true, aside: true }),
      { kind: "desk_post", desk: "growth" },
      { kind: "desk_post", desk: "jobs" },
      { kind: "jobs" },
      { kind: "live_batch", artifactKind: "map" },
      { kind: "live_batch", artifactKind: "board" },
      { kind: "proposal" },
      { kind: "needs", source: "proposal", agent: "muse", roomName: "Main" },
      { kind: "needs", source: "loose", agent: "muse", roomName: "Main" },
    ];
    expect(planMacAlerts(items, base)).toEqual({ alerts: [], held: 0, heldItems: [] });
  });
  it("one alert per event: three mentions are three banners' worth, and a burst becomes one summary", () => {
    const two = planMacAlerts([msg("muse", { mentionsOwner: true }), msg("duet", { isQuestion: true })], base);
    expect(two.alerts).toHaveLength(2);
    const burst = planMacAlerts([msg("muse", { mentionsOwner: true }), msg("duet", { isQuestion: true }), msg("instinct", { repliesToOwner: true })], { ...base, previews: true });
    expect(burst.alerts).toEqual([{ title: "Main", body: "3 new messages from Muse, Duet and Instinct.", silent: false }]);
    expect(JSON.stringify(burst)).not.toContain("hunter2");
  });
  it("a burst across rooms is titled Parley", () => {
    const { alerts } = planMacAlerts([msg("muse"), msg("duet", { roomName: "Wealth" }), msg("duet", { roomName: "Career" })], base);
    expect(alerts).toEqual([{ title: "Parley", body: "3 new messages from Muse and Duet.", silent: false }]);
  });
  it("the rundown and Needs you are not folded into a message burst", () => {
    const { alerts } = planMacAlerts(
      [msg("muse", { mentionsOwner: true }), msg("duet", { isQuestion: true }), { kind: "rundown", author: "instinct", text: "x" }, { kind: "needs", source: "action", agent: "host", roomName: "Main" }],
      base,
    );
    expect(alerts.map((a) => a.title)).toEqual(["Main", "Main", "Today", "Needs you"]);
  });
});

describe("planMacAlerts: quiet hours", () => {
  const night = { ...base, now: NIGHT };
  it("hold everything and count what they held", () => {
    const items: MacAlertItem[] = [
      msg("muse", { mentionsOwner: true }),
      msg("duet"),
      { kind: "needs", source: "action", agent: "host", roomName: "Main" },
      { kind: "rundown", author: "instinct", text: "x" },
      { kind: "due", filedBy: "muse", dueAt: NIGHT, text: "t" },
    ];
    const r = planMacAlerts(items, night);
    expect(r.alerts).toEqual([]);
    expect(r.held).toBe(5);
    expect(r.heldItems).toEqual(items);
  });
  it("let a due item the owner timed personally through", () => {
    const { alerts, held } = planMacAlerts([{ kind: "due", filedBy: "owner", dueAt: NIGHT, text: "t" }, msg("muse", { mentionsOwner: true })], night);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.body).toBe("A to-do you timed.");
    expect(held).toBe(1);
  });
  it("use the owner's own hours, not just the default", () => {
    const q = { startMin: 9 * 60, endMin: 11 * 60 }; // 9-11 AM New York; DAY is 10:00
    expect(planMacAlerts([msg("muse", { mentionsOwner: true })], { ...base, quietHours: q }).held).toBe(1);
  });
  it("equal start and end means no quiet hours", () => {
    const q = { startMin: 0, endMin: 0 };
    expect(planMacAlerts([msg("muse", { mentionsOwner: true })], { ...night, quietHours: q }).alerts).toHaveLength(1);
  });
});

describe("the Dock badge", () => {
  it("is needs.count plus due today, through core badgeCount; unread messages never count", () => {
    expect(dockBadgeOf({ needs: 2, dueToday: 1 })).toBe(3);
    expect(dockBadgeOf({ needs: 0, dueToday: 0 })).toBe(0);
    expect(dockBadgeOf(null)).toBe(0);
  });
  it("reads 99+ past 99", () => {
    expect(badgeLabel(dockBadgeOf({ needs: 90, dueToday: 20 }))).toBe("99+");
    expect(badgeLabel(7)).toBe("7");
  });
});

describe("planHeldRelease: what quiet hours held, shown once when they end", () => {
  const settings = { now: DAY, previews: false };
  it("one held alert goes out as itself", () => {
    expect(planHeldRelease([{ kind: "rundown", author: "instinct", text: "x" }], settings)).toEqual({ title: "Today", body: "Instinct's rundown is in.", silent: true });
  });
  it("more go out as one count, never their text", () => {
    const held: MacAlertItem[] = [msg("muse", { mentionsOwner: true }), { kind: "needs", source: "action", agent: "host", roomName: "Main" }];
    expect(planHeldRelease(held, { ...settings, previews: true })).toEqual({ title: "Parley", body: "2 alerts came in during quiet hours", silent: false });
    expect(JSON.stringify(planHeldRelease(held, { ...settings, previews: true }))).not.toContain("hunter2");
  });
  it("drops a to-do whose time passed overnight", () => {
    const held: MacAlertItem[] = [{ kind: "due", filedBy: "muse", dueAt: DAY - 1, text: "t" }, msg("muse", { mentionsOwner: true })];
    expect(planHeldRelease(held, settings)).toEqual({ title: "Main", body: "Muse mentioned you.", silent: false });
  });
  it("is null when nothing is left", () => {
    expect(planHeldRelease([], settings)).toBeNull();
    expect(planHeldRelease([{ kind: "due", filedBy: "muse", dueAt: DAY - 1, text: "t" }], settings)).toBeNull();
  });
});

describe("parity with the push (MAC11 review): the same core words, so the two cannot drift", () => {
  it("a mention, answer, question and rundown say core's sentence, ended with a full stop", () => {
    for (const [item, reason] of [
      [msg("dots", { mentionsOwner: true }), "mention"],
      [msg("dots", { repliesToOwner: true }), "reply"],
      [msg("dots", { isQuestion: true }), "question"],
      [{ kind: "rundown", author: "dots", text: "x" }, "rundown"],
    ] as const) {
      const body = planMacAlerts([item], base).alerts[0]!.body;
      expect(body).toBe(`${alertSentence(reason, "Dots")}.`);
      // The push is the same sentence with the room after it.
      const push = buildPushPayload({ reason, agent: "dots", roomName: "Main", previews: false }).body;
      expect(push.startsWith(body.slice(0, -1))).toBe(true);
    }
  });
  it("the rundown title with previews on uses the same possessive", () => {
    const { alerts } = planMacAlerts([{ kind: "rundown", author: "dots", text: "x" }], { ...base, previews: true });
    expect(alerts[0]!.title).toBe("Dots's rundown");
  });
  it("a due time reads on the New York clock in plain ASCII, as the push does", () => {
    const own = planMacAlerts([{ kind: "due", filedBy: "owner", dueAt: DAY, text: "t" }], base).alerts[0]!;
    expect(own.title).toBe("Due at 10:00 AM");
    expect(own.title).toBe(`Due at ${alertClock(DAY)}`);
  });
  it("the quiet-hours count is core's sentence", () => {
    const held: MacAlertItem[] = [msg("muse", { mentionsOwner: true }), msg("duet", { isQuestion: true })];
    expect(planHeldRelease(held, { now: DAY, previews: false })!.body).toBe(heldAlertsSentence(2));
  });
});

describe("planMacAlerts: approvals in any room (MAC13)", () => {
  const needs = (over: Partial<Extract<MacAlertItem, { kind: "needs" }>> = {}): MacAlertItem => ({
    kind: "needs",
    source: "action",
    agent: "muse",
    roomName: "Health",
    actionId: "a1",
    roomId: "room-health",
    title: "Muse wants to post as you.",
    ...over,
  });
  it("says the core sentence with the room, and carries the room a click opens", () => {
    const { alerts } = planMacAlerts([needs()], base);
    expect(alerts).toEqual([{ title: "Needs you", body: `${approvalAlertSentence("Muse", "Health")}.`, silent: false, roomId: "room-health" }]);
    expect(alerts[0]!.body).toBe("Muse is waiting for your approval in Health.");
  });
  it("previews on: Parley's summary of the request (D3 14.5), as one plain line", () => {
    const { alerts } = planMacAlerts([needs({ title: "Muse wants to run\n‮ **search** on Drive." })], { ...base, previews: true });
    expect(alerts).toEqual([{ title: "Needs you", body: "Muse wants to run search on Drive.", silent: false, roomId: "room-health" }]);
  });
  it("previews off never shows the summary", () => {
    const { alerts } = planMacAlerts([needs({ title: "Muse wants to run search on Drive." })], base);
    expect(JSON.stringify(alerts)).not.toContain("search");
  });
  it("quiet hours hold it; the release shows it as itself, with its room", () => {
    const r = planMacAlerts([needs()], { ...base, now: NIGHT });
    expect(r.alerts).toEqual([]);
    expect(r.heldItems).toHaveLength(1);
    expect(planHeldRelease(r.heldItems, { now: DAY + 86_400_000, previews: false })).toEqual({
      title: "Needs you",
      body: "Muse is waiting for your approval in Health.",
      silent: false,
      roomId: "room-health",
    });
  });
});
