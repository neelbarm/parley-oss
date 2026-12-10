/**
 * Ownership: The one notification planner (`packages/core/src/alerts.ts`).
 * Pure: event plus settings in, `{mac, push, reason}` out, following one event table. Quiet
 * hours (default 22:00-07:00 New York, DST-correct through `isInQuietHours`) hold everything except
 * a due item the owner timed personally (`held: true`: nothing now; the server sends one push when they end,
 * `quietHoursEndAfter`); Jobs, desk posts, asides, map/board/list batches and proposals never plan
 * anything. Also here: the badge sum, the web-push payload (names only unless previews are on), the
 * push-service endpoint allowlist and the subscription key shapes, and the Mac's local coalescing.
 * No storage, no clock reads, no Node or browser APIs.
 */

import { PARTICIPANT_DEFAULTS, type ParticipantHandle } from "./constants";
import { getNewYorkTimeParts } from "./hostEngine";
import { stripControlAndBidiChars, stripMarkdownForPreview } from "./text";
import { DEFAULT_QUIET_HOURS, isInQuietHours, nyDayKeyOf, nyWallToMs, shiftDayKey, type QuietHours } from "./today";

// ---------------------------------------------------------------------------------------------
// Events and the plan.
// ---------------------------------------------------------------------------------------------

/** Where a Needs-you row comes from (core `NeedsKind`). */
export type AlertNeedsSource = "action" | "connection_call" | "question" | "suggestion" | "proposal" | "loose" | "flag";

export type AlertEvent =
  /** A message landed in a room. `author: "owner"` plans nothing. */
  | {
      kind: "message";
      author: string;
      /** The message @mentions the owner. */
      mentionsOwner: boolean;
      /** It replies to one of the owner's messages. */
      repliesToOwner: boolean;
      /** It is a question card (`questionId`). */
      isQuestion: boolean;
      /** It was posted in the Jobs desk's room: "anything from Jobs". */
      fromJobs?: boolean;
      /** An aside: never alerts, on any device, with any setting. */
      aside?: boolean;
    }
  /** A new row in Needs you. */
  | { kind: "needs"; source: AlertNeedsSource }
  /** A due item with a time, 15 minutes before it (or now, if it was filed under 15 minutes ahead). */
  | { kind: "due"; filedBy: string }
  /** The Today keeper's rundown. */
  | { kind: "rundown"; author: string }
  /** A map, board or list batch landed. Playground shows it. */
  | { kind: "live_batch"; artifactKind: "map" | "board" | "list" }
  /** A proposal landed on an object or a text file. Playground shows it. */
  | { kind: "proposal" }
  /** A desk post. Never notifies. */
  | { kind: "desk_post"; desk: "growth" | "news" | "jobs" }
  /** Anything else from Jobs (a listing). Never notifies. */
  | { kind: "jobs" };

export type AlertSettings = {
  now: number;
  /** The owner's quiet hours; absent or null means the default 22:00-07:00 New York. */
  quietHours?: QuietHours | null | undefined;
};

/** `alert`: a banner with sound; `grouped`: one banner per room for a run; `silent`: in the list, no sound. */
export type MacAlertMode = "alert" | "grouped" | "silent" | "none";
export type PushMode = "send" | "none";

export type AlertReason =
  | "mention"
  | "reply"
  | "question"
  | "agent_message"
  | "needs"
  | "due"
  | "rundown"
  | "own_message"
  | "aside"
  | "jobs"
  | "desk"
  | "live_batch"
  | "proposal"
  | "playground";

/**
 * `held`: quiet hours hold it. `mac` and `push` are then `none` and `reason` is still the event's own
 * reason, so a client can show it when they end. The server sends one push at the end of quiet hours
 * for what it held (`quietHoursEndAfter`); the Mac decides its own.
 */
export type AlertDecision = { mac: MacAlertMode; push: PushMode; reason: AlertReason; held: boolean };

const NONE = (reason: AlertReason): AlertDecision => ({ mac: "none", push: "none", reason, held: false });
const plan = (mac: MacAlertMode, push: PushMode, reason: AlertReason): AlertDecision => ({ mac, push, reason, held: false });

