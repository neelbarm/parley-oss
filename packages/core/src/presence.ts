/**
 * Ownership: Presence for agents that poll (`packages/core/src/presence.ts`).
 * Pure: state is derived from facts the gateway already holds (cursor, `agentState`, member settings).
 * No typing dots for pollers. One state per agent per room, the read-line sentence under the owner's latest
 * message, and the flags the doctor sheet and Needs you raise from counters.
 */

import { COPY } from "./copy";

export const PRESENCE_WINDOWS = {
  /** A read or check-in this recent reads as "reading now". */
  readingNowMs: 60_000,
  /** Stale is no read for this many median gaps ... */
  staleMultiple: 3,
  /** ... but never sooner than this. */
  staleFloorMs: 2 * 60 * 60 * 1000,
  /** Refusals in a row that raise a flag. */
  refusalStreakFlag: 3,
  /** Posts in a minute after which presence shows the cooldown as sitting out. */
  cooldownPosts: 4,
  /** A gap shorter than this is one visit (check_in then read_messages), not a gap (review #2). */
  minGapMs: 5 * 60_000,
} as const;

export type AgentPresenceState =
  | "reading_now"
  | "has_floor"
  | "caught_up"
  | "behind"
  | "stale"
  | "sitting_out"
  | "reached_by_ping";

export type SittingOutReason =
  | "agent_paused"
  | "room_paused"
  | "muted"
  | "cooldown"
  | "needs_mention";

export type PresenceFacts = {
  now: number;
  /** `participants.mode`: `ping` and `paste` agents are never polled. */
  mode: "connected" | "ping" | "paste";
  agentPaused: boolean;
  roomPaused: boolean;
  replyMode: "mentioned" | "after_owner" | "muted";
  /** Only read in `mentioned` mode: an @mention (or owner address) is waiting for it. */
  addressed: boolean;
  /**
   * End of the sitting-out spell after the per-minute post limit (4 posts in a minute), or null.
   * The plain 20 s spacing after a single post is not sitting out.
   */
  cooldownUntil: number | null;
  /** Latest read in this room (its cursor's last move), or any read when `lastReadAnywhereAt` is absent. */
  lastReadAt: number | null;
  lastCheckInAt: number | null;
  /** Last gaps between reads, newest last (`agentState.readGapsMs`). */
  readGapsMs: readonly number[];
  /** The agent's read cursor in this room. */
  cursorSeq: number;
  /** The owner's latest visible message (owner) in the room; 0 when none. */
  ownerLastSeq: number;
  /** Owner messages after the cursor ("hasn't read your last 2"). */
  ownerUnread: number;
  /** Host or an agent that fetched after a mention is thinking or streaming now. */
  hasFloor: boolean;
  refusalStreak: number;
  lastRefusalCode: string | null;
  lastRefusalAt: number | null;
  /** The agent's last two posts in the room are the same text. */
  repeatedPost: boolean;
  // Optional facts (B3 review). Absent ones fall back to the older reading or drop their clause.
  /** Agent-wide latest read (`agentState.lastReadAt`); `lastReadAt` is then this room's read time. */
  lastReadAnywhereAt?: number | null;
  /** When the floor lapses; compared with `now` here so a cached query cannot keep it on (review #4). */
  floorUntil?: number | null;
  /** Room name for "Sitting out in Main ..." and "Has the floor in Main." */
  roomName?: string | null;
  /** When the owner's pause ends, if the owner set one. */
  pausedUntil?: number | null;
  /** Posts in the minute that started the cooldown (default 4). */
  cooldownPosts?: number;
};

/**
 * The six presence dots, told apart by shape so both apps draw the same thing:
 * solid (came by: caught up or behind), halo (reading now), pulse (has the floor),
 * dash (sitting out), ring (reached by Ping), dim (gone quiet, or never came).
 */
export type PresenceDotShape = "solid" | "halo" | "pulse" | "dash" | "ring" | "dim";

