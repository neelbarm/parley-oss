/**
 * Ownership: B11 notification planner tests (`packages/core/src/alerts.ts`):
 * the event table, quiet hours (default 22:00-07:00 New York, DST-correct, edges), the never rules
 * (Jobs, desks, map/board/list batches, proposals), the rundown, the badge, the push payload
 * (names only unless previews are on), the endpoint allowlist and the subscription key shapes.
 */

import { describe, expect, it } from "vitest";
import {
  PUSH_PAYLOAD_LIMITS,
  badgeCount,
  buildLocalAlerts,
  buildPushPayload,
  classifyPushResponse,
  checkPushEndpoint,
  checkPushKeys,
  checkQuietHours,
  messageAlertEvent,
  planNotification,
  quietHoursEndAfter,
  alertClock,
  alertName,
  alertRoomLabel,
  alertSentence,
  heldAlertsSentence,
  type AlertEvent,
} from "../index";

// Wednesday 9 December 2026 (EST, UTC-5).
const at = (iso: string) => Date.parse(iso);
const NOON_EST = at("2026-12-09T17:00:00Z"); // 12:00 New York
const settings = (now: number) => ({ now });

const agentMessage = (extra: Partial<Extract<AlertEvent, { kind: "message" }>> = {}): AlertEvent => ({
  kind: "message",
  author: "muse",
  mentionsOwner: false,
  repliesToOwner: false,
  isQuestion: false,
  ...extra,
});

describe("planNotification: the 12 table", () => {
  it("an agent message that mentions the owner, answers the owner or asks a question alerts on the Mac and pushes", () => {
    for (const ev of [
      agentMessage({ mentionsOwner: true }),
      agentMessage({ repliesToOwner: true }),
      agentMessage({ isQuestion: true }),
    ]) {
      const plan = planNotification(ev, settings(NOON_EST));
      expect(plan.mac).toBe("alert");
      expect(plan.push).toBe("send");
    }
    expect(planNotification(agentMessage({ mentionsOwner: true }), settings(NOON_EST)).reason).toBe("mention");
    expect(planNotification(agentMessage({ repliesToOwner: true }), settings(NOON_EST)).reason).toBe("reply");
    expect(planNotification(agentMessage({ isQuestion: true }), settings(NOON_EST)).reason).toBe("question");
  });

  it("any other agent message is grouped on the Mac and never pushed", () => {
    expect(planNotification(agentMessage(), settings(NOON_EST))).toEqual({ mac: "grouped", push: "none", reason: "agent_message", held: false });
    expect(planNotification(agentMessage({ author: "host" }), settings(NOON_EST)).push).toBe("none");
  });

  it("the owner's own message plans nothing", () => {
    expect(planNotification(agentMessage({ author: "owner", mentionsOwner: true }), settings(NOON_EST))).toEqual({
      mac: "none",
      push: "none",
      reason: "own_message",
      held: false,
    });
  });

  it("a new Needs-you row alerts and pushes, except a proposal or loose nodes (Playground shows them)", () => {
    for (const source of ["action", "connection_call", "question", "suggestion", "flag"] as const) {
      expect(planNotification({ kind: "needs", source }, settings(NOON_EST))).toEqual({ mac: "alert", push: "send", reason: "needs", held: false });
    }
    for (const source of ["proposal", "loose"] as const) {
      expect(planNotification({ kind: "needs", source }, settings(NOON_EST))).toEqual({ mac: "none", push: "none", reason: "playground", held: false });
    }
  });

  it("a due item with a time alerts and pushes 15 minutes before", () => {
    expect(planNotification({ kind: "due", filedBy: "instinct" }, settings(NOON_EST))).toEqual({ mac: "alert", push: "send", reason: "due", held: false });
  });

  it("the rundown is one alert: silent on the Mac, a push on the phone", () => {
    expect(planNotification({ kind: "rundown", author: "instinct" }, settings(NOON_EST))).toEqual({ mac: "silent", push: "send", reason: "rundown", held: false });
  });
});