/** What the event would do with no quiet hours. */
function basePlan(event: AlertEvent): AlertDecision {
  switch (event.kind) {
    case "jobs":
      return NONE("jobs");
    case "desk_post":
      return NONE(event.desk === "jobs" ? "jobs" : "desk");
    case "live_batch":
      return NONE("live_batch");
    case "proposal":
      return NONE("proposal");
    case "needs":
      // A proposal or loose nodes come from a batch or a proposal landing: Playground shows them.
      if (event.source === "proposal" || event.source === "loose") return NONE("playground");
      return plan("alert", "send", "needs");
    case "due":
      return plan("alert", "send", "due");
    case "rundown":
      if (event.author === "owner") return NONE("own_message");
      return plan("silent", "send", "rundown");
    case "message": {
      if (event.author === "owner") return NONE("own_message");
      if (event.aside === true) return NONE("aside");
      if (event.fromJobs === true) return NONE("jobs");
      if (event.isQuestion) return plan("alert", "send", "question");
      if (event.mentionsOwner) return plan("alert", "send", "mention");
      if (event.repliesToOwner) return plan("alert", "send", "reply");
      return plan("grouped", "none", "agent_message");
    }
  }
}

/**
 * The plan for one event. The never rules win over everything; then quiet
 * hours hold whatever is left (`held: true`, Mac none, push none, the reason kept), except a due item
 * the owner filed personally.
 */
export function planNotification(event: AlertEvent, settings: AlertSettings): AlertDecision {
  const base = basePlan(event);
  if (base.mac === "none" && base.push === "none") return base;
  const timedByHim = event.kind === "due" && event.filedBy === "owner";
  if (!timedByHim && isInQuietHours(settings.now, settings.quietHours ?? DEFAULT_QUIET_HOURS)) {
    return { mac: "none", push: "none", reason: base.reason, held: true };
  }
  return base;
}

/**
 * When the quiet hours `now` falls in end: the next instant whose New York wall clock reads
 * `endMin`, DST-correct (an end the clock skips is the next minute that exists). `null` when `now`
 * is not in quiet hours.
 */
export function quietHoursEndAfter(now: number, quiet: QuietHours | null | undefined = DEFAULT_QUIET_HOURS): number | null {
  const q = quiet ?? DEFAULT_QUIET_HOURS;
  if (!isInQuietHours(now, q)) return null;
  const today = nyDayKeyOf(now);
  for (const day of [today, shiftDayKey(today, 1)]) {
    for (let min = q.endMin; min < 24 * 60 && min <= q.endMin + 60; min += 1) {
      const t = nyWallToMs(day, Math.floor(min / 60), min % 60);
      if (t === null) continue;
      if (t > now) return t;
      break;
    }
  }
  return null;
}

/** The event for a message, from fields both clients and the server already hold. */
export function messageAlertEvent(
  message: {
    author: string;
    mentions: readonly string[];
    questionId?: string | null | undefined;
    topic?: string | null | undefined;
    /** It is an aside (never alerts). */
    aside?: boolean | null | undefined;
  },
  context: {
    /** Author of the message it replies to, when it replies to one. */
    replyToAuthor?: string | null | undefined;
    /** It is the Today keeper's `topic: "rundown"` post in Main. */
    isTodayRundown?: boolean;
    /** It was posted in the Jobs desk's room. */
    fromJobs?: boolean;
  },
): AlertEvent {
  if (message.aside === true) {
    return { kind: "message", author: message.author, mentionsOwner: false, repliesToOwner: false, isQuestion: false, aside: true };
  }
  if (context.isTodayRundown === true && message.topic === "rundown") {
    return { kind: "rundown", author: message.author };
  }
  return {
    kind: "message",
    author: message.author,
    mentionsOwner: message.mentions.includes("owner"),
    repliesToOwner: context.replyToAuthor === "owner",
    isQuestion: typeof message.questionId === "string" && message.questionId.length > 0,
    fromJobs: context.fromJobs === true,
  };
}

/** A quiet-hours setting: whole minutes of the New York day, 0-1439. Equal start and end means none. */
export function checkQuietHours(q: { startMin: number; endMin: number }): string | null {
  for (const n of [q.startMin, q.endMin]) {
    if (!Number.isInteger(n) || n < 0 || n > 1439) return "Quiet hours are whole minutes from 0 to 1439.";
  }
  return null;
}

/** Badge = `needs.count` + open items due today (`today.summary`: `needs.count + due.open`). */
export function badgeCount(input: { needs: number; dueToday: number }): number {
  const n = (x: number) => (Number.isFinite(x) && x > 0 ? Math.floor(x) : 0);
  return n(input.needs) + n(input.dueToday);
}

// ---------------------------------------------------------------------------------------------
// The web-push payload.
// ---------------------------------------------------------------------------------------------