const DOT_SHAPES: Record<AgentPresenceState, PresenceDotShape> = {
  caught_up: "solid",
  behind: "solid",
  reading_now: "halo",
  has_floor: "pulse",
  sitting_out: "dash",
  reached_by_ping: "ring",
  stale: "dim",
};

/** The dot shape for a derived presence (or just its state). */
export function dotShape(presence: Pick<PresenceResult, "state"> | AgentPresenceState): PresenceDotShape {
  return DOT_SHAPES[typeof presence === "string" ? presence : presence.state];
}

/** The name's ink in the presence row: ink 1 while reading or holding the floor, otherwise ink 2. */
export function presenceNameInk(presence: Pick<PresenceResult, "state"> | AgentPresenceState): 1 | 2 {
  const shape = dotShape(presence);
  return shape === "halo" || shape === "pulse" ? 1 : 2;
}

export type PresenceFlagKind = "refusals" | "repeat_post" | "stale";

export type PresenceFlag = { kind: PresenceFlagKind; text: string };

export type PresenceResult = {
  state: AgentPresenceState;
  /** The state's sentence, ready to show (`COPY.presence`). */
  label: string;
  /** Why, for sitting out; null otherwise. */
  reason: SittingOutReason | null;
  /** When the state's time applies (last read or check-in), or null. */
  at: number | null;
  /** True when the agent has never read or checked in (and is not reached by Ping). */
  neverCheckedIn: boolean;
  /** Owner messages the agent has not read (behind). */
  ownerUnread: number;
  flags: PresenceFlag[];
};

/** Median of a list (mean of the middle two when even); null when empty. */
export function medianGapMs(gaps: readonly number[]): number | null {
  const clean = gaps.filter((g) => Number.isFinite(g) && g >= 0).sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 === 1 ? clean[mid]! : (clean[mid - 1]! + clean[mid]!) / 2;
}

/** No read for 3 times the median gap, never under 2 hours. */
export function staleAfterMs(gaps: readonly number[]): number {
  const median = medianGapMs(gaps);
  return Math.max(
    PRESENCE_WINDOWS.staleFloorMs,
    median === null ? 0 : median * PRESENCE_WINDOWS.staleMultiple,
  );
}

const REFUSAL_REASONS: Record<string, string> = {
  MENTION_REQUIRED: "it was not @mentioned or addressed since its last post",
  REPLY_MODE_MENTIONED: "it is set to reply only when @mentioned",
  REPLY_MODE_MUTED: "it is muted in this room",
  ROOM_PAUSED: "the room is paused",
  PARTICIPANT_PAUSED: "it is paused",
  CONSECUTIVE_LIMIT: "four agent messages ran in a row",
  HOP_BUDGET_EXCEEDED: "the agent-to-agent hop budget ran out",
  COOLDOWN_ACTIVE: "it posted again inside the 20 second cooldown",
  RATE_LIMIT_READ: "it read too often",
  RATE_LIMIT_POST_MIN: "it posted too fast",
  RATE_LIMIT_POST_HOUR: "it hit the hourly post limit",
  RATE_LIMIT_ARTIFACT_HOUR: "it hit the hourly artifact limit",
  RATE_LIMIT_REACTION_HOUR: "it hit the hourly reaction limit",
  VALIDATION_ERROR: "the request was malformed",
  IDEMPOTENCY_CONFLICT: "an idempotency key was reused for a different message",
  FORBIDDEN: "the token lacks a scope or the room is not its own",
  ROOM_ARCHIVED: "the room is archived",
};

/** Plain words for a refusal code (the doctor sheet shows "last refusal" with this). */
export function plainRefusalReason(code: string | null | undefined): string {
  if (!code) return "";
  return REFUSAL_REASONS[code] ?? "the gateway refused the request";
}

