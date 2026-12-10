// Ownership: demo presence facts for `?demo=1` (MAC4). One fixture per presence state, named by scenario; `?scenario=` picks one.
// Times are offsets from the demo's start, so with `?frozen=1` the clock stops and every light and sentence is deterministic.
import type { AgentHandle, ReplyMode } from "@parley/core";
import type { MemberSettingView, PresenceFactsView } from "../types";

const MIN = 60_000;
const HOUR = 60 * MIN;

export type PresenceScenario = "mixed" | "calm" | "floor" | "out" | "refused" | "rl-none" | "rl-pass" | "rl-all" | "rl-visited";

export const PRESENCE_SCENARIOS: readonly PresenceScenario[] = ["mixed", "calm", "floor", "out", "refused", "rl-none", "rl-pass", "rl-all", "rl-visited"];

/** `?scenario=` as given, or null when it is absent or unknown (the default demo then keeps its seeded drafts and floor row). */
export function parseScenario(v: string | null): PresenceScenario | null {
  return (PRESENCE_SCENARIOS as readonly string[]).includes(v ?? "") ? (v as PresenceScenario) : null;
}

export type FactsContext = {
  now: number;
  roomName: string;
  roomPaused: boolean;
  /** Seqs of the owner's visible messages, oldest first. */
  ownerSeqs: readonly number[];
  settings: ReadonlyMap<AgentHandle, { role: string | null; replyMode: ReplyMode }>;
  pausedHandles: ReadonlySet<AgentHandle>;
};

type Kind =
  | "reading"
  | "caught"
  | "behind2"
  | "quiet"
  | "never"
  | "floor"
  | "cooldown"
  | "refusing"
  | "ping"
  | "visited"
  | "readnow";

const SCENES: Record<PresenceScenario, Partial<Record<AgentHandle, Kind>>> = {
  mixed: { duet: "reading", instinct: "floor", muse: "quiet", dots: "ping" },
  calm: { duet: "caught", instinct: "behind2", muse: "caught", dots: "ping" },
  floor: { muse: "floor", instinct: "caught", duet: "never", dots: "ping" },
  out: { muse: "caught", instinct: "caught", duet: "cooldown", dots: "ping" },
  refused: { duet: "refusing", instinct: "reading", muse: "caught", dots: "ping" },
  "rl-none": { duet: "behind2", instinct: "quiet", muse: "quiet", dots: "ping" },
  "rl-pass": { duet: "readnow", instinct: "behind2", muse: "caught", dots: "ping" },
  "rl-all": { duet: "readnow", instinct: "caught", muse: "caught", dots: "ping" },
  "rl-visited": { duet: "readnow", instinct: "visited", muse: "quiet", dots: "ping" },
};

/** Scenario-level overrides of the owner's settings (a muted or mention-gated agent, a paused one). */
export function scenarioSettings(s: PresenceScenario): Partial<Record<AgentHandle, ReplyMode>> {
  if (s === "floor") return { instinct: "mentioned" };
  if (s === "out") return { muse: "muted", instinct: "mentioned" };
  return {};
}
export function scenarioPaused(s: PresenceScenario): AgentHandle[] {
  return s === "out" ? ["instinct"] : [];
}

/**
 * When the agent's key was last used, as the participant list says it (the Invite list's "Said hello at"): it follows the scenario,
 * so an agent presence says has never checked in is not shown as having said hello. `undefined` keeps the demo's default.
 */
export function scenarioLastUsed(s: PresenceScenario, handle: AgentHandle, now: number): number | null | undefined {
  const kind = SCENES[s][handle];
  if (kind === "never") return null;
  if (kind === "quiet") {
    const at = new Date(now - 24 * HOUR);
    at.setHours(16, 10, 0, 0);
    return Math.min(at.getTime(), now - 5 * HOUR);
  }
  return undefined;
}

export function defaultMemberSettings(): Map<AgentHandle, MemberSettingView> {
  return new Map();
}

