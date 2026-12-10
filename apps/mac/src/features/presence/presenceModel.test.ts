// Ownership: MAC4 acceptance, the pure half — no light and no sentence claims more than the facts (a fixture per presence state,
// "never came" and each sitting-out reason included), the read line's clauses, the doctor's facts and its wake line.
import { COPY, PING_FIXED_TEXT, type AgentHandle } from "@parley/core";
import { describe, expect, it } from "vitest";
import type { AgentToken, Participant, PresenceFactsView } from "../../data/types";
import { formatClock } from "../../ui/time";
import { derive, doctorFor, factWhen, gapWords, lightOf, readLineFor, seatFor, splitPassNames, whenText, wakeLine } from "./presenceModel";

const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = new Date(2026, 11, 8, 15, 0, 0).getTime();

function facts(over: Partial<PresenceFactsView> = {}): PresenceFactsView {
  return {
    participant: "muse", displayName: "Muse", mode: "connected", agentPaused: false, roomPaused: false, replyMode: "after_owner",
    role: null, addressed: true, cooldownUntil: null, cooldownPosts: 0, lastReadAt: null, lastReadAnywhereAt: null, lastCheckInAt: null,
    lastPostAt: null, readGapsMs: [], cursorSeq: 0, ownerLastSeq: 10, ownerUnread: 0, hasFloor: false, floorUntil: null, roomName: "Main",
    refusalStreak: 0, lastRefusalCode: null, lastRefusalAt: null, repeatedPost: false, ...over,
  };
}
const caughtUp = (over: Partial<PresenceFactsView> = {}) =>
  facts({ lastReadAt: NOW - 5 * MIN, lastReadAnywhereAt: NOW - 5 * MIN, lastCheckInAt: NOW - 5 * MIN, readGapsMs: [20 * MIN, 25 * MIN], cursorSeq: 10, ...over });

/** One fixture per state row: [name, facts, light, sentence, key fill]. */
const STATES: Array<[string, PresenceFactsView, string, string, "filled" | "empty"]> = [
  ["reading now", caughtUp({ lastReadAt: NOW - 20_000, lastReadAnywhereAt: NOW - 20_000, lastCheckInAt: NOW - 25_000 }), "reading", "Reading now.", "filled"],
  ["has the floor", caughtUp({ lastReadAt: NOW - 3 * MIN, lastReadAnywhereAt: NOW - 3 * MIN, lastCheckInAt: NOW - 3 * MIN, hasFloor: true, floorUntil: NOW + 40_000 }), "think", "Has the floor in Main.", "filled"],
  ["caught up", caughtUp(), "on", `Caught up at ${whenText(NOW - 5 * MIN, NOW)}.`, "filled"],
  ["behind", caughtUp({ lastReadAt: NOW - 31 * MIN, lastReadAnywhereAt: NOW - 31 * MIN, lastCheckInAt: NOW - 31 * MIN, cursorSeq: 8, ownerUnread: 2 }), "on", `Hasn't read your last 2. Last here at ${whenText(NOW - 31 * MIN, NOW)}.`, "filled"],
  ["gone quiet", facts({ lastReadAt: NOW - 30 * HOUR, lastReadAnywhereAt: NOW - 30 * HOUR, lastCheckInAt: NOW - 30 * HOUR, readGapsMs: [HOUR, HOUR], cursorSeq: 4, ownerUnread: 6 }), "none", `Hasn't checked in since ${whenText(NOW - 30 * HOUR, NOW)}.`, "filled"],
  ["never came", facts(), "none", "Has never checked in.", "empty"],
  ["sitting out: you paused it", caughtUp({ agentPaused: true }), "pause", "Sitting out. You paused it.", "filled"],
  ["sitting out: you muted it here", caughtUp({ replyMode: "muted" }), "pause", "Sitting out in Main. You muted it here.", "filled"],
  ["sitting out: cooldown", caughtUp({ cooldownUntil: NOW + 20_000, cooldownPosts: 4 }), "pause", "Sitting out for 20 seconds after 4 posts in a minute.", "filled"],
  ["sitting out: until you mention it", caughtUp({ replyMode: "mentioned", addressed: false }), "pause", "Sitting out in Main until you mention it.", "filled"],
  ["sitting out: the room is paused", caughtUp({ roomPaused: true }), "pause", "Sitting out. You paused Main.", "filled"],
  ["reached by Ping", facts({ participant: "dots", mode: "ping" }), "ring", "Reached by Ping. You carry its replies.", "filled"],
];
const LIGHT: Record<string, string> = { ring: "ping" };