export const PUSH_PAYLOAD_LIMITS = {
  /** The JSON payload, in UTF-8 bytes; one aes128gcm record of 4096 holds it with room to spare. */
  payloadBytes: 1024,
  /** The preview part of the body, in UTF-8 bytes. */
  previewBytes: 400,
  /** A room name, in UTF-8 bytes. */
  roomBytes: 120,
} as const;

/** Why the phone lit up: the planner's reason for what pushes, or `held` for the end of quiet hours. */
export type PushReason = "mention" | "reply" | "question" | "needs" | "rundown" | "due" | "held" | "test";

/**
 * What the service worker's `push` event receives. `reason` says why; the ids say where a tap opens
 * (the room at that message, Needs you in that room, or the to-do). No text beyond `body`.
 */
export type PushPayload = {
  title: "Parley";
  body: string;
  reason: PushReason;
  roomId?: string;
  messageId?: string;
  itemId?: string;
};

export type PushPayloadInput =
  | {
      reason: "mention" | "reply" | "question" | "needs" | "rundown";
      agent: string;
      roomName: string | null;
      text?: string | null;
      previews: boolean;
      roomId?: string;
      messageId?: string;
    }
  | { reason: "due"; dueAt: number; text?: string | null; previews: boolean; itemId?: string }
  | { reason: "held"; count: number }
  | { reason: "test" };

const encoder = new TextEncoder();

/** Cuts `s` to at most `maxBytes` UTF-8 bytes on a code point, adding an ellipsis when cut. */
function clipUtf8(s: string, maxBytes: number): string {
  if (encoder.encode(s).length <= maxBytes) return s;
  const budget = maxBytes - encoder.encode("…").length;
  let out = "";
  let used = 0;
  for (const ch of s) {
    const size = encoder.encode(ch).length;
    if (used + size > budget) break;
    out += ch;
    used += size;
  }
  return `${out.trimEnd()}…`;
}

function plainLine(text: string, maxBytes: number): string {
  return clipUtf8(stripMarkdownForPreview(text), maxBytes);
}

// ---------------------------------------------------------------------------------------------
// The shared words. The push body and the Mac banner both call these, so the two
// devices cannot drift: the push adds " in <Room>", the Mac puts the room in the title and ends the
// sentence with a full stop. Needs you and due items read differently on each device by design.
// ---------------------------------------------------------------------------------------------

/** An agent's display name ("Muse"); a handle Parley does not know reads "An agent". */
export function alertName(handle: string): string {
  const known = (PARTICIPANT_DEFAULTS as Record<string, { displayName: string } | undefined>)[handle];
  return known?.displayName ?? "An agent";
}

/** Why it alerted, one sentence without a full stop: "Muse mentioned you", "Instinct's rundown is in". */
export function alertSentence(reason: "mention" | "reply" | "question" | "rundown", who: string): string {
  switch (reason) {
    case "mention":
      return `${who} mentioned you`;
    case "reply":
      return `${who} answered you`;
    case "question":
      return `${who} asks you a question`;
    case "rundown":
      return `${who}'s rundown is in`;
  }
}

/** A clock on the New York day, ASCII: "10:00 AM". */
export function alertClock(ms: number): string {
  const p = getNewYorkTimeParts(ms);
  const h12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  return `${h12}:${String(p.minute).padStart(2, "0")} ${p.hour < 12 ? "AM" : "PM"}`;
}

/** The name the apps show for a room in an alert: Main is "Main" (its row says "Parley"). */
export function alertRoomLabel(room: { slug: string; name: string } | null | undefined): string | null {
  if (!room) return null;
  return room.slug === "main" ? "Main" : room.name;
}

/**
 * An approval waiting on the owner, as the Mac says it (the Mac table): "Muse is waiting for your approval in Health",
 * without a full stop. The Mac says it for the open room and for every other room alike (MAC13). The push says "needs your word"
 * (`buildPushPayload`); the two differ by design.
 */
export function approvalAlertSentence(who: string, room: string): string {
  return `${who} is waiting for your approval in ${room}`;
}

/** What quiet hours held, said once when they end. */
export function heldAlertsSentence(count: number): string {
  const n = Math.max(0, Math.floor(count));
  return `${n} ${n === 1 ? "alert" : "alerts"} came in during quiet hours`;
}

/**
 * `{title: "Parley", body, reason}`: one sentence per event, names only. Message (or
 * due-item) text goes in only when `previews` is on, after a colon, as one plain line without
 * markdown or control characters, capped in bytes.
 */