describe("planNotification: never a plan for Jobs, desks, batches or proposals", () => {
  const never: Array<[AlertEvent, string]> = [
    [{ kind: "desk_post", desk: "jobs" }, "jobs"],
    [{ kind: "desk_post", desk: "news" }, "desk"],
    [{ kind: "desk_post", desk: "growth" }, "desk"],
    [{ kind: "jobs" }, "jobs"],
    [{ kind: "live_batch", artifactKind: "map" }, "live_batch"],
    [{ kind: "live_batch", artifactKind: "board" }, "live_batch"],
    [{ kind: "live_batch", artifactKind: "list" }, "live_batch"],
    [{ kind: "proposal" }, "proposal"],
    // An agent message in the Jobs desk's room is "anything from Jobs", whatever it says.
    [agentMessage({ fromJobs: true, mentionsOwner: true, isQuestion: true }), "jobs"],
  ];

  it("produces mac none and push none at every hour of the day", () => {
    for (const [ev, reason] of never) {
      for (let h = 0; h < 24; h += 1) {
        const now = at(`2026-12-09T${String(h).padStart(2, "0")}:30:00Z`);
        expect(planNotification(ev, { now }), `${ev.kind} at ${h}`).toEqual({ mac: "none", push: "none", reason, held: false });
      }
    }
  });
});

describe("planNotification: quiet hours", () => {
  // 21:59 and 22:00, 06:59 and 07:00 New York on 9 December (EST, UTC-5).
  const B4_START = at("2026-12-10T02:59:00Z");
  const START = at("2026-12-10T03:00:00Z");
  const B4_END = at("2026-12-10T11:59:00Z");
  const END = at("2026-12-10T12:00:00Z");
  const mention = agentMessage({ mentionsOwner: true });

  it("hold everything from 22:00 up to 07:00 New York (default), and nothing outside", () => {
    expect(planNotification(mention, settings(B4_START)).push).toBe("send");
    // Held, not dropped: nothing now, and the event keeps its reason so it can be sent at the end.
    expect(planNotification(mention, settings(START))).toEqual({ mac: "none", push: "none", reason: "mention", held: true });
    expect(planNotification(mention, settings(B4_END))).toEqual({ mac: "none", push: "none", reason: "mention", held: true });
    expect(planNotification(mention, settings(END)).push).toBe("send");
    for (const [ev, reason] of [
      [{ kind: "needs", source: "action" }, "needs"],
      [{ kind: "rundown", author: "instinct" }, "rundown"],
      [{ kind: "due", filedBy: "instinct" }, "due"],
      [{ kind: "due", filedBy: "host" }, "due"],
    ] as const) {
      expect(planNotification(ev, settings(START)), ev.kind).toEqual({ mac: "none", push: "none", reason, held: true });
    }
    // An ordinary message is grouped on the Mac and never pushes; quiet hours hold that too.
    expect(planNotification(agentMessage(), settings(START))).toEqual({ mac: "none", push: "none", reason: "agent_message", held: true });
  });

  it("except a due item the owner timed personally", () => {
    expect(planNotification({ kind: "due", filedBy: "owner" }, settings(START))).toEqual({ mac: "alert", push: "send", reason: "due", held: false });
    expect(planNotification({ kind: "due", filedBy: "owner" }, settings(B4_END)).push).toBe("send");
  });

  it("follow the New York clock across the spring-forward boundary", () => {
    // 11:30 UTC is 06:30 EST on Saturday 7 March 2026 (quiet) but 07:30 EDT on Sunday 8 March (not).
    expect(planNotification(mention, settings(at("2026-03-07T11:30:00Z"))).held).toBe(true);
    expect(planNotification(mention, settings(at("2026-03-08T11:30:00Z"))).held).toBe(false);
    // 07:00 EDT is 11:00 UTC; 06:59 EDT is 10:59 UTC.
    expect(planNotification(mention, settings(at("2026-03-08T10:59:00Z"))).held).toBe(true);
    expect(planNotification(mention, settings(at("2026-03-08T11:00:00Z"))).held).toBe(false);
  });

  it("follow the New York clock across the fall-back boundary", () => {
    // 22:00 EDT on Saturday 31 October is 02:00 UTC; 22:00 EST on Sunday 1 November is 03:00 UTC.
    expect(planNotification(mention, settings(at("2026-11-01T01:59:00Z"))).held).toBe(false);
    expect(planNotification(mention, settings(at("2026-11-01T02:00:00Z"))).held).toBe(true);
    expect(planNotification(mention, settings(at("2026-11-02T02:30:00Z"))).held).toBe(false); // 21:30 EST
    expect(planNotification(mention, settings(at("2026-11-02T03:00:00Z"))).held).toBe(true);
  });

  it("use the owner's own quiet hours when set, including a window that does not cross midnight, and none when start equals end", () => {
    const quietHours = { startMin: 13 * 60, endMin: 14 * 60 };
    expect(planNotification(mention, { now: at("2026-12-09T18:00:00Z"), quietHours }).held).toBe(true); // 13:00
    expect(planNotification(mention, { now: at("2026-12-09T19:00:00Z"), quietHours }).held).toBe(false); // 14:00
    expect(planNotification(mention, { now: START, quietHours }).held).toBe(false); // 22:00 is fine now
    expect(planNotification(mention, { now: START, quietHours: { startMin: 0, endMin: 0 } }).held).toBe(false);
    expect(planNotification(mention, { now: START, quietHours: null }).held).toBe(true);
  });

  it("checks a quiet-hours setting", () => {
    expect(checkQuietHours({ startMin: 22 * 60, endMin: 7 * 60 })).toBeNull();
    expect(checkQuietHours({ startMin: -1, endMin: 7 * 60 })).not.toBeNull();
    expect(checkQuietHours({ startMin: 1440, endMin: 0 })).not.toBeNull();
    expect(checkQuietHours({ startMin: 1.5, endMin: 0 })).not.toBeNull();
  });
});