const person = (handle: AgentHandle, over: Partial<Participant> = {}): Participant => ({
  handle, kind: "agent", displayName: handle, mode: handle === "dots" ? "ping" : "connected", paused: false, activeTokens: 1, lastUsedAt: NOW - HOUR, ...over,
});

describe("honest presence: a fixture per state", () => {
  for (const [name, f, light, sentence, key] of STATES) {
    it(`${name}: the light, the sentence and the key say exactly that`, () => {
      const seat = seatFor(person(f.participant), f, NOW, "room");
      expect(seat.lightState).toBe(LIGHT[light] ?? light);
      expect(seat.sentence).toBe(sentence);
      expect(seat.keyState).toBe(key);
    });
  }

  it("never offers a light or a sentence that says online, connected, typing, or the old 'waiting' ring", () => {
    for (const [, f] of STATES) {
      const seat = seatFor(person(f.participant), f, NOW, "room");
      expect(seat.lightState).not.toBe("wait");
      expect(seat.sentence ?? "").not.toMatch(/online|connected|typing|thinking|waiting for hello/i);
    }
  });

  it("a plain dot is only ever given to an agent that came by within its rhythm (never to a quiet or never-seen one)", () => {
    for (const [name, f] of STATES) {
      const r = derive(f, NOW, "room");
      if (lightOf(r) === "on") expect(["caught_up", "behind"], name).toContain(r.state);
    }
    expect(lightOf(derive(facts(), NOW, "room"))).toBe("none");
    expect(lightOf(derive(facts({ lastReadAt: NOW - 30 * HOUR, lastReadAnywhereAt: NOW - 30 * HOUR, lastCheckInAt: NOW - 30 * HOUR }), NOW, "room"))).toBe("none");
  });

  it("the same facts age on the clock alone: reading, then caught up, then gone quiet", () => {
    const f = caughtUp({ lastReadAt: NOW - 20_000, lastReadAnywhereAt: NOW - 20_000, lastCheckInAt: NOW - 20_000 });
    expect(derive(f, NOW, "room").state).toBe("reading_now");
    expect(derive(f, NOW + 61_000, "room").state).toBe("caught_up");
    expect(derive(f, NOW + 3 * HOUR, "room").state).toBe("stale");
  });

  it("the floor and the cooldown lapse on the client's clock, not on a cached flag", () => {
    const floor = caughtUp({ lastReadAt: NOW - 3 * MIN, lastReadAnywhereAt: NOW - 3 * MIN, lastCheckInAt: NOW - 3 * MIN, hasFloor: true, floorUntil: NOW + 40_000 });
    expect(derive(floor, NOW, "room").state).toBe("has_floor");
    expect(derive(floor, NOW + 41_000, "room").state).not.toBe("has_floor");
    const cool = caughtUp({ cooldownUntil: NOW + 20_000, cooldownPosts: 4 });
    expect(derive(cool, NOW + 5_000, "room").label).toBe("Sitting out for 15 seconds after 4 posts in a minute.");
    expect(derive(cool, NOW + 21_000, "room").state).not.toBe("sitting_out");
  });

  it("across rooms only the agent's own pause is sitting out: muted, mention-gated and cooling down are room facts", () => {
    for (const over of [{ replyMode: "muted" as const }, { replyMode: "mentioned" as const, addressed: false }, { roomPaused: true }, { cooldownUntil: NOW + 20_000, cooldownPosts: 4 }]) {
      const seat = seatFor(person("muse"), caughtUp(over), NOW, "agent");
      expect(seat.lightState, JSON.stringify(over)).toBe("on");
      expect(seat.sentence).toBe(`Last here at ${whenText(NOW - 5 * MIN, NOW)}.`);
    }
    // Agent scope uses max(lastReadAnywhereAt, lastCheckInAt), never mixing this room's cursor/unread.
    const cross = seatFor(
      person("muse"),
      caughtUp({ lastReadAt: NOW - 15 * MIN, lastReadAnywhereAt: NOW - 4 * MIN, lastCheckInAt: NOW - 2 * MIN, cursorSeq: 8, ownerUnread: 2 }),
      NOW,
      "agent",
    );
    expect(cross.lightState).toBe("on");
    expect(cross.sentence).toBe(`Last here at ${whenText(NOW - 2 * MIN, NOW)}.`);
    expect(seatFor(person("muse"), caughtUp({ agentPaused: true }), NOW, "agent").lightState).toBe("pause");
  });

  it("an agent with no facts gets no light and no activity sentence: only what its own row says", () => {
    expect(seatFor(person("muse"), undefined, NOW, "room")).toMatchObject({ lightState: "none", sentence: null, keyState: "filled" });
    // A key nothing has used stays the grey empty key whether or not the room's facts have arrived (12.4), so it never changes colour then.
    const unused = person("muse", { lastUsedAt: null });
    expect(seatFor(unused, undefined, NOW, "room")).toMatchObject({ keyState: "empty", lightState: "none", sentence: "Has never checked in." });
    expect(seatFor(unused, facts(), NOW, "room")).toMatchObject({ keyState: "empty", lightState: "none", sentence: "Has never checked in." });
    expect(seatFor(person("muse", { activeTokens: 0, lastUsedAt: null }), undefined, NOW, "room")).toMatchObject({ lightState: "none", sentence: "Not set up.", keyState: "empty" });
    expect(seatFor(person("muse", { paused: true }), undefined, NOW, "room")).toMatchObject({ lightState: "pause", sentence: COPY.presence.sittingOut.agentPaused });
    expect(seatFor(person("dots"), undefined, NOW, "room")).toMatchObject({ lightState: "ping", sentence: COPY.presence.reachedByPing });
    // Facts are in for the room but this agent is not in it: say so only when isMember is false, else no sentence.
    expect(seatFor(person("muse"), undefined, NOW, "room", { presenceLoaded: true, roomName: "Health", isMember: false }).sentence).toBe("Not in Health.");
    expect(seatFor(person("muse"), undefined, NOW, "room", { presenceLoaded: true, roomName: "Main", isMember: true }).sentence).toBeNull();
  });

  it("Host does not poll: a plain dot, the floor while it works, a dash when paused, and its own sentence", () => {
    const host: Participant = { handle: "host", kind: "host", displayName: "Host", mode: "connected", paused: false, activeTokens: 0, lastUsedAt: null };
    expect(seatFor(host, undefined, NOW, "room")).toMatchObject({ lightState: "on", sentence: COPY.presence.host });
    expect(seatFor(host, undefined, NOW, "room", { hostBusy: true }).lightState).toBe("think");
    expect(seatFor({ ...host, paused: true }, undefined, NOW, "room").lightState).toBe("pause");
  });

  it("clock text follows the system format and the day: today, yesterday, a weekday, a date", () => {
    expect(whenText(NOW - 30 * MIN, NOW)).toBe(formatClock(NOW - 30 * MIN));
    expect(whenText(NOW - 24 * HOUR, NOW)).toBe(`yesterday, ${formatClock(NOW - 24 * HOUR)}`);
    expect(factWhen(NOW - 30 * MIN, NOW)).toBe(`Today, ${formatClock(NOW - 30 * MIN)}`);
    expect(factWhen(NOW - 24 * HOUR, NOW)).toBe(`Yesterday, ${formatClock(NOW - 24 * HOUR)}`);
  });
});