/** The time of day in the reader's locale ("2:05 PM" or "14:05"); the plain 24-hour form where `Intl` is missing or throws. */
function localClock(d: Date): string {
  try {
    return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(d);
  } catch {
    return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
}

/** Default clock text: "2:05 PM", "yesterday, 2:05 PM" or "Mon, 2:05 PM", the clock in the runtime's locale and local time. */
export function defaultWhen(ms: number, now: number): string {
  const d = new Date(ms);
  const clock = localClock(d);
  const startOf = (t: number) => {
    const x = new Date(t);
    x.setHours(0, 0, 0, 0);
    return x.getTime();
  };
  const days = Math.round((startOf(now) - startOf(ms)) / 86_400_000);
  if (days <= 0) return clock;
  if (days === 1) return `yesterday, ${clock}`;
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  if (days < 7) return `${names[d.getDay()]}, ${clock}`;
  return `${d.getMonth() + 1}/${d.getDate()}, ${clock}`;
}

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, key: string) => (key in values ? String(values[key]) : m));
}

/** The sitting-out sentence. A clause whose fact is missing is left out, never invented. */
function sittingOutSentence(
  reason: SittingOutReason,
  facts: PresenceFacts,
  when: (ms: number, now: number) => string,
): string {
  const t = COPY.presence.sittingOut;
  const room = facts.roomName ?? null;
  switch (reason) {
    case "agent_paused":
      return facts.pausedUntil != null && facts.pausedUntil > facts.now
        ? fill(t.agentPausedUntil, { time: when(facts.pausedUntil, facts.now) })
        : t.agentPaused;
    case "room_paused":
      return room ? fill(t.roomPausedIn, { room }) : t.roomPaused;
    case "muted":
      return room ? fill(t.mutedIn, { room }) : t.muted;
    case "cooldown": {
      const seconds = Math.max(1, Math.ceil(((facts.cooldownUntil ?? facts.now) - facts.now) / 1000));
      return fill(t.cooldown, { seconds, n: facts.cooldownPosts ?? PRESENCE_WINDOWS.cooldownPosts });
    }
    case "needs_mention":
      return room ? fill(t.needsMentionIn, { room }) : t.needsMention;
  }
}

/**
 * One state per agent per room. First match wins, in this order (a deliberate refinement of the
 * 6.1 table order, so that facts that cannot hold together never fight):
 * reached by Ping (a Ping or paste agent never checks in) > sitting out (paused, muted, the
 * per-minute post limit, or `mentioned` without a mention) > never checked in > reading now (a read
 * or check-in anywhere in the last 60 s) > has the floor > gone quiet (no read or check-in anywhere
 * for 3 times the median gap, floor 2 hours) > caught up (its cursor has reached the owner's latest message)
 * > behind.
 * Gone quiet sits before caught up (B3 review #3): an agent silent for days is not "caught up"
 * just because nothing new was said; caught up and behind get the plain dot, which
 * means "came by within its usual rhythm". Liveness (reading now, gone quiet) uses the agent-wide
 * read and check-in times, because an agent polls all its rooms at once: a healthy poller in a quiet
 * room is caught up, not gone. The clock shown for caught up is this room's read time.
 */