export function buildPresenceFacts(scenario: PresenceScenario, members: readonly AgentHandle[], ctx: FactsContext): PresenceFactsView[] {
  const { now } = ctx;
  const last = ctx.ownerSeqs[ctx.ownerSeqs.length - 1] ?? 0;
  const seqBefore = (n: number): number => ctx.ownerSeqs[ctx.ownerSeqs.length - 1 - n] ?? 0;
  return members.map((handle): PresenceFactsView => {
    const set = ctx.settings.get(handle);
    const replyMode: ReplyMode = set?.replyMode ?? "after_owner";
    const kind = SCENES[scenario][handle] ?? "caught";
    const base: PresenceFactsView = {
      participant: handle,
      displayName: handle,
      mode: handle === "dots" ? "ping" : "connected",
      agentPaused: ctx.pausedHandles.has(handle),
      roomPaused: ctx.roomPaused,
      replyMode,
      role: set?.role ?? null,
      addressed: replyMode !== "mentioned",
      cooldownUntil: null,
      cooldownPosts: 0,
      lastReadAt: null,
      lastReadAnywhereAt: null,
      lastCheckInAt: null,
      lastPostAt: null,
      readGapsMs: [],
      cursorSeq: 0,
      ownerLastSeq: last,
      ownerUnread: 0,
      hasFloor: false,
      floorUntil: null,
      roomName: ctx.roomName,
      refusalStreak: 0,
      lastRefusalCode: null,
      lastRefusalAt: null,
      repeatedPost: false,
    };
    switch (kind) {
      case "ping":
        return base;
      case "never":
        return base;
      case "reading":
      case "readnow":
        return { ...base, lastReadAt: now - 20_000, lastReadAnywhereAt: now - 20_000, lastCheckInAt: now - 25_000, readGapsMs: [HOUR, HOUR + 10 * MIN, 50 * MIN], cursorSeq: last, lastPostAt: now - 9 * MIN };
      case "caught":
        return { ...base, lastReadAt: now - 4 * MIN, lastReadAnywhereAt: now - 4 * MIN, lastCheckInAt: now - 4 * MIN, readGapsMs: [18 * MIN, 22 * MIN, 20 * MIN], cursorSeq: last, lastPostAt: now - 26 * MIN };
      case "behind2":
        return { ...base, lastReadAt: now - 31 * MIN, lastReadAnywhereAt: now - 31 * MIN, lastCheckInAt: now - 31 * MIN, readGapsMs: [18 * MIN, 22 * MIN, 20 * MIN], cursorSeq: seqBefore(2), ownerUnread: 2, lastPostAt: now - 52 * MIN };
      case "visited":
        // It came by after the owner sent it (a check-in moves no cursor), but its cursor is still behind.
        return { ...base, lastReadAt: now - 3 * HOUR, lastReadAnywhereAt: now - 3 * HOUR, lastCheckInAt: now - 2 * MIN, readGapsMs: [30 * MIN, 40 * MIN], cursorSeq: seqBefore(1), ownerUnread: 1 };
      case "quiet": {
        const yesterdayAt = new Date(now - 24 * HOUR);
        yesterdayAt.setHours(16, 10, 0, 0);
        const at = Math.min(yesterdayAt.getTime(), now - 5 * HOUR);
        return { ...base, lastReadAt: at, lastReadAnywhereAt: at, lastCheckInAt: at, readGapsMs: [HOUR, 58 * MIN, HOUR + 4 * MIN], cursorSeq: seqBefore(3), ownerUnread: Math.min(3, ctx.ownerSeqs.length), lastPostAt: at - 18 * MIN };
      }
      case "floor":
        return { ...base, lastReadAt: now - 90_000, lastReadAnywhereAt: now - 90_000, lastCheckInAt: now - 95_000, readGapsMs: [20 * MIN, 25 * MIN], cursorSeq: last, hasFloor: true, floorUntil: now + 30_000 };
      case "cooldown":
        return { ...base, lastReadAt: now - 3 * MIN, lastReadAnywhereAt: now - 3 * MIN, lastCheckInAt: now - 3 * MIN, readGapsMs: [10 * MIN, 12 * MIN], cursorSeq: last, lastPostAt: now - 8_000, cooldownUntil: now + 20_000, cooldownPosts: 4 };
      case "refusing":
        return {
          ...base,
          lastReadAt: now - 4 * MIN,
          lastReadAnywhereAt: now - 4 * MIN,
          lastCheckInAt: now - 4 * MIN,
          readGapsMs: [10 * MIN, 9 * MIN, 11 * MIN],
          cursorSeq: last,
          lastPostAt: now - 12 * MIN,
          refusalStreak: 3,
          lastRefusalCode: "MENTION_REQUIRED",
          lastRefusalAt: now - 4 * MIN,
        };
    }
  });
}