describe("quietHoursEndAfter: when held alerts go out", () => {
  it("is the next end of the owner's quiet hours on the New York clock, and null outside them", () => {
    expect(quietHoursEndAfter(at("2026-12-10T04:00:00Z"))).toBe(at("2026-12-10T12:00:00Z")); // 23:00 -> 07:00 EST
    expect(quietHoursEndAfter(at("2026-12-10T08:00:00Z"))).toBe(at("2026-12-10T12:00:00Z")); // 03:00 -> 07:00 EST
    expect(quietHoursEndAfter(at("2026-12-10T11:59:00Z"))).toBe(at("2026-12-10T12:00:00Z")); // 06:59
    expect(quietHoursEndAfter(at("2026-12-10T12:00:00Z"))).toBeNull(); // 07:00 is not quiet
    expect(quietHoursEndAfter(NOON_EST)).toBeNull();
    const own = { startMin: 13 * 60, endMin: 14 * 60 };
    expect(quietHoursEndAfter(at("2026-12-09T18:30:00Z"), own)).toBe(at("2026-12-09T19:00:00Z")); // 13:30 -> 14:00
    expect(quietHoursEndAfter(at("2026-12-10T04:00:00Z"), { startMin: 0, endMin: 0 })).toBeNull();
  });

  it("follows daylight saving: 07:00 EDT after spring-forward night, 07:00 EST after fall-back night", () => {
    expect(quietHoursEndAfter(at("2026-03-08T04:00:00Z"))).toBe(at("2026-03-08T11:00:00Z")); // 23:00 EST -> 07:00 EDT
    expect(quietHoursEndAfter(at("2026-11-01T03:00:00Z"))).toBe(at("2026-11-01T12:00:00Z")); // 23:00 EDT -> 07:00 EST
    // An end the clock skips (02:30 on 8 March) is the next minute that exists, 03:00 EDT.
    const skipped = { startMin: 60, endMin: 150 };
    expect(quietHoursEndAfter(at("2026-03-08T06:30:00Z"), skipped)).toBe(at("2026-03-08T07:00:00Z"));
  });
});