export function buildPushPayload(input: PushPayloadInput): PushPayload {
  if (input.reason === "test") return { title: "Parley", body: "Test alert: this is Parley checking this iPhone", reason: "test" };
  if (input.reason === "held") {
    return { title: "Parley", body: heldAlertsSentence(input.count), reason: "held" };
  }
  let lead: string;
  const ids: Pick<PushPayload, "roomId" | "messageId" | "itemId"> = {};
  if (input.reason === "due") {
    lead = `A to-do is due at ${alertClock(input.dueAt)}`;
    if (input.itemId !== undefined) ids.itemId = input.itemId;
  } else {
    const roomPlain = input.roomName ? plainLine(input.roomName, PUSH_PAYLOAD_LIMITS.roomBytes) : "";
    const room = roomPlain.length > 0 ? roomPlain : "Parley";
    const who = alertName(input.agent);
    lead = input.reason === "needs" ? `${who} needs your word in ${room}` : input.reason === "rundown" ? alertSentence("rundown", who) : `${alertSentence(input.reason, who)} in ${room}`;
    if (input.roomId !== undefined) ids.roomId = input.roomId;
    if (input.messageId !== undefined) ids.messageId = input.messageId;
  }
  const preview = input.previews && input.text ? plainLine(input.text, PUSH_PAYLOAD_LIMITS.previewBytes) : "";
  return { title: "Parley", body: preview.length > 0 ? `${lead}: ${preview}` : lead, reason: input.reason, ...ids };
}

// ---------------------------------------------------------------------------------------------
// Approvals in any room (MAC13): the rows `today.get` returns so the Mac can alert one waiting in a room the owner is not in.
// ---------------------------------------------------------------------------------------------

export const APPROVAL_ALERT_LIMITS = {
  /** At most this many rows, newest first: a new approval is always among them. */
  rows: 20,
  /** A title (Parley's sentence for the request) is cut to this many characters. */
  titleChars: 120,
} as const;

/** One approval waiting on the owner: the action's id, its room, who asks, and Parley's short sentence for the request. */
export type ApprovalAlertRow<RoomId extends string = string, Agent extends string = string> = {
  id: string;
  roomId: RoomId;
  agent: Agent;
  title: string;
  createdAt: number;
};

/** The shape of a Needs-you row this reads (`convex/needs.ts` `NeedsRow`). */
type NeedsRowLike<RoomId extends string, Agent extends string> = {
  kind: string;
  roomId: RoomId | null;
  agent: Agent;
  sentence: string;
  createdAt: number;
  target: { type: string; actionId?: string };
};

/**
 * The approvals among Needs-you rows: pending actions and connection calls with a room, never the owner's own (the owner's ask of an agent waits on
 * the agent, not on the owner). Newest first, at most `APPROVAL_ALERT_LIMITS.rows`, each title one plain line cut on a code point.
 */
export function pickApprovalAlerts<RoomId extends string, Agent extends string>(
  rows: readonly NeedsRowLike<RoomId, Agent>[],
): ApprovalAlertRow<RoomId, Agent>[] {
  const out: ApprovalAlertRow<RoomId, Agent>[] = [];
  for (const r of rows) {
    if (r.kind !== "action" && r.kind !== "connection_call") continue;
    if (r.agent === "owner" || r.roomId === null || r.target.type !== "action" || typeof r.target.actionId !== "string") continue;
    out.push({ id: r.target.actionId, roomId: r.roomId, agent: r.agent, title: clipChars(oneLine(r.sentence), APPROVAL_ALERT_LIMITS.titleChars), createdAt: r.createdAt });
  }
  return out.sort((a, b) => b.createdAt - a.createdAt).slice(0, APPROVAL_ALERT_LIMITS.rows);
}

function oneLine(s: string): string {
  return stripControlAndBidiChars(s.replace(/\s+/g, " ")).replace(/\s+/g, " ").trim();
}

function clipChars(s: string, max: number): string {
  const chars = Array.from(s);
  if (chars.length <= max) return s;
  return `${chars.slice(0, max - 1).join("").trimEnd()}…`;
}

// ---------------------------------------------------------------------------------------------
// The Mac's local alerts: a burst becomes one summary (moved from apps/mac alertPlan; MAC11 swaps).
// ---------------------------------------------------------------------------------------------

export type LocalAlertInput = { author: ParticipantHandle; text: string; roomName?: string };
export type LocalAlert = { title: string; body: string };

/** More than this many new messages at once (e.g. after reconnecting) become one summary. */
export const LOCAL_ALERT_COALESCE_ABOVE = 2;
const LOCAL_PREVIEW_CHARS = 140;