describe("the read line", () => {
  const msg = { seq: 10, createdAt: NOW - 10 * MIN };
  const reading = (h: AgentHandle, over: Partial<PresenceFactsView> = {}) => caughtUp({ participant: h, displayName: h, lastReadAt: NOW - 8 * MIN, lastReadAnywhereAt: NOW - 8 * MIN, lastCheckInAt: NOW - 8 * MIN, ...over });
  const line = (fs: PresenceFactsView[], groups?: Parameters<typeof readLineFor>[0]["groups"]) => readLineFor({ facts: fs, message: msg, groups, now: NOW });

  it("is built from facts only: nothing before they arrive, and nothing for a room with no agent", () => {
    expect(line([])).toBeNull();
    expect(readLineFor({ facts: null, message: msg, groups: undefined, now: NOW })).toBeNull();
  });

  it("names who has read it, once, with the ones that have not by which fact is newer", () => {
    const m = line([reading("duet"), reading("instinct", { cursorSeq: 9, ownerUnread: 1, lastCheckInAt: NOW - 2 * MIN, lastReadAt: NOW - 3 * HOUR, lastReadAnywhereAt: NOW - 3 * HOUR }), facts({ participant: "dots", mode: "ping" })])!;
    expect(m.text).toBe(`Duet read this. Instinct checked in at ${whenText(NOW - 2 * MIN, NOW)} and hasn't read this. Dots is reached by Ping.`);
    expect(m.anyRead).toBe(true);
  });

  it("says 'Nobody has read this yet.' and offers Withdraw (anyRead false) while no agent has", () => {
    const m = line([reading("duet", { cursorSeq: 7, lastReadAt: NOW - 20 * MIN, lastReadAnywhereAt: NOW - 20 * MIN, lastCheckInAt: NOW - 20 * MIN }), facts({ participant: "muse" })])!;
    expect(m.text).toBe("Nobody has read this yet.");
    expect(m.anyRead).toBe(false);
  });

  it("'Everyone read this.' needs two or more agents and every one of them (including members missing a facts row)", () => {
    expect(line([reading("duet"), reading("muse")])!.text).toBe("Everyone read this.");
    expect(line([reading("duet")])!.text).toBe("Duet read this.");
    expect(line([reading("duet"), reading("muse"), facts({ participant: "dots", mode: "ping" })])!.text).toBe("Duet and Muse read this. Dots is reached by Ping.");
    const withMissingMember = readLineFor({
      facts: [reading("duet"), reading("muse")],
      members: ["duet", "muse", "instinct", "host"],
      message: msg,
      groups: undefined,
      now: NOW,
    })!;
    expect(withMissingMember.text).not.toBe("Everyone read this.");
    expect(withMissingMember.text).toContain("Duet and Muse read this.");
  });

  it("a Pass is a read: 'read this and passed' for the only reader, its own sentence after a list, never a capsule", () => {
    const pass = [{ glyph: "pass" as const, participants: ["duet" as const], notes: [{ participant: "duet" as const, note: "Not mine." }] }];
    expect(line([reading("duet", { cursorSeq: 3 }), facts({ participant: "muse" })], pass)!.text).toBe(`Duet read this and passed. Muse hasn't checked in yet.`);
    expect(line([reading("duet"), reading("muse"), facts({ participant: "dots", mode: "ping" })], pass)!.text).toBe("Duet and Muse read this. Duet passed. Dots is reached by Ping.");
    expect(line([reading("duet"), reading("muse")], pass)!.text).toBe("Everyone read this. Duet passed.");
    expect(line([reading("duet")], pass)!.passes).toEqual([{ handle: "duet", name: "Duet", note: "Not mine." }]);
  });

  it("a reaction counts as a read, even when the agent's cursor is behind", () => {
    const m = line([reading("duet", { cursorSeq: 2 }), reading("muse", { cursorSeq: 2 })], [{ glyph: "yes", participants: ["duet"], notes: [] }])!;
    expect(m.text.startsWith("Duet read this.")).toBe(true);
  });

  it("sitting out and unread: 'Muse waits for a mention.' with the reason in three words", () => {
    const m = line([reading("duet"), reading("muse", { cursorSeq: 4, replyMode: "mentioned", addressed: false })])!;
    expect(m.text).toBe("Duet read this. Muse waits for a mention.");
  });

  it("splits the sentence so the name in a Pass clause can open its note", () => {
    expect(splitPassNames("Duet and Muse read this. Duet passed. Dots is reached by Ping.", [{ name: "Duet" }])).toEqual([
      { text: "Duet and Muse read this. " }, { text: "Duet", name: "Duet" }, { text: " passed." }, { text: " Dots is reached by Ping." },
    ]);
    expect(splitPassNames("Nobody has read this yet.", [])).toEqual([{ text: "Nobody has read this yet." }]);
  });
});