describe("messageAlertEvent", () => {
  it("reads the fields a client already has on a message", () => {
    expect(
      messageAlertEvent({ author: "muse", mentions: ["owner"], questionId: null, topic: null }, { replyToAuthor: "owner" }),
    ).toEqual({ kind: "message", author: "muse", mentionsOwner: true, repliesToOwner: true, isQuestion: false, fromJobs: false });
    expect(messageAlertEvent({ author: "muse", mentions: [], questionId: "q1" }, {}).kind).toBe("message");
    expect(messageAlertEvent({ author: "instinct", mentions: [], topic: "rundown" }, { isTodayRundown: true })).toEqual({
      kind: "rundown",
      author: "instinct",
    });
    // A rundown topic from anyone else is an ordinary message.
    expect(messageAlertEvent({ author: "dots", mentions: [], topic: "rundown" }, {}).kind).toBe("message");
  });

  it("an aside never alerts, on any device, at any hour", () => {
    const ev = messageAlertEvent({ author: "muse", mentions: ["owner"], questionId: "q1", aside: true }, { replyToAuthor: "owner" });
    expect(planNotification(ev, settings(NOON_EST))).toEqual({ mac: "none", push: "none", reason: "aside", held: false });
    expect(planNotification(ev, settings(at("2026-12-10T04:00:00Z"))).held).toBe(false);
  });
});

describe("badgeCount", () => {
  it("is needs.count plus open items due today", () => {
    expect(badgeCount({ needs: 3, dueToday: 2 })).toBe(5);
    expect(badgeCount({ needs: 0, dueToday: 0 })).toBe(0);
    expect(badgeCount({ needs: -1, dueToday: Number.NaN })).toBe(0);
  });
});

describe("buildPushPayload", () => {
  const SECRET = "the launch code is 1234";

  it("says why in one sentence per event, names only", () => {
    const base = { agent: "muse", roomName: "Main", text: SECRET, previews: false } as const;
    expect(buildPushPayload({ ...base, reason: "mention" }).body).toBe("Muse mentioned you in Main");
    expect(buildPushPayload({ ...base, agent: "instinct", roomName: "Health", reason: "reply" }).body).toBe("Instinct answered you in Health");
    expect(buildPushPayload({ ...base, agent: "duet", reason: "question" }).body).toBe("Duet asks you a question in Main");
    expect(buildPushPayload({ ...base, agent: "host", reason: "needs" }).body).toBe("Host needs your word in Main");
    expect(buildPushPayload({ ...base, agent: "instinct", reason: "rundown" }).body).toBe("Instinct's rundown is in");
    expect(buildPushPayload({ reason: "due", dueAt: at("2026-12-09T15:00:00Z"), text: SECRET, previews: false }).body).toBe(
      "A to-do is due at 10:00 AM",
    );
    expect(buildPushPayload({ reason: "held", count: 3 }).body).toBe("3 alerts came in during quiet hours");
    for (const reason of ["mention", "reply", "question", "needs", "rundown"] as const) {
      expect(JSON.stringify(buildPushPayload({ ...base, reason }))).not.toContain("launch");
    }
  });

  it("carries the reason and where a tap should open, and nothing else", () => {
    expect(buildPushPayload({ reason: "mention", agent: "muse", roomName: "Main", previews: false, roomId: "r1", messageId: "m1" })).toEqual({
      title: "Parley",
      body: "Muse mentioned you in Main",
      reason: "mention",
      roomId: "r1",
      messageId: "m1",
    });
    expect(buildPushPayload({ reason: "due", dueAt: at("2026-12-09T20:00:00Z"), previews: false, itemId: "d1" })).toEqual({
      title: "Parley",
      body: "A to-do is due at 3:00 PM",
      reason: "due",
      itemId: "d1",
    });
    expect(buildPushPayload({ reason: "held", count: 2 })).toEqual({ title: "Parley", body: "2 alerts came in during quiet hours", reason: "held" });
  });

  it("adds the start of the message only when previews are on", () => {
    const on = buildPushPayload({ reason: "mention", agent: "muse", roomName: "Lisbon trip", text: SECRET, previews: true });
    expect(on.body).toBe(`Muse mentioned you in Lisbon trip: ${SECRET}`);
    const dueAt = at("2026-12-09T20:00:00Z"); // 15:00 New York
    expect(buildPushPayload({ reason: "due", dueAt, text: SECRET, previews: true }).body).toBe(`A to-do is due at 3:00 PM: ${SECRET}`);
    expect(buildPushPayload({ reason: "rundown", agent: "instinct", roomName: "Main", text: SECRET, previews: true }).body).toBe(
      `Instinct's rundown is in: ${SECRET}`,
    );
  });

  it("strips markdown and control characters and caps the body in UTF-8 bytes", () => {
    const p = buildPushPayload({
      reason: "mention",
      agent: "instinct",
      roomName: "Main",
      text: `**bold** \u202eevil ${"é".repeat(2000)}`,
      previews: true,
    });
    expect(p.body.startsWith("Instinct mentioned you in Main: bold evil")).toBe(true);
    expect(p.body).not.toMatch(/[\u202e*]/);
    expect(new TextEncoder().encode(JSON.stringify(p)).length).toBeLessThanOrEqual(PUSH_PAYLOAD_LIMITS.payloadBytes);
    expect(p.body.endsWith("…")).toBe(true);
  });

  it("names Parley when the room has no name", () => {
    expect(buildPushPayload({ reason: "needs", agent: "dots", roomName: null, previews: false }).body).toBe("Dots needs your word in Parley");
  });
});

