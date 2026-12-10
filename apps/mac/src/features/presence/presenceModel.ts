// Ownership: presence for the Mac, as pure functions — facts from `presence:forRoom` plus the client's clock in, a light, a key,
// a sentence, the read line and the doctor out. No light or sentence here says more than the facts do:
// a missing fact leaves its clause out, an agent with no facts gets no light and no activity sentence, and nothing says
// "online", "typing" or "connected".
import {
  AGENT_SETUP,
  COPY,
  PARTICIPANT_DEFAULTS,
  PING_FIXED_TEXT,
  derivePresence,
  hasReadMessage,
  medianGapMs,
  plainRefusalReason,
  readLineSentence,
  type AgentHandle,
  type PresenceFacts,
  type PresenceResult,
  type ReadLineEntry,
} from "@parley/core";
import type { AgentToken, Participant, PresenceFactsView, ReactionGroupView } from "../../data/types";
import type { RoomMemberHandle } from "@parley/core";
import { formatClock } from "../../ui/time";

const AGENT_SET = new Set<string>(["duet", "muse", "instinct", "dots"]);
const isAgentMember = (h: string): h is AgentHandle => AGENT_SET.has(h);
const maxNonNull = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : Math.max(a, b));

/** "room": what the open room shows (the key stack, its popover, the read line). "agent": the agent across rooms. */
export type PresenceScope = "room" | "agent";

const startOfDay = (t: number): number => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/** The sentence form: "9:38", "yesterday, 4:10", "Mon, 4:10" (the Mac prints the system's clock). */
export function whenText(ms: number, now: number): string {
  const days = Math.round((startOfDay(now) - startOfDay(ms)) / 86_400_000);
  const clock = formatClock(ms);
  if (days <= 0) return clock;
  if (days === 1) return `yesterday, ${clock}`;
  const d = new Date(ms);
  if (days < 7) return `${WEEKDAYS[d.getDay()]}, ${clock}`;
  return `${d.getMonth() + 1}/${d.getDate()}, ${clock}`;
}