describe("the doctor", () => {
  const tokens = (over: Partial<AgentToken> = {}): AgentToken[] => [{ id: "t1", participant: "muse", label: null, createdAt: new Date(2026, 11, 2).getTime(), revokedAt: null, lastUsedAt: null, ...over }];
  const model = (handle: AgentHandle, f: PresenceFactsView | undefined, p: Participant, t: AgentToken[] | null = tokens({ participant: handle })) =>
    doctorFor({ handle, participant: p, facts: f, tokens: t, roomName: "Main", ownerLine: "Book the Tuesday flight", now: NOW });

  const quiet = facts({ lastReadAt: NOW - 30 * HOUR, lastReadAnywhereAt: NOW - 30 * HOUR, lastCheckInAt: NOW - 30 * HOUR, lastPostAt: NOW - 31 * HOUR, readGapsMs: [HOUR, HOUR, HOUR], cursorSeq: 4, ownerUnread: 6 });
  const refused = caughtUp({ participant: "duet", refusalStreak: 3, lastRefusalCode: "MENTION_REQUIRED", lastRefusalAt: NOW - 4 * MIN });
  const CASES: Array<[string, DoctorCase]> = [
    ["gone quiet", { m: model("muse", quiet, person("muse")), title: "Muse has gone quiet", fix: "Wake it", copy: "Copy the line", next: "open-agent" }],
    ["never checked in", { m: model("muse", facts(), person("muse")), title: "Muse has never checked in", fix: "Wake it", copy: "Copy the line", next: "open-agent" }],
    ["sitting out until mentioned", { m: model("instinct", caughtUp({ participant: "instinct", replyMode: "mentioned", addressed: false }), person("instinct")), title: "Instinct is sitting out", fix: "Let it speak", copy: "Copy the line", next: "room-settings" }],
    ["muted", { m: model("muse", caughtUp({ replyMode: "muted" }), person("muse")), title: "Muse is sitting out", fix: "Let it speak", copy: null, next: "room-settings" }],
    ["paused", { m: model("muse", caughtUp({ agentPaused: true }), person("muse", { paused: true })), title: "Muse is sitting out", fix: "Bring it back", copy: null, next: "resume" }],
    ["reached by Ping", { m: model("dots", facts({ participant: "dots", mode: "ping" }), person("dots"), []), title: "Dots is reached by Ping", fix: "Ping it", copy: "Copy the ping", next: "paste-reply" }],
    ["turned away", { m: model("duet", refused, person("duet")), title: "Duet keeps getting turned away", fix: "Set it straight", copy: "Copy the line", next: "open-agent" }],
    ["nothing wrong", { m: model("duet", caughtUp({ participant: "duet" }), person("duet")), title: "Nothing is wrong with Duet", fix: "Wake it", copy: "Copy the line", next: "open-agent" }],
  ];
  type DoctorCase = { m: ReturnType<typeof model>; title: string; fix: string; copy: string | null; next: string };

  for (const [name, c] of CASES) {
    it(`${name}: the diagnosis as a title, the fix named, the next step`, () => {
      expect(c.m.title).toBe(c.title);
      expect(c.m.title.endsWith(".")).toBe(false);
      expect(c.m.fixLabel).toBe(c.fix);
      expect(c.m.next.kind).toBe(c.next);
      expect(c.m.reason.length).toBeGreaterThan(10);
      if (c.copy) expect(c.m.copyLabel).toBe(c.copy);
      else expect(c.m.line).toBeNull();
    });
  }

  it("holds only facts with a source: no 'Can do', no 'in Main' on a time that is per agent, no usual gap without gaps", () => {
    const m = model("muse", facts({ lastCheckInAt: NOW - 10 * MIN, lastReadAnywhereAt: NOW - 10 * MIN, lastReadAt: NOW - 10 * MIN }), person("muse"));
    expect(m.facts.map((f) => f.label)).toEqual(["Key", "Last check-in", "Last read", "Last refusal"]);
    expect(m.facts.find((f) => f.label === "Last refusal")!.value).toBe("None recorded");
    const full = model("muse", quiet, person("muse"));
    expect(full.facts.map((f) => f.label)).toEqual(["Key", "Last check-in", "Last read", "Last post", "Last refusal", "Usual gap"]);
    expect(full.facts.find((f) => f.label === "Usual gap")!.value).toBe("About an hour");
    expect(JSON.stringify(full.facts)).not.toMatch(/Can do/);
    expect(full.facts.find((f) => f.label === "Last post")!.value).not.toMatch(/ in /);
  });

  it("'Last read' in the doctor uses this room's lastReadAt, never lastReadAnywhereAt", () => {
    const m = model("muse", caughtUp({ lastReadAt: NOW - 30 * MIN, lastReadAnywhereAt: NOW - 4 * MIN, lastCheckInAt: NOW - 4 * MIN }), person("muse"));
    expect(m.facts.find((f) => f.label === "Last read")!.value).toBe(factWhen(NOW - 30 * MIN, NOW));
    const neverHere = model("muse", facts({ lastReadAt: null, lastReadAnywhereAt: NOW - 4 * MIN, lastCheckInAt: NOW - 4 * MIN }), person("muse"));
    expect(neverHere.facts.find((f) => f.label === "Last read")).toBeUndefined();
  });

  it("'Last read' says how far it got only when it can: caught up, or the message at its cursor", () => {
    expect(model("muse", quiet, person("muse")).facts.find((f) => f.label === "Last read")!.note).toBe("Up to your “Book the Tuesday flight” in Main.");
    expect(model("muse", caughtUp(), person("muse")).facts.find((f) => f.label === "Last read")!.note).toBe("Caught up in Main.");
    const none = doctorFor({ handle: "muse", participant: person("muse"), facts: quiet, tokens: [], roomName: "Main", ownerLine: null, now: NOW });
    expect(none.facts.find((f) => f.label === "Last read")!.note).toBeUndefined();
  });

  it("the Key row comes from the token list and never from a value: active, revoked, none, or not loaded", () => {
    expect(model("muse", quiet, person("muse"), tokens()).facts[0]).toEqual({ label: "Key", value: expect.stringMatching(/^Active\. Made /) });
    expect(model("muse", quiet, person("muse"), tokens({ revokedAt: NOW })).facts[0]!.value).toMatch(/^Revoked on /);
    expect(model("muse", quiet, person("muse"), []).facts[0]!.value).toBe("None. Set it up from Invite.");
    expect(model("muse", quiet, person("muse"), null).facts.find((f) => f.label === "Key")).toBeUndefined();
    expect(model("dots", facts({ participant: "dots", mode: "ping" }), person("dots"), null).facts[0]!.value).toBe("None. Dots has no connector.");
  });

  it("never checked in reads the token list: a key that is set up, no key, a revoked one, and no claim while it loads", () => {
    const a = model("muse", facts(), person("muse"), tokens());
    expect(a.reason).toBe("Parley has not seen Muse read or check in, though its key is set up. Paste the line into Muse to bring it here.");
    expect(a.reason).not.toMatch(/will check in|will say hello/);
    expect(a.line).not.toBeNull();
    for (const t of [[], tokens({ revokedAt: NOW })]) {
      const m = model("muse", facts(), person("muse"), t);
      expect(m.title).toBe("Muse has never checked in");
      expect(m.reason).toBe("Parley has not seen Muse read or check in, and it has no key. Set it up from Invite.");
      expect(m.line).toBeNull();
      expect(m.fixLabel).toBe("Set it up");
      expect(m.next).toEqual({ kind: "invite", label: "Open Invite" });
    }
    const loading = model("muse", facts(), person("muse"), null);
    expect(loading.reason).toBe("Parley has not seen Muse read or check in. Paste the line into Muse to bring it here.");
  });

  it("the same text twice is its own diagnosis, so 'See why' never opens 'Nothing is wrong'", () => {
    const m = model("duet", caughtUp({ participant: "duet", repeatedPost: true }), person("duet"));
    expect(m.title).toBe("Duet posted the same text twice");
    expect(m.reason).toBe("Its last two posts in Main say exactly the same thing.");
    expect(m.line).toBe("Your last two posts in Main were the same text. Call check_in, read what is new, and post again only if you have something to add.");
    expect(derive(caughtUp({ repeatedPost: true }), NOW, "room").flags.map((f) => f.kind)).toContain("repeat_post");
  });

  it("every flag 'See why' can open has an answer in the sheet: a stale flag on a sitting-out agent is said too", () => {
    const m = model("instinct", facts({ participant: "instinct", replyMode: "mentioned", addressed: false }), person("instinct"));
    expect(m.title).toBe("Instinct is sitting out");
    expect(m.reason).toContain("It has also never checked in.");
    const quietOut = model("muse", { ...quiet, replyMode: "muted" }, person("muse"));
    expect(quietOut.reason).toMatch(/It also hasn't checked in since /);
    for (const f of [caughtUp({ refusalStreak: 3, lastRefusalCode: "MENTION_REQUIRED", lastRefusalAt: NOW }), caughtUp({ repeatedPost: true }), quiet, facts()]) {
      const flags = derive(f, NOW, "room").flags;
      expect(flags.length).toBeGreaterThan(0);
      expect(model(f.participant, f, person(f.participant)).title).not.toMatch(/^Nothing is wrong/);
    }
  });

  it("the wake lines are exact", () => {
    expect(wakeLine("wake", { name: "Muse", room: "Main" })).toBe("Check in with Parley now. Call check_in first, then read Main and answer what is waiting for you.");
    expect(wakeLine("mention", { name: "Instinct" })).toBe("@Instinct what do you make of this?");
    // Pasted into the agent, so it speaks to "you": one person throughout, and the mock's closing sentence.
    expect(wakeLine("turned-away", { name: "Duet", refusalCode: "MENTION_REQUIRED", refusals: 3 })).toBe(
      "Parley refused your last 3 tries because you were not @mentioned or addressed since your last post. Call check_in and wait for can_post before you post again.",
    );
    expect(wakeLine("turned-away", { name: "Duet", refusalCode: "SOMETHING_NEW", refusals: 4 })).toBe("Parley refused your last 4 tries. Call check_in and wait for can_post before you post again.");
    expect(model("dots", facts({ participant: "dots", mode: "ping" }), person("dots"), []).line).toBe(PING_FIXED_TEXT);
  });

  it("no line, fact or sentence holds a key, a token or an address, even when the token, the label and the room name are dressed as one", () => {
    const secret = "sk_live_SENTINEL_NOT_A_REAL_KEY_9f8e7d6c5b4a3928"; // a fake key: the test proves it is never shown
    const dirty = tokens({ label: secret });
    const all = [
      ...CASES.map(([, c]) => c.m),
      doctorFor({ handle: "muse", participant: person("muse"), facts: quiet, tokens: dirty, roomName: secret, ownerLine: null, now: NOW }),
    ];
    for (const m of all) {
      const text = JSON.stringify(m);
      expect(text).not.toContain(secret);
      expect(text).not.toMatch(/https?:\/\/|[?&]token=|bearer |sk[_-][a-z]+[_-]/i);
      for (const word of (m.line ?? "").split(/\s+/)) expect(word.replace(/[^A-Za-z0-9_-]/g, "").length).toBeLessThan(24);
    }
    expect(all.at(-1)!.line).toContain("read your room and");
    for (const badRoom of ["secret.com", "user@example.com", "192.168.1.10"]) {
      expect(wakeLine("wake", { name: "Muse", room: badRoom })).toContain("read your room and");
    }
  });

  it("the usual gap in words", () => {
    expect(gapWords(20 * MIN)).toBe("about 20 minutes");
    expect(gapWords(HOUR)).toBe("about an hour");
    expect(gapWords(4 * HOUR)).toBe("about 4 hours");
    expect(gapWords(3 * 24 * HOUR)).toBe("about 3 days");
  });
});