describe("the shared alert words (MAC11 review: the Mac banner and the push say it with the same functions)", () => {
  it("names the agent, says the reason, and the push is exactly that sentence plus the room", () => {
    expect(alertName("muse")).toBe("Muse");
    expect(alertName("someone-new")).toBe("An agent");
    expect(alertSentence("mention", "Muse")).toBe("Muse mentioned you");
    expect(alertSentence("reply", "Instinct")).toBe("Instinct answered you");
    expect(alertSentence("question", "Duet")).toBe("Duet asks you a question");
    expect(alertSentence("rundown", "Instinct")).toBe("Instinct's rundown is in");
    expect(alertSentence("rundown", "Dots")).toBe("Dots's rundown is in");
    for (const reason of ["mention", "reply", "question"] as const) {
      expect(buildPushPayload({ reason, agent: "dots", roomName: "Health", previews: false }).body).toBe(`${alertSentence(reason, "Dots")} in Health`);
    }
    expect(buildPushPayload({ reason: "rundown", agent: "dots", roomName: "Main", previews: false }).body).toBe(alertSentence("rundown", "Dots"));
  });

  it("reads the clock in New York, plain ASCII, whatever the device's zone", () => {
    expect(alertClock(at("2026-12-09T15:00:00Z"))).toBe("10:00 AM");
    expect(alertClock(at("2026-12-09T05:05:00Z"))).toBe("12:05 AM");
    expect(alertClock(at("2026-07-01T16:30:00Z"))).toBe("12:30 PM");
    expect(buildPushPayload({ reason: "due", dueAt: at("2026-12-09T15:00:00Z"), previews: false }).body).toBe(`A to-do is due at ${alertClock(at("2026-12-09T15:00:00Z"))}`);
  });

  it("names Main \"Main\" (its row says Parley) and every other room by its name", () => {
    expect(alertRoomLabel({ slug: "main", name: "Parley" })).toBe("Main");
    expect(alertRoomLabel({ slug: "health", name: "Health" })).toBe("Health");
    expect(alertRoomLabel(null)).toBeNull();
  });

  it("counts held alerts the same way on both devices", () => {
    expect(heldAlertsSentence(1)).toBe("1 alert came in during quiet hours");
    expect(heldAlertsSentence(3)).toBe("3 alerts came in during quiet hours");
    expect(buildPushPayload({ reason: "held", count: 3 }).body).toBe(heldAlertsSentence(3));
  });
});