export function derivePresence(
  facts: PresenceFacts,
  opts: { when?: (ms: number, now: number) => string } = {},
): PresenceResult {
  const when = opts.when ?? defaultWhen;
  const activity = [facts.lastReadAt, facts.lastReadAnywhereAt ?? null, facts.lastCheckInAt].reduce<number | null>(
    (best, t) => (t === null || t === undefined ? best : best === null ? t : Math.max(best, t)),
    null,
  );
  const never = activity === null;
  // A client clock behind the server's must not read as "in the future" (review #4).
  const sinceActivity = never ? Infinity : Math.max(0, facts.now - activity);
  const stale = never || sinceActivity > staleAfterMs(facts.readGapsMs);
  const hasFloor =
    facts.floorUntil !== undefined
      ? facts.floorUntil !== null && facts.floorUntil > facts.now
      : facts.hasFloor;

  const flags: PresenceFlag[] = [];
  if (facts.refusalStreak >= PRESENCE_WINDOWS.refusalStreakFlag) {
    const why = plainRefusalReason(facts.lastRefusalCode);
    flags.push({
      kind: "refusals",
      text: `${facts.refusalStreak} refusals in a row${why ? `: ${why}` : ""}`,
    });
  }
  if (facts.repeatedPost) {
    flags.push({ kind: "repeat_post", text: "posted the same text twice" });
  }

  const base = {
    reason: null as SittingOutReason | null,
    at: activity,
    neverCheckedIn: false,
    ownerUnread: facts.ownerUnread,
  };

  if (facts.mode !== "connected") {
    return { ...base, state: "reached_by_ping", label: COPY.presence.reachedByPing, at: null, flags };
  }

  let reason: SittingOutReason | null = null;
  if (facts.agentPaused) reason = "agent_paused";
  else if (facts.roomPaused) reason = "room_paused";
  else if (facts.replyMode === "muted") reason = "muted";
  else if (facts.cooldownUntil !== null && facts.cooldownUntil > facts.now) reason = "cooldown";
  else if (facts.replyMode === "mentioned" && !facts.addressed) reason = "needs_mention";
  if (reason !== null) {
    if (stale) flags.push({ kind: "stale", text: never ? "has never checked in" : "has not checked in lately" });
    return {
      ...base,
      state: "sitting_out",
      reason,
      label: sittingOutSentence(reason, facts, when),
      neverCheckedIn: never,
      flags,
    };
  }

  if (never) {
    flags.push({ kind: "stale", text: "has never checked in" });
    return { ...base, state: "stale", label: COPY.presence.neverCame, neverCheckedIn: true, flags };
  }
  if (sinceActivity <= PRESENCE_WINDOWS.readingNowMs) {
    return { ...base, state: "reading_now", label: COPY.presence.readingNow, flags };
  }
  if (hasFloor) {
    const room = facts.roomName ?? null;
    return {
      ...base,
      state: "has_floor",
      label: room ? fill(COPY.presence.hasFloorIn, { room }) : COPY.presence.hasFloor,
      flags,
    };
  }
  if (stale) {
    const time = when(activity, facts.now);
    flags.push({ kind: "stale", text: `last checked in ${time}` });
    return { ...base, state: "stale", label: fill(COPY.presence.goneQuiet, { time }), flags };
  }
  if (facts.cursorSeq >= facts.ownerLastSeq) {
    return {
      ...base,
      state: "caught_up",
      label: fill(COPY.presence.caughtUp, { time: when(facts.lastReadAt ?? activity, facts.now) }),
      flags,
    };
  }
  const n = facts.ownerUnread;
  const time = when(activity, facts.now);
  return {
    ...base,
    state: "behind",
    label: n > 1 ? fill(COPY.presence.behindMany, { n, time }) : fill(COPY.presence.behindOne, { time }),
    flags,
  };
}

export type ReadLineEntry = {
  name: string;
  presence: Pick<PresenceResult, "state" | "neverCheckedIn"> & { reason?: SittingOutReason | null };
  /** The agent's cursor has reached the message. */
  readLatest: boolean;
  /** The agent reacted to it with Pass (a Pass is a read). */
  passed?: boolean;
  /** The agent reacted to it with any glyph (a reaction is a read). */
  reacted?: boolean;
  /** Later of its last read and last check-in (PresenceResult.at), or null. */
  lastHereAt?: number | null;
};

export type ReadLineOptions = {
  /** When the owner sent the message; without it the "since" clauses fall back to "hasn't read this yet". */
  messageAt?: number;
  now?: number;
  when?: (ms: number, now: number) => string;
};

