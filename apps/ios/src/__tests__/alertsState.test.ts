// Ownership: WEB12 — which of the six D3 states Settings, Alerts shows, its small sentences, and the badge number.
import { alertsKind, appBadge, badgeSentence, clockLabel, sinceLabel } from "../lib/alertsState";
import type { PushEnv } from "../lib/push.shared";

const env = (p: Partial<PushEnv> = {}): PushEnv => ({ supported: true, standalone: true, permission: "default", ...p });
const base = { revokedAt: null, undelivered: false, subscribed: false };

describe("alertsKind: one state at a time", () => {
  it("not on the Home Screen: install (nothing Parley can do from the tab)", () => {
    expect(alertsKind({ ...base, env: env({ standalone: false }) })).toBe("install");
  });
  it("on the Home Screen and not yet allowed: ask", () => {
    expect(alertsKind({ ...base, env: env() })).toBe("ask");
  });
  it("allowed and subscribed: on", () => {
    expect(alertsKind({ ...base, subscribed: true, env: env({ permission: "granted" }) })).toBe("on");
  });
  it("allowed in iOS but not subscribed here (turned off, or the server dropped it): ask again, without a prompt", () => {
    expect(alertsKind({ ...base, env: env({ permission: "granted" }) })).toBe("ask");
  });
  it("denied by iOS: denied, even if the server still has a row", () => {
    expect(alertsKind({ ...base, subscribed: true, env: env({ permission: "denied" }) })).toBe("denied");
  });
  it("this device was revoked: revoked, before everything else", () => {
    expect(alertsKind({ ...base, revokedAt: 5, subscribed: true, env: env({ permission: "granted" }) })).toBe("revoked");
    expect(alertsKind({ ...base, revokedAt: 5, env: env({ standalone: false }) })).toBe("revoked");
  });
  it("a test push that never arrived: the O1 fallback, over on and ask", () => {
    expect(alertsKind({ ...base, undelivered: true, subscribed: true, env: env({ permission: "granted" }) })).toBe("undelivered");
    // WEB12 review: with no subscription left, Test again could only fail; Turn on alerts is the way back.
    expect(alertsKind({ ...base, undelivered: true, env: env() })).toBe("ask");
  });
  it("a browser with no push at all, even on the Home Screen: its own sentence, no button", () => {
    expect(alertsKind({ ...base, env: env({ supported: false }) })).toBe("unsupported");
  });
  it("the install state wins over unsupported (a Safari tab has no PushManager either, and the cure is the Home Screen)", () => {
    expect(alertsKind({ ...base, env: env({ supported: false, standalone: false }) })).toBe("install");
  });
});

describe("words", () => {
  it("clock labels", () => {
    expect(clockLabel(22 * 60)).toBe("10:00 PM");
    expect(clockLabel(7 * 60)).toBe("7:00 AM");
    expect(clockLabel(0)).toBe("12:00 AM");
    expect(clockLabel(12 * 60 + 30)).toBe("12:30 PM");
    expect(clockLabel(9 * 60 + 5)).toBe("9:05 AM");
  });
  it("on since, today or a date", () => {
    const now = new Date(2026, 11, 9, 15, 0).getTime();
    expect(sinceLabel(new Date(2026, 11, 9, 9, 41).getTime(), now)).toBe("On since today, 9:41 AM.");
    expect(sinceLabel(new Date(2026, 11, 7, 21, 5).getTime(), now)).toBe("On since Dec 7, 9:05 PM.");
    expect(sinceLabel(null, now)).toBe("On.");
  });
  it("the badge sentence spells out the sum", () => {
    expect(badgeSentence(2, 1)).toBe("Needs you plus what is due today. Now 3: 2 need you, 1 is due today. Unread messages do not count.");
    expect(badgeSentence(1, 0)).toBe("Needs you plus what is due today. Now 1: 1 needs you, 0 are due today. Unread messages do not count.");
    expect(badgeSentence(null, null)).toBe("Needs you plus what is due today. Unread messages do not count.");
  });
});

describe("appBadge", () => {
  it("is needs.count plus due today (core's badgeCount), only once alerts are allowed and the owner's switch is on", () => {
    expect(appBadge({ needs: 2, dueToday: 1, on: true, permission: "granted" })).toBe(3);
    expect(appBadge({ needs: 2, dueToday: 1, on: false, permission: "granted" })).toBe(0);
    expect(appBadge({ needs: 2, dueToday: 1, on: true, permission: "default" })).toBe(0);
    expect(appBadge({ needs: 2, dueToday: 1, on: true, permission: "denied" })).toBe(0);
    expect(appBadge({ needs: 0, dueToday: 0, on: true, permission: "granted" })).toBe(0);
  });
});