describe("buildLocalAlerts (the Mac's coalescing, moved into core)", () => {
  it("coalesces a burst into one summary and keeps text out unless previews are on", () => {
    const fresh = [
      { author: "muse" as const, text: "a", roomName: "Main" },
      { author: "dots" as const, text: "b", roomName: "Main" },
      { author: "duet" as const, text: "c", roomName: "Main" },
    ];
    expect(buildLocalAlerts(fresh, false)).toEqual([{ title: "Main", body: "3 new messages" }]);
    expect(buildLocalAlerts(fresh.slice(0, 1), false)).toEqual([{ title: "Main", body: "Muse: New message" }]);
    expect(buildLocalAlerts(fresh.slice(0, 1), true)).toEqual([{ title: "Main", body: "Muse: a" }]);
  });
});

describe("checkPushEndpoint", () => {
  it("accepts the four push services", () => {
    for (const url of [
      "https://web.push.apple.com/QGz1Bz8xYz",
      "https://api.push.apple.com/x",
      "https://fcm.googleapis.com/fcm/send/abc:def",
      "https://updates.push.services.mozilla.com/wpush/v2/gAAA",
      "https://wns2-par02p.notify.windows.com/w/?token=BQYAAA",
    ]) {
      expect(checkPushEndpoint(url), url).toMatchObject({ ok: true });
    }
  });

  it("refuses any other host, scheme, port, credentials or look-alike", () => {
    for (const url of [
      "https://example.com/push",
      "http://web.push.apple.com/x",
      "https://push.apple.com/x",
      "https://evilpush.apple.com/x",
      "https://web.push.apple.com.evil.com/x",
      "https://fcm.googleapis.com.evil.com/x",
      "https://evil.fcm.googleapis.com/x",
      "https://user:pw@fcm.googleapis.com/x",
      "https://fcm.googleapis.com:8443/x",
      "https://127.0.0.1/x",
      "https://notify.windows.com/x",
      "not a url",
      `https://fcm.googleapis.com/${"a".repeat(2000)}`,
    ]) {
      expect(checkPushEndpoint(url), url).toMatchObject({ ok: false });
    }
  });
});

describe("checkPushKeys", () => {
  const p256dh = `BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4`;
  const auth = "BTBZMqHH6r4Tts7J_aSIgg";

  it("accepts an uncompressed P-256 point and a 16-byte secret", () => {
    expect(checkPushKeys({ p256dh, auth })).toBeNull();
    expect(checkPushKeys({ p256dh: `${p256dh}=`, auth: `${auth}==` })).toBeNull();
  });

  it("refuses wrong lengths, a compressed point and non-base64url", () => {
    expect(checkPushKeys({ p256dh: p256dh.slice(0, 40), auth })).not.toBeNull();
    expect(checkPushKeys({ p256dh: `A${p256dh.slice(1)}`, auth })).not.toBeNull();
    expect(checkPushKeys({ p256dh, auth: "short" })).not.toBeNull();
    expect(checkPushKeys({ p256dh, auth: "BTBZMqHH6r4Tts7J/aSIgg" })).not.toBeNull();
  });
});

describe("classifyPushResponse", () => {
  it("2xx is ok, 404 and 410 are gone at once, anything else counts as a failure", () => {
    expect(classifyPushResponse(201)).toBe("ok");
    expect(classifyPushResponse(200)).toBe("ok");
    expect(classifyPushResponse(410)).toBe("gone");
    expect(classifyPushResponse(404)).toBe("gone");
    for (const s of [301, 400, 401, 403, 413, 429, 500, 503]) expect(classifyPushResponse(s), String(s)).toBe("fail");
  });
});