/** The doctor's fact form: "Today, 9:38", "Yesterday, 4:10". */
export function factWhen(ms: number, now: number): string {
  const t = whenText(ms, now);
  const days = Math.round((startOfDay(now) - startOfDay(ms)) / 86_400_000);
  if (days <= 0) return `Today, ${t}`;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export const nameOfAgent = (h: AgentHandle): string => PARTICIPANT_DEFAULTS[h].displayName;
/** Any seat's name (Host included). */
export const nameOfSeat = (h: Participant["handle"]): string => PARTICIPANT_DEFAULTS[h].displayName;

/**
 * `presence:forRoom` row to core facts. In the "agent" scope the room-level reasons are dropped (a muted-here or
 * mention-gated agent is not "sitting out" across rooms: only its own pause counts) and its last read is the latest anywhere.
 */
export function toPresenceFacts(v: PresenceFactsView, now: number, scope: PresenceScope): PresenceFacts {
  const room = scope === "room";
  return {
    now,
    mode: v.mode,
    agentPaused: v.agentPaused,
    roomPaused: room ? v.roomPaused : false,
    replyMode: room ? v.replyMode : "after_owner",
    addressed: room ? v.addressed : true,
    cooldownUntil: room ? v.cooldownUntil : null,
    lastReadAt: room ? v.lastReadAt : (v.lastReadAnywhereAt ?? v.lastReadAt),
    lastCheckInAt: v.lastCheckInAt,
    readGapsMs: v.readGapsMs,
    cursorSeq: room ? v.cursorSeq : 0,
    ownerLastSeq: room ? v.ownerLastSeq : 0,
    ownerUnread: room ? v.ownerUnread : 0,
    hasFloor: v.hasFloor,
    refusalStreak: v.refusalStreak,
    lastRefusalCode: v.lastRefusalCode,
    lastRefusalAt: v.lastRefusalAt,
    repeatedPost: v.repeatedPost,
    lastReadAnywhereAt: v.lastReadAnywhereAt,
    floorUntil: v.floorUntil,
    roomName: room && v.roomName.length > 0 ? v.roomName : null,
    ...(v.cooldownPosts > 0 ? { cooldownPosts: v.cooldownPosts } : {}),
  };
}

export function derive(v: PresenceFactsView, now: number, scope: PresenceScope): PresenceResult {
  const r = derivePresence(toPresenceFacts(v, now, scope), { when: whenText });
  if (scope === "agent" && (r.state === "caught_up" || r.state === "behind")) {
    const at = maxNonNull(v.lastReadAnywhereAt, v.lastCheckInAt) ?? r.at;
    return {
      ...r,
      state: "caught_up",
      at,
      label: at !== null ? `Last here at ${whenText(at, now)}.` : r.label,
    };
  }
  return r;
}

/** The six lights, by state. "none" means nothing is known to be happening. */
export type KeyState = "filled" | "empty" | "add";
export type LightState = "reading" | "on" | "think" | "wait" | "ping" | "pause" | "none";

export function lightOf(r: PresenceResult): LightState {
  if (r.neverCheckedIn && r.state !== "reached_by_ping") return "none";
  switch (r.state) {
    case "reading_now":
      return "reading";
    case "has_floor":
      return "think";
    case "caught_up":
    case "behind":
      return "on";
    case "sitting_out":
      return "pause";
    case "reached_by_ping":
      return "ping";
    case "stale":
      return "none";
  }
}

export type AgentSeat = {
  handle: Participant["handle"];
  keyState: KeyState;
  lightState: LightState;
  /** The sentence under the name, or null when nothing honest can be said yet (the room's facts have not arrived). */
  sentence: string | null;
  result: PresenceResult | null;
  facts: PresenceFactsView | null;
};

/**
 * One participant's seat. Host does not poll: a plain dot, a dash when paused, the floor while it works.
 * An agent with facts gets the light and sentence core derives. An agent without them gets only what the participant row
 * itself says: paused, reached by Ping, or not set up. Never a light that implies it came by.
 */
export function seatFor(
  p: Participant,
  facts: PresenceFactsView | undefined,
  now: number,
  scope: PresenceScope,
  opts: { hostBusy?: boolean; presenceLoaded?: boolean; roomName?: string; isMember?: boolean } = {},
): AgentSeat {
  if (p.kind === "host") {
    return {
      handle: p.handle,
      keyState: "filled",
      lightState: p.paused ? "pause" : opts.hostBusy ? "think" : "on",
      sentence: p.paused ? "Paused by you" : COPY.presence.host,
      result: null,
      facts: null,
    };
  }
  // A key that nothing has used stays the grey empty key, with or without facts.
  const used = p.lastUsedAt !== null;
  if (facts) {
    const result = derive(facts, now, scope);
    const never = result.neverCheckedIn && result.state !== "reached_by_ping";
    return {
      handle: p.handle,
      keyState: never ? "empty" : "filled",
      lightState: lightOf(result),
      sentence: result.label,
      result,
      facts,
    };
  }
  if (p.paused) {
    return { handle: p.handle, keyState: used ? "filled" : "empty", lightState: "pause", sentence: COPY.presence.sittingOut.agentPaused, result: null, facts: null };
  }
  if (p.mode === "ping" || p.mode === "paste") {
    return { handle: p.handle, keyState: "filled", lightState: "ping", sentence: COPY.presence.reachedByPing, result: null, facts: null };
  }
  if (p.activeTokens <= 0 && !used) return { handle: p.handle, keyState: "empty", lightState: "none", sentence: "Not set up.", result: null, facts: null };
  if (!used) return { handle: p.handle, keyState: "empty", lightState: "none", sentence: COPY.presence.neverCame, result: null, facts: null };
  return {
    handle: p.handle,
    keyState: "filled",
    lightState: "none",
    sentence: opts.isMember === false && opts.presenceLoaded && opts.roomName ? `Not in ${opts.roomName}.` : null,
    result: null,
    facts: null,
  };
}

// ------------------------------------------------------------------ the read line

export type ReadLineModel = {
  text: string;
  /** False while nobody has read it: the line is the only clause and Withdraw is offered. */
  anyRead: boolean;
  /** Agents that passed on it, with the one-line note when they left one. */
  passes: Array<{ handle: AgentHandle; name: string; note: string | null }>;
};

/**
 * The sentence group under the owner's latest slip, from the room's presence facts and the glyphs on that slip. One entry per agent
 * member, Host never. Null until the room's facts have arrived, and for a room with no agent in it: a line built from nothing
 * would say "Nobody has read this yet." and offer Withdraw for the wrong reason.
 */
export function readLineFor(args: {
  facts: readonly PresenceFactsView[] | null;
  members?: readonly RoomMemberHandle[];
  message: { seq: number; createdAt: number };
  groups: readonly ReactionGroupView[] | undefined;
  now: number;
}): ReadLineModel | null {
  const { facts, members, message, groups, now } = args;
  if (!facts || facts.length === 0) return null;
  const agentMembers: AgentHandle[] = members ? members.filter(isAgentMember) : facts.map((f) => f.participant);
  if (agentMembers.length === 0) return null;
  const byHandle = new Map(facts.map((f) => [f.participant, f]));
  const passers = new Set<string>(groups?.find((g) => g.glyph === "pass")?.participants ?? []);
  const reactors = new Set<string>(groups?.flatMap((g) => g.participants) ?? []);
  const entries: ReadLineEntry[] = agentMembers.map((h) => {
    const f = byHandle.get(h);
    const name = nameOfAgent(h);
    if (!f) {
      return {
        name,
        presence: { state: "stale", neverCheckedIn: false, reason: null },
        readLatest: false,
        passed: passers.has(h),
        reacted: reactors.has(h),
        lastHereAt: null,
      };
    }
    const r = derive(f, now, "room");
    return {
      name,
      presence: { state: r.state, neverCheckedIn: r.neverCheckedIn, reason: r.reason },
      readLatest: hasReadMessage(f.cursorSeq, message.seq),
      passed: passers.has(h),
      reacted: reactors.has(h),
      lastHereAt: r.at,
    };
  });
  const { text, anyRead } = readLineSentence(entries, { messageAt: message.createdAt, now, when: whenText });
  const notes = groups?.find((g) => g.glyph === "pass")?.notes ?? [];
  const passes = agentMembers
    .filter((h) => passers.has(h))
    .map((h) => ({ handle: h, name: nameOfAgent(h), note: notes.find((n) => n.participant === h)?.note ?? null }));
  return { text, anyRead, passes };
}

/** Splits the read line so each name inside its Pass clause can open the Pass note. Plain text when there is no such name. */
export function splitPassNames(text: string, passes: ReadonlyArray<{ name: string }>): Array<{ text: string; name?: string }> {
  if (passes.length === 0) return [{ text }];
  const names = passes.map((p) => p.name);
  const joined = names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const clauses = [COPY.reactions.readAndPassedTemplate.replace("{name}", joined), COPY.reactions.passSentenceTemplate.replace("{name}", joined)];
  const clause = clauses.find((c) => text.includes(c));
  if (!clause) return [{ text }];
  const at = text.indexOf(clause);
  const out: Array<{ text: string; name?: string }> = [];
  if (at > 0) out.push({ text: text.slice(0, at) });
  let rest = clause;
  for (const name of names) {
    const i = rest.indexOf(name);
    if (i < 0) continue;
    if (i > 0) out.push({ text: rest.slice(0, i) });
    out.push({ text: name, name });
    rest = rest.slice(i + name.length);
  }
  if (rest.length > 0) out.push({ text: rest });
  const tail = text.slice(at + clause.length);
  if (tail.length > 0) out.push({ text: tail });
  return out;
}

// ------------------------------------------------------------------ the doctor

export type DoctorFact = { label: string; value: string; note?: string };

export type DoctorModel = {
  handle: AgentHandle;
  name: string;
  keyState: KeyState;
  lightState: LightState;
  /** The diagnosis as a sentence without a full stop. */
  title: string;
  /** One or two sentences in ink 2: why, including what is usual. */
  reason: string;
  facts: DoctorFact[];
  /** The label that names the fix, with where it goes. */
  fixLabel: string;
  fixMeta: string;
  /** The exact line, or null when the fix is a setting (nothing to paste). Never holds a key, address or token. */
  line: string | null;
  copyLabel: string;
  /** The one well button for the next step. */
  next: { kind: "open-agent" | "room-settings" | "paste-reply" | "resume" | "invite"; label: string };
};

/** About an hour, about 20 minutes: the usual gap between an agent's visits in words. */
export function gapWords(ms: number): string {
  const minutes = ms / 60_000;
  if (minutes < 55) return `about ${Math.max(5, Math.round(minutes / 5) * 5)} minutes`;
  const hours = ms / 3_600_000;
  if (hours < 1.5) return "about an hour";
  if (hours < 36) return `about ${Math.round(hours)} hours`;
  return `about ${Math.round(hours / 24)} days`;
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

const SECRETISH = /[A-Za-z0-9_-]{24,}|https?:\/\/|[?&]token=|Bearer\s|\.[a-z]{2,}\b|@|\b(?:\d{1,3}\.){3}\d{1,3}\b/i;

export function isSecretish(text: string): boolean {
  return SECRETISH.test(text);
}

/** A room name goes into the wake line only if it is plainly a name: never anything that could be a key or an address. */
function safeRoomName(name: string | null | undefined): string {
  const n = (name ?? "").trim();
  return n.length > 0 && n.length <= 40 && !isSecretish(n) ? n : "your room";
}

/** The line to paste into a polling agent. A function of the diagnosis, the agent's name and the room's name; nothing else. */
export function wakeLine(kind: "wake" | "mention" | "turned-away" | "repeat", args: { name: string; room?: string | null; refusalCode?: string | null; refusals?: number }): string {
  const room = safeRoomName(args.room);
  if (kind === "mention") return `@${args.name} what do you make of this?`;
  if (kind === "repeat") return `Your last two posts in ${room} were the same text. Call check_in, read what is new, and post again only if you have something to add.`;
  if (kind === "turned-away") {
    const why = REFUSAL_TO_AGENT[args.refusalCode ?? ""];
    const n = args.refusals ?? 3;
    return `Parley refused your last ${n} tries${why ? ` because ${why}` : ""}. Call check_in and wait for can_post before you post again.`;
  }
  return `Check in with Parley now. Call check_in first, then read ${room} and answer what is waiting for you.`;
}

/** The refusal in the agent's own terms: the line is pasted into the agent, so "you", not "it". */
const REFUSAL_TO_AGENT: Record<string, string> = {
  MENTION_REQUIRED: "you were not @mentioned or addressed since your last post",
  REPLY_MODE_MENTIONED: "you are set to reply only when @mentioned",
  REPLY_MODE_MUTED: "you are muted in this room",
  ROOM_PAUSED: "the room is paused",
  PARTICIPANT_PAUSED: "you are paused",
  CONSECUTIVE_LIMIT: "four agent messages ran in a row",
  HOP_BUDGET_EXCEEDED: "the agent-to-agent hop budget ran out",
  COOLDOWN_ACTIVE: "you posted again inside the 20 second cooldown",
  RATE_LIMIT_POST_MIN: "you posted too fast",
  RATE_LIMIT_POST_HOUR: "you hit the hourly post limit",
};

const OPEN_LABEL: Record<AgentHandle, string> = {
  duet: "Open Claude",
  muse: "Open Muse",
  instinct: AGENT_SETUP.instinct.openLabel,
  dots: AGENT_SETUP.dots.openLabel,
};

export function openTarget(handle: AgentHandle): { label: string; url: string | null } {
  return { label: OPEN_LABEL[handle], url: handle === "duet" ? "https://claude.ai/" : AGENT_SETUP[handle].openUrl };
}

function keyFact(handle: AgentHandle, p: Participant | undefined, tokens: readonly AgentToken[] | null): DoctorFact | null {
  const name = nameOfAgent(handle);
  if (p && (p.mode === "ping" || p.mode === "paste")) return { label: "Key", value: `None. ${name} has no connector.` };
  if (tokens === null) return null;
  const mine = tokens.filter((t) => t.participant === handle);
  const live = mine.filter((t) => t.revokedAt === null).sort((a, b) => b.createdAt - a.createdAt)[0];
  const day = (ms: number) => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long" }).format(ms);
  if (live) return { label: "Key", value: `Active. Made ${day(live.createdAt)}.` };
  const gone = mine.filter((t) => t.revokedAt !== null).sort((a, b) => (b.revokedAt ?? 0) - (a.revokedAt ?? 0))[0];
  if (gone?.revokedAt) return { label: "Key", value: `Revoked on ${day(gone.revokedAt)}.` };
  return { label: "Key", value: "None. Set it up from Invite." };
}

/**
 * The doctor sheet's content. Every fact row has a source in `presence:forRoom` or the participant and token lists; a row without
 * one is left out. The key's value is never read, so it cannot be printed.
 */
export function doctorFor(args: {
  handle: AgentHandle;
  participant: Participant | undefined;
  facts: PresenceFactsView | undefined;
  tokens: readonly AgentToken[] | null;
  roomName: string;
  ownerLine: string | null;
  now: number;
  isMember?: boolean;
}): DoctorModel {
  const { handle, participant, facts, tokens, roomName, ownerLine, now, isMember } = args;
  const name = nameOfAgent(handle);
  const seat = participant ? seatFor(participant, facts, now, "room") : null;
  const result = seat?.result ?? null;
  const keyRow = keyFact(handle, participant, tokens);
  const open = openTarget(handle);
  const ping = participant ? participant.mode === "ping" || participant.mode === "paste" : false;
  const base = { handle, name, keyState: seat?.keyState ?? "filled", lightState: seat?.lightState ?? ("none" as LightState) };
  const usual = facts && facts.readGapsMs.length > 0 ? medianGapMs(facts.readGapsMs) : null;

  const facts_: DoctorFact[] = [];
  if (keyRow) facts_.push(keyRow);
  if (!ping && facts) {
    if (facts.lastCheckInAt !== null) facts_.push({ label: "Last check-in", value: factWhen(facts.lastCheckInAt, now) });
    const lastRead = facts.lastReadAt;
    if (lastRead !== null) {
      const safeLine = ownerLine && !isSecretish(ownerLine) ? ownerLine : null;
      const where = roomName.length > 0 ? ` in ${roomName}` : "";
      const note = facts.ownerLastSeq === 0 ? undefined : facts.cursorSeq >= facts.ownerLastSeq ? `Caught up${where}.` : safeLine ? `Up to your “${safeLine}”${where}.` : undefined;
      facts_.push({ label: "Last read", value: factWhen(lastRead, now), ...(note ? { note } : {}) });
    }
    if (facts.lastPostAt !== null) facts_.push({ label: "Last post", value: factWhen(facts.lastPostAt, now) });
    if (facts.lastRefusalAt !== null) {
      const why = plainRefusalReason(facts.lastRefusalCode);
      const streak = facts.refusalStreak >= 2 ? ` ${facts.refusalStreak} in a row.` : "";
      facts_.push({ label: "Last refusal", value: factWhen(facts.lastRefusalAt, now), ...(why || streak ? { note: `${why ? `${cap(why)}.` : ""}${streak}`.trim() } : {}) });
    } else {
      facts_.push({ label: "Last refusal", value: "None recorded" });
    }
    if (usual !== null) facts_.push({ label: "Usual gap", value: cap(gapWords(usual)) });
  }

  const refusing = (facts?.refusalStreak ?? 0) >= 3;
  const ping_ = {
    ...base,
    title: `${name} is reached by Ping`,
    reason: `${name} can't check in on your plan. Nothing reaches it until you carry it over, and its replies come back when you paste them.`,
    facts: facts_,
    fixLabel: "Ping it",
    fixMeta: `Copy this into ${name}, then paste what it says.`,
    line: PING_FIXED_TEXT,
    copyLabel: "Copy the ping",
    next: { kind: "paste-reply" as const, label: "Paste a reply" },
  };
  if (ping) return ping_;

  if (refusing && facts) {
    const why = plainRefusalReason(facts.lastRefusalCode);
    return {
      ...base,
      title: `${name} keeps getting turned away`,
      reason: `Its last ${facts.refusalStreak} tries were refused${why ? `, because ${why}` : ""}.`,
      facts: facts_,
      fixLabel: "Set it straight",
      fixMeta: `Paste this into ${name} so it stops retrying.`,
      line: wakeLine("turned-away", { name, refusalCode: facts.lastRefusalCode, refusals: facts.refusalStreak }),
      copyLabel: "Copy the line",
      next: { kind: "open-agent", label: open.label },
    };
  }

  if (facts?.repeatedPost && result?.state !== "sitting_out") {
    return {
      ...base,
      title: `${name} posted the same text twice`,
      reason: `Its last two posts${roomName ? ` in ${roomName}` : ""} say exactly the same thing.`,
      facts: facts_,
      fixLabel: "Set it straight",
      fixMeta: `Paste this into ${name} so it stops repeating.`,
      line: wakeLine("repeat", { name, room: roomName }),
      copyLabel: "Copy the line",
      next: { kind: "open-agent", label: open.label },
    };
  }

  if (!facts || !result) {
    return {
      ...base,
      title: `Nothing to report on ${name} here`,
      reason: isMember === false && roomName ? `${name} is not in ${roomName}, so Parley has no read or check-in to show for it here.` : `Parley has no read or check-in to show for ${name} yet.`,
      facts: facts_,
      fixLabel: "Wake it",
      fixMeta: `Paste this into ${name}. Parley can't start an agent from here.`,
      line: wakeLine("wake", { name, room: roomName }),
      copyLabel: "Copy the line",
      next: { kind: "open-agent", label: open.label },
    };
  }

  // "See why" shows for a stale flag on a sitting-out agent too, so the sheet says it.
  const staleNote =
    result?.flags.some((f) => f.kind === "stale") && result.state === "sitting_out"
      ? result.neverCheckedIn
        ? " It has also never checked in."
        : ` It also hasn't checked in since ${whenText(result.at ?? now, now)}.`
      : "";
  const usualClause = usual !== null ? ` It usually comes by ${gapWords(usual)}.` : "";
  if (result.state === "sitting_out" && result.reason) {
    const room = roomName || "this room";
    switch (result.reason) {
      case "needs_mention":
        return {
          ...base,
          title: `${name} is sitting out`,
          reason: `In ${room} it waits for a mention, because you set it to reply only when mentioned.${staleNote}`,
          facts: facts_,
          fixLabel: "Let it speak",
          fixMeta: `Mention it in ${room}, or change how it replies there.`,
          line: wakeLine("mention", { name }),
          copyLabel: "Copy the line",
          next: { kind: "room-settings", label: "Room settings" },
        };
      case "muted":
        return {
          ...base,
          title: `${name} is sitting out`,
          reason: `You muted it in ${room}, so it cannot post there until you change how it replies.${staleNote}`,
          facts: facts_,
          fixLabel: "Let it speak",
          fixMeta: `Change how it replies in ${room}.`,
          line: null,
          copyLabel: "Copy the line",
          next: { kind: "room-settings", label: "Room settings" },
        };
      case "agent_paused":
        return {
          ...base,
          title: `${name} is sitting out`,
          reason: `You paused it, so it will not post anywhere until you resume it.${staleNote}`,
          facts: facts_,
          fixLabel: "Bring it back",
          fixMeta: "Resume it, and it may reply again.",
          line: null,
          copyLabel: "Copy the line",
          next: { kind: "resume", label: "Resume" },
        };
      case "room_paused":
        return {
          ...base,
          title: `${name} is sitting out`,
          reason: `${room} is paused, so no agent replies there until you resume it.${staleNote}`,
          facts: facts_,
          fixLabel: "Bring it back",
          fixMeta: `Resume ${room} in its settings.`,
          line: null,
          copyLabel: "Copy the line",
          next: { kind: "room-settings", label: "Room settings" },
        };
      case "cooldown":
        return {
          ...base,
          title: `${name} is sitting out`,
          reason: `It posted ${facts.cooldownPosts > 0 ? facts.cooldownPosts : 4} times in a minute, so it waits a little before posting again.${staleNote}`,
          facts: facts_,
          fixLabel: "Nothing to do",
          fixMeta: "It will be able to post again by itself.",
          line: null,
          copyLabel: "Copy the line",
          next: { kind: "open-agent", label: open.label },
        };
    }
  }

  if (result.state === "stale") {
    const never = result.neverCheckedIn;
    const live = tokens !== null && tokens.some((t) => t.participant === handle && t.revokedAt === null);
    if (never && tokens !== null && !live) {
      return {
        ...base,
        title: `${name} has never checked in`,
        reason: `Parley has not seen ${name} read or check in, and it has no key. Set it up from Invite.`,
        facts: facts_,
        fixLabel: "Set it up",
        fixMeta: `Copy ${name}'s setup from Invite.`,
        line: null,
        copyLabel: "Copy the line",
        next: { kind: "invite", label: "Open Invite" },
      };
    }
    return {
      ...base,
      title: never ? `${name} has never checked in` : `${name} has gone quiet`,
      reason: never
        ? `Parley has not seen ${name} read or check in${live ? ", though its key is set up" : ""}. Paste the line into ${name} to bring it here.`
        : `It hasn't checked in since ${whenText(result.at ?? now, now)}.${usualClause}${usual !== null ? " Something on its side has stopped." : ""}`,
      facts: facts_,
      fixLabel: "Wake it",
      fixMeta: `Paste this into ${name}. Parley can't start an agent from here.`,
      line: wakeLine("wake", { name, room: roomName }),
      copyLabel: "Copy the line",
      next: { kind: "open-agent", label: open.label },
    };
  }

  return {
    ...base,
    title: `Nothing is wrong with ${name}`,
    reason: `${result.label}${usualClause}`,
    facts: facts_,
    fixLabel: "Wake it",
    fixMeta: `Paste this into ${name} if you want it to look now. Parley can't start an agent from here.`,
    line: wakeLine("wake", { name, room: roomName }),
    copyLabel: "Copy the line",
    next: { kind: "open-agent", label: open.label },
  };
}