export function buildLocalAlerts(fresh: readonly LocalAlertInput[], showPreviews: boolean): LocalAlert[] {
  if (fresh.length === 0) return [];
  if (fresh.length > LOCAL_ALERT_COALESCE_ABOVE) {
    const roomNames = new Set(fresh.map((m) => m.roomName).filter((n): n is string => Boolean(n)));
    const title = roomNames.size === 1 ? Array.from(roomNames)[0]! : "Parley";
    return [{ title, body: `${fresh.length} new messages` }];
  }
  return fresh.map((m) => {
    const speaker = PARTICIPANT_DEFAULTS[m.author].displayName;
    const preview = showPreviews ? stripMarkdownForPreview(m.text).slice(0, LOCAL_PREVIEW_CHARS).trim() : "";
    if (m.roomName) return { title: m.roomName, body: preview ? `${speaker}: ${preview}` : `${speaker}: New message` };
    return { title: speaker, body: preview || "New message" };
  });
}

// ---------------------------------------------------------------------------------------------
// Push subscriptions: the endpoint allowlist (T11) and key shapes.
// ---------------------------------------------------------------------------------------------

/** Exact hosts, and `*.` suffixes (one or more labels before the suffix). */
export const PUSH_ENDPOINT_HOSTS = {
  exact: ["fcm.googleapis.com", "updates.push.services.mozilla.com"],
  wildcard: ["push.apple.com", "notify.windows.com"],
} as const;

export const PUSH_ENDPOINT_MAX_CHARS = 1024;

export type PushEndpointCheck = { ok: true; origin: string } | { ok: false; reason: string };

/** An `https` endpoint on an allowlisted push service: no credentials, no port, no look-alike. */
export function checkPushEndpoint(endpoint: string): PushEndpointCheck {
  if (typeof endpoint !== "string" || endpoint.length === 0 || endpoint.length > PUSH_ENDPOINT_MAX_CHARS) {
    return { ok: false, reason: "The push endpoint is missing or too long." };
  }
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return { ok: false, reason: "The push endpoint is not a URL." };
  }
  if (url.protocol !== "https:") return { ok: false, reason: "The push endpoint must use https." };
  if (url.username !== "" || url.password !== "") return { ok: false, reason: "The push endpoint must not carry credentials." };
  if (url.port !== "") return { ok: false, reason: "The push endpoint must use the default port." };
  const host = url.hostname.toLowerCase();
  const allowed =
    (PUSH_ENDPOINT_HOSTS.exact as readonly string[]).includes(host) ||
    PUSH_ENDPOINT_HOSTS.wildcard.some((suffix) => {
      if (!host.endsWith(`.${suffix}`)) return false;
      const label = host.slice(0, host.length - suffix.length - 1);
      return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(label);
    });
  if (!allowed) return { ok: false, reason: "That push service is not allowed." };
  return { ok: true, origin: url.origin };
}

const B64URL_RE = /^[A-Za-z0-9_-]+={0,2}$/;
const B64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** Decodes unpadded or padded base64url; `null` when it is not base64url. */
export function decodeBase64Url(s: string): Uint8Array | null {
  if (!B64URL_RE.test(s)) return null;
  const body = s.replace(/=+$/, "");
  if (body.length % 4 === 1) return null;
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const ch of body) {
    acc = (acc << 6) | B64URL_ALPHABET.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

/** `p256dh` is an uncompressed P-256 point (65 bytes, 0x04 first); `auth` is 16 bytes. */
export function checkPushKeys(keys: { p256dh: string; auth: string }): string | null {
  if (typeof keys.p256dh !== "string" || keys.p256dh.length > 128) return "The p256dh key is not valid.";
  if (typeof keys.auth !== "string" || keys.auth.length > 64) return "The auth secret is not valid.";
  const p = decodeBase64Url(keys.p256dh);
  if (!p || p.length !== 65 || p[0] !== 0x04) return "The p256dh key is not an uncompressed P-256 point.";
  const a = decodeBase64Url(keys.auth);
  if (!a || a.length !== 16) return "The auth secret must be 16 bytes.";
  return null;
}

/** A push service's answer: 2xx sent; 404 or 410 the subscription is gone; anything else a failure. */
export function classifyPushResponse(status: number): "ok" | "gone" | "fail" {
  if (status >= 200 && status < 300) return "ok";
  if (status === 404 || status === 410) return "gone";
  return "fail";
}
