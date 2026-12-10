// Ownership: Settings, Alerts on the iPhone web app: which of the states shows, its small sentences, and the
// Home Screen badge number. Pure, so the six states and the badge rule are tested without a screen.
import { badgeCount } from "@parley/core";
import type { PushEnv, PushPermission } from "./push.shared";

/** What only this device knows about alerts (device storage, never the server). Cleared on sign-out (`AppMode.signedOut`). */
export const STORE_KEYS = { since: "parley.push.since", undelivered: "parley.push.undelivered", badgeOff: "parley.badge.off" } as const;

export type AlertsKind = "revoked" | "install" | "unsupported" | "denied" | "undelivered" | "on" | "ask";

/**
 * Order matters. Revoked wins over everything (the device is signed out). Then the Home Screen: iOS gives a Safari tab no push at
 * all, so the cure is the install steps, not "unsupported". Then what iOS itself says, then the O1 fallback (a test push that never
 * arrived), then on and ask. Allowed in iOS but not subscribed here is "ask": Turn on alerts subscribes without a prompt.
 * The fallback shows only while subscribed (WEB12 review): once the subscription is gone (the push service said 410 and the server
 * dropped it, or the owner turned it off) its Test again can only fail, so the owner gets Turn on alerts instead of a dead end.
 */
export function alertsKind(i: { revokedAt: number | null; undelivered: boolean; subscribed: boolean; env: PushEnv }): AlertsKind {
  if (i.revokedAt !== null) return "revoked";
  if (!i.env.standalone) return "install";
  if (!i.env.supported) return "unsupported";
  if (i.env.permission === "denied") return "denied";
  if (i.undelivered && i.subscribed) return "undelivered";
  if (i.env.permission === "granted" && i.subscribed) return "on";
  return "ask";
}

/** Minutes of the day as "10:00 PM". */
export function clockLabel(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  const h24 = Math.floor(m / 60);
  const h = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h}:${String(m % 60).padStart(2, "0")} ${h24 < 12 ? "AM" : "PM"}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "On since today, 9:41 AM." in the owner's device's time zone; "On." when this device does not know when. */
export function sinceLabel(at: number | null, now: number): string {
  if (at === null) return "On.";
  const d = new Date(at);
  const n = new Date(now);
  const clock = clockLabel(d.getHours() * 60 + d.getMinutes());
  const same = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  return `On since ${same ? "today" : `${MONTHS[d.getMonth()]} ${d.getDate()}`}, ${clock}.`;
}

/** The fine print under "Count on the Home Screen icon": the sum in words once the numbers are known. */
export function badgeSentence(needs: number | null, dueToday: number | null): string {
  const lead = "Needs you plus what is due today.";
  const tail = "Unread messages do not count.";
  if (needs === null || dueToday === null) return `${lead} ${tail}`;
  const total = badgeCount({ needs, dueToday });
  return `${lead} Now ${total}: ${needs} ${needs === 1 ? "needs" : "need"} you, ${dueToday} ${dueToday === 1 ? "is" : "are"} due today. ${tail}`;
}

/**
 * The number on the Home Screen icon: `needs.count` + due today (`today.summary`), via core's `badgeCount`. 0 clears it. iOS only
 * draws a badge once notifications are allowed, so before that it is 0 and nothing is set.
 */
export function appBadge(i: { needs: number; dueToday: number; on: boolean; permission: PushPermission }): number {
  if (!i.on || i.permission !== "granted") return 0;
  return badgeCount({ needs: i.needs, dueToday: i.dueToday });
}