/** The agent has read the message at `messageSeq` (its cursor is at or past it). */
export function hasReadMessage(cursorSeq: number, messageSeq: number): boolean {
  return messageSeq > 0 && cursorSeq >= messageSeq;
}

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * The one sentence group under the owner's latest message, each agent once, under the
 * first clause that fits:
 * 1. readers ("Duet and Muse read this.", "Everyone read this."); a reaction counts as a read;
 * 2. a Pass ("Duet read this and passed." when Duet is the only reader, else "Duet passed.");
 * 3. who has not read it, by which fact is newer: no read or check-in since the owner sent it ("Instinct
 *    hasn't checked in since 9:10.", or with two or more "Instinct and Muse haven't checked in
 *    yet."), or a visit after it with the cursor still behind ("Instinct checked in at 9:31 and
 *    hasn't read this.");
 * 4. sitting out and not read, in three words ("Muse waits for a mention.");
 * 5. Ping ("Dots is reached by Ping.").
 * While nobody has read it the line is only "Nobody has read this yet." and `anyRead` is false:
 * that is when the owner may still withdraw (Hide) the message.
 */
export function readLineSentence(
  entries: readonly ReadLineEntry[],
  opts: ReadLineOptions = {},
): { text: string; anyRead: boolean } {
  const L = COPY.readLine;
  const now = opts.now ?? Date.now();
  const when = opts.when ?? defaultWhen;
  const readers: ReadLineEntry[] = [];
  const noVisit: ReadLineEntry[] = [];
  const visitedNotRead: ReadLineEntry[] = [];
  const notReadUnknown: ReadLineEntry[] = [];
  const sitting: ReadLineEntry[] = [];
  const ping: string[] = [];
  for (const e of entries) {
    if (e.readLatest || e.reacted === true || e.passed === true) {
      readers.push(e);
    } else if (e.presence.state === "reached_by_ping") {
      ping.push(e.name);
    } else if (e.presence.state === "sitting_out" && e.presence.reason) {
      sitting.push(e);
    } else if (e.presence.neverCheckedIn) {
      noVisit.push(e);
    } else if (opts.messageAt !== undefined && e.lastHereAt != null) {
      if (e.lastHereAt < opts.messageAt) noVisit.push(e);
      else visitedNotRead.push(e);
    } else {
      notReadUnknown.push(e);
    }
  }
  if (readers.length === 0) return { text: L.nobody, anyRead: false };

  const parts: string[] = [];
  const passers = readers.filter((e) => e.passed === true).map((e) => e.name);
  if (readers.length === 1 && passers.length === 1) {
    parts.push(fill(COPY.reactions.readAndPassedTemplate, { name: passers[0]! }));
  } else {
    parts.push(
      readers.length >= 2 && readers.length === entries.length
        ? L.everyone
        : fill(L.readers, { names: joinNames(readers.map((e) => e.name)) }),
    );
    if (passers.length > 0) parts.push(fill(COPY.reactions.passSentenceTemplate, { name: joinNames(passers) }));
  }
  if (noVisit.length === 1) {
    const e = noVisit[0]!;
    parts.push(
      e.lastHereAt != null && !e.presence.neverCheckedIn
        ? fill(L.notCheckedInSince, { name: e.name, time: when(e.lastHereAt, now) })
        : fill(L.notCheckedInYetOne, { name: e.name }),
    );
  } else if (noVisit.length > 1) {
    parts.push(fill(L.notCheckedInYetMany, { names: joinNames(noVisit.map((e) => e.name)) }));
  }
  for (const e of visitedNotRead) {
    parts.push(fill(L.checkedInNotRead, { name: e.name, time: when(e.lastHereAt!, now) }));
  }
  for (const e of notReadUnknown) parts.push(fill(L.notReadYet, { name: e.name }));
  for (const e of sitting) parts.push(fill(L.sittingOut[e.presence.reason!], { name: e.name }));
  if (ping.length > 0) {
    parts.push(fill(ping.length === 1 ? L.pingOne : L.pingMany, { names: joinNames(ping) }));
  }
  return { text: parts.join(" "), anyRead: true };
}
