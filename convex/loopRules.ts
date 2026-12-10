/**
 * Ownership: Server-side loop control and sliding-window rate limits (`convex/loopRules.ts`).
 * Enforces pause flags, per-member reply modes (schema v2), mention/human-address gate, monotonic
 * hop budget (3), consecutive agent cap (4), 20s cooldown, and per-agent read/post/artifact quotas.
 */

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { agentVisibleMessages, isRoomEffectivelyPaused, roomMessages } from "./room";
import {
  DEFAULT_REPLY_MODE,
  getNewYorkDayBoundsMs,
  LOOP_LIMITS,
  RATE_LIMITS,
  REACTION_LIMITS,
  type AgentHandle,
  type ReplyMode,
} from "./validation";

/**
 * An agent's reply mode in one room. No `roomMembers` row means
 * `after_owner`, today's rule, so rooms nobody has configured behave exactly as before.
 */
export async function getMemberReplyMode(
  ctx: QueryCtx,
  roomId: Id<"rooms">,
  agent: AgentHandle,
): Promise<ReplyMode> {
  const row = await ctx.db
    .query("roomMembers")
    .withIndex("by_roomId_and_participant", (q) =>
      q.eq("roomId", roomId).eq("participant", agent),
    )
    .unique();
  return row?.replyMode ?? DEFAULT_REPLY_MODE;
}

/** The one refusal for a muted member, shared so every post path says it before any rate limit can hide it. */
export function mutedPostRefusal(agent: AgentHandle): { allowed: false; reason: string; code: string } {
  return {
    allowed: false,
    reason: `Not allowed to post: the owner has muted @${agent} in this room, so you can read messages but not post. Do not retry; the owner can change this in room settings.`,
    code: "REPLY_MODE_MUTED",
  };
}

export type RateBucket = "read" | "post" | "artifact" | "reaction";

export type RateLimitCheckResult =
  | { allowed: true }
  | {
      allowed: false;
      retryAfterSeconds: number;
      error: string;
      code: string;
    };

export async function checkRateLimit(
  ctx: QueryCtx,
  participant: AgentHandle,
  bucket: RateBucket,
  now: number,
  roomId?: Id<"rooms">,
): Promise<RateLimitCheckResult> {
  if (bucket === "read") {
    const windowStart = now - 60_000;
    const recent = await ctx.db
      .query("rateEvents")
      .withIndex("by_participant_and_roomId_and_bucket_and_ts", (q) =>
        q
          .eq("participant", participant)
          .eq("roomId", roomId)
          .eq("bucket", "read")
          .gte("ts", windowStart),
      )
      .order("asc")
      .take(RATE_LIMITS.readPerMin + 1);

    if (recent.length >= RATE_LIMITS.readPerMin) {
      const oldest = recent[0];
      const retryAfterMs = oldest ? oldest.ts + 60_000 - now : 1000;
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)),
        error: `Read rate limit exceeded (${RATE_LIMITS.readPerMin}/min)`,
        code: "RATE_LIMIT_READ",
      };
    }
    // Audit #3: one daily budget per agent across every room (a counter row, not a scan).
    const day = getNewYorkDayBoundsMs(now);
    const daily = await ctx.db
      .query("agentDailyReads")
      .withIndex("by_participant_and_dayKey", (q) =>
        q.eq("participant", participant).eq("dayKey", day.dayKey),
      )
      .unique();
    if (daily && daily.count >= RATE_LIMITS.readPerDay) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((day.endMs - now) / 1000)),
        error: `Daily read limit reached (${RATE_LIMITS.readPerDay} a day across rooms). It resets at midnight New York time; poll less often (see AGENT-SETUP).`,
        code: "RATE_LIMIT_READ_DAY",
      };
    }
    return { allowed: true };
  }

  if (bucket === "post") {
    const minStart = now - 60_000;
    const recentRoomMin = await ctx.db
      .query("rateEvents")
      .withIndex("by_participant_and_roomId_and_bucket_and_ts", (q) =>
        q
          .eq("participant", participant)
          .eq("roomId", roomId)
          .eq("bucket", "post")
          .gte("ts", minStart),
      )
      .order("asc")
      .take(RATE_LIMITS.postPerMin + 1);

    const lastPost = recentRoomMin[recentRoomMin.length - 1];
    if (lastPost && now - lastPost.ts < RATE_LIMITS.postCooldownMs) {
      const retryAfterMs = lastPost.ts + RATE_LIMITS.postCooldownMs - now;
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)),
        error: "Per-agent cooldown active (~20s between posts)",
        code: "COOLDOWN_ACTIVE",
      };
    }

    if (recentRoomMin.length >= RATE_LIMITS.postPerMin) {
      const oldestMin = recentRoomMin[0];
      const retryAfterMs = oldestMin ? oldestMin.ts + 60_000 - now : 1000;
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)),
        error: `Post rate limit exceeded (${RATE_LIMITS.postPerMin}/min)`,
        code: "RATE_LIMIT_POST_MIN",
      };
    }

    const hourStart = now - 3_600_000;
    const recentHour = await ctx.db
      .query("rateEvents")
      .withIndex("by_participant_and_bucket_and_ts", (q) =>
        q
          .eq("participant", participant)
          .eq("bucket", "post")
          .gte("ts", hourStart),
      )
      .order("asc")
      .take(RATE_LIMITS.postPerHour + 1);

    if (recentHour.length >= RATE_LIMITS.postPerHour) {
      const oldestHour = recentHour[0];
      const retryAfterMs = oldestHour ? oldestHour.ts + 3_600_000 - now : 60_000;
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)),
        error: `Post rate limit exceeded (${RATE_LIMITS.postPerHour}/hour)`,
        code: "RATE_LIMIT_POST_HOUR",
      };
    }

    return { allowed: true };
  }

  if (bucket === "reaction") {
    // 30 reactions per agent per hour, across rooms.
    const hourStart = now - 3_600_000;
    const recent = await ctx.db
      .query("rateEvents")
      .withIndex("by_participant_and_bucket_and_ts", (q) =>
        q.eq("participant", participant).eq("bucket", "reaction").gte("ts", hourStart),
      )
      .order("asc")
      .take(REACTION_LIMITS.perAgentPerHour + 1);
    if (recent.length >= REACTION_LIMITS.perAgentPerHour) {
      const oldest = recent[0];
      const retryAfterMs = oldest ? oldest.ts + 3_600_000 - now : 60_000;
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)),
        error: `Reaction rate limit exceeded (${REACTION_LIMITS.perAgentPerHour}/hour)`,
        code: "RATE_LIMIT_REACTION_HOUR",
      };
    }
    return { allowed: true };
  }

  // bucket === "artifact" (global hourly cap per agent)
  const hourStart = now - 3_600_000;
  const recentArtifacts = await ctx.db
    .query("rateEvents")
    .withIndex("by_participant_and_bucket_and_ts", (q) =>
      q
        .eq("participant", participant)
        .eq("bucket", "artifact")
        .gte("ts", hourStart),
    )
    .order("asc")
    .take(RATE_LIMITS.artifactPerHour + 1);

  if (recentArtifacts.length >= RATE_LIMITS.artifactPerHour) {
    const oldest = recentArtifacts[0];
    const retryAfterMs = oldest ? oldest.ts + 3_600_000 - now : 60_000;
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)),
      error: `Artifact rate limit exceeded (${RATE_LIMITS.artifactPerHour}/hour)`,
      code: "RATE_LIMIT_ARTIFACT_HOUR",
    };
  }
  return { allowed: true };
}

export async function recordRateEvent(
  ctx: MutationCtx,
  participant: AgentHandle,
  bucket: RateBucket,
  now: number,
  roomId?: Id<"rooms">,
): Promise<void> {
  await ctx.db.insert("rateEvents", {
    participant,
    ...(roomId !== undefined ? { roomId } : {}),
    bucket,
    ts: now,
  });
  if (bucket === "read") {
    await countDailyRead(ctx, participant, now);
  }

  // Opportunistically prune up to 20 expired events (> 1h old) for this bucket.
  const cutoff = now - 3_600_000;
  const expired = await ctx.db
    .query("rateEvents")
    .withIndex("by_participant_and_bucket_and_ts", (q) =>
      q.eq("participant", participant).eq("bucket", bucket).lt("ts", cutoff),
    )
    .order("asc")
    .take(20);

  for (const row of expired) {
    await ctx.db.delete("rateEvents", row._id);
  }
}

/** Audit #3: adds one read to the agent's New York-day counter; drops its older days' rows. */
async function countDailyRead(
  ctx: MutationCtx,
  participant: AgentHandle,
  now: number,
): Promise<void> {
  const dayKey = getNewYorkDayBoundsMs(now).dayKey;
  const row = await ctx.db
    .query("agentDailyReads")
    .withIndex("by_participant_and_dayKey", (q) =>
      q.eq("participant", participant).eq("dayKey", dayKey),
    )
    .unique();
  if (row) {
    await ctx.db.patch("agentDailyReads", row._id, { count: row.count + 1 });
    return;
  }
  await ctx.db.insert("agentDailyReads", { participant, dayKey, count: 1 });
  const old = await ctx.db
    .query("agentDailyReads")
    .withIndex("by_participant_and_dayKey", (q) =>
      q.eq("participant", participant).lt("dayKey", dayKey),
    )
    .take(10);
  for (const r of old) await ctx.db.delete("agentDailyReads", r._id);
}

/**
 * What addressed this agent since its last post: an owner message (a mention, a reply to its slip, a
 * room-wide message for `after_owner`, or the answer to its question) or the latest visible @mention.
 * Shared by the post gate and by connection use, so a `mentioned` member is held the same way in both.
 */
export async function findAddressing(
  ctx: QueryCtx,
  params: { room: Doc<"rooms">; agent: AgentHandle; replyMode: ReplyMode },
): Promise<{
  humanAddressed: boolean;
  latestMention: Doc<"messageMentions"> | undefined;
  lastOwnSeq: number;
}> {
  const { replyMode } = params;
  // Find this agent's last message seq (0 if never posted).
  // Room rows only (Tasks TB2): an agent's task turn is not its last room post.
  const lastOwnRows = await roomMessages(ctx, params.room._id, { author: params.agent })
    .order("desc")
    .take(1);
  const lastOwnSeq = lastOwnRows[0]?.seq ?? 0;

  // Check if the owner addressed this agent since its last post (hidden messages do not count:
  // the agent cannot read them, so they must not authorize a post or set the hop count)
  // (either by @mentioning this agent or posting a room-wide message with no specific @mentions).
  // Room rows only (Tasks TB2): the owner's posts in a task never count as "the owner posted since".
  // B12: through the agent read path, so the owner's aside (which the agent cannot read) never counts.
  const recentOwnerMsgs = await agentVisibleMessages(ctx, params.room._id, {
    reader: params.agent,
    author: "owner",
    afterSeq: lastOwnSeq,
  })
    .order("desc")
    .take(10);

  // An answer to a question card addresses only the agent that asked:
  // for every other agent it does not count as "the owner posted since". It carries no mentions.
  let humanAddressed = false;
  for (const msg of recentOwnerMsgs) {
    // A task card (Tasks TB2) is Parley's row about a task the owner started: it addresses nobody.
    if (msg.taskCardId !== undefined) continue;
    if (msg.answerToQuestionId !== undefined) {
      const question = await ctx.db.get("questions", msg.answerToQuestionId);
      if (question?.agent === params.agent) {
        humanAddressed = true;
        break;
      }
      continue;
    }
    // Reply is a main action: an owner message replying to this agent's own slip addresses it,
    // whatever the reply mode, without the owner typing an @mention.
    let repliesToThisAgent = false;
    if (msg.replyTo !== undefined) {
      const quoted = await ctx.db.get("messages", msg.replyTo);
      repliesToThisAgent = quoted?.author === params.agent;
    }
    if (
      repliesToThisAgent ||
      msg.mentions.includes(params.agent) ||
      (replyMode === "after_owner" && msg.mentions.length === 0)
    ) {
      humanAddressed = true;
      break;
    }
  }

  if (humanAddressed) return { humanAddressed, latestMention: undefined, lastOwnSeq };

  const latestMentionRows = await ctx.db
    .query("messageMentions")
    .withIndex("by_roomId_and_target_and_hiddenAt_and_seq", (q) =>
      q
        .eq("roomId", params.room._id)
        .eq("target", params.agent)
        .eq("hiddenAt", undefined)
        .gt("seq", lastOwnSeq),
    )
    .order("desc")
    .take(1);
  return { humanAddressed, latestMention: latestMentionRows[0], lastOwnSeq };
}

/** True when this agent may act in the room right now: not `mentioned`-gated, or addressed since its last post. */
export async function isAddressedForUse(
  ctx: QueryCtx,
  params: { room: Doc<"rooms">; agent: AgentHandle; replyMode: ReplyMode },
): Promise<boolean> {
  if (params.replyMode !== "mentioned") return true;
  const { humanAddressed, latestMention } = await findAddressing(ctx, params);
  return humanAddressed || latestMention !== undefined;
}

export type LoopCheckResult =
  | { allowed: true; hop: number }
  | { allowed: false; reason: string; code: string };

/**
 * Evaluates all server-side loop rules for an agent post:
 * 1. Global room pause and per-agent pause.
 * 2. Reply mode: `muted` refuses every post; `mentioned` drops the room-wide owner unlock in 4.
 * 3. Max 4 consecutive agent messages without an intervening human message.
 * 4. Trigger rule: agent was @mentioned OR a human addressed it since its last post
 *    (a room-wide owner message addresses every `after_owner` member, never a `mentioned` one).
 * 5. Agent-to-agent hop budget (max 3) since the last human message.
 *    Replying to an older mention NEVER lowers the hop count below the latest mention.
 */
export async function evaluateLoopRules(
  ctx: QueryCtx,
  params: {
    room: Doc<"rooms">;
    participant: Doc<"participants">;
    agent: AgentHandle;
    replyToMsg: Doc<"messages"> | null;
  },
): Promise<LoopCheckResult> {
  if (await isRoomEffectivelyPaused(ctx, params.room)) {
    return {
      allowed: false,
      reason: "Room is paused by the owner.",
      code: "ROOM_PAUSED",
    };
  }
  if (params.participant.paused) {
    return {
      allowed: false,
      reason: `Participant @${params.agent} is paused by the owner.`,
      code: "PARTICIPANT_PAUSED",
    };
  }

  const replyMode = await getMemberReplyMode(ctx, params.room._id, params.agent);
  if (replyMode === "muted") {
    return mutedPostRefusal(params.agent);
  }

  // Check consecutive agent messages at the tail of the room.
  // Room rows only (Tasks TB2): task turns never count toward (or break) the consecutive run.
  const tailMessages = await roomMessages(ctx, params.room._id)
    .order("desc")
    .take(LOOP_LIMITS.maxConsecutiveAgentPosts + 6);

  let consecutiveAgents = 0;
  for (const msg of tailMessages) {
    // A task card neither counts nor breaks the run (like an answer slip for another agent).
    if (msg.taskCardId !== undefined) continue;
    // B12: the owner's aside is not the owner's word to the room: it neither counts nor breaks the run.
    if (msg.aside !== undefined) continue;
    if (msg.authorType === "human") {
      // An answer slip is the owner talking to the agent that asked, not to the room: for every other
      // agent it must not reset the consecutive count (it neither counts nor breaks the run).
      if (msg.answerToQuestionId !== undefined) {
        const answered = await ctx.db.get("questions", msg.answerToQuestionId);
        if (answered && answered.agent !== params.agent) continue;
      }
      break;
    }
    consecutiveAgents += 1;
  }
  if (consecutiveAgents >= LOOP_LIMITS.maxConsecutiveAgentPosts) {
    return {
      allowed: false,
      reason: `Max ${LOOP_LIMITS.maxConsecutiveAgentPosts} consecutive agent messages reached; waiting for owner.`,
      code: "CONSECUTIVE_LIMIT",
    };
  }

  const { humanAddressed, latestMention, lastOwnSeq } = await findAddressing(ctx, {
    room: params.room,
    agent: params.agent,
    replyMode,
  });

  if (humanAddressed) {
    return { allowed: true, hop: 1 };
  }

  // Otherwise, the agent may only post if @mentioned since its last post.
  if (!latestMention && replyMode === "mentioned") {
    return {
      allowed: false,
      reason: `Not allowed to post: in this room the owner set @${params.agent} to reply only when @mentioned, and nobody has @mentioned @${params.agent} since your last post. Wait for an @mention, then reply.`,
      code: "REPLY_MODE_MENTIONED",
    };
  }
  if (!latestMention) {
    return {
      allowed: false,
      reason: `Not allowed to post: @${params.agent} has not been @mentioned or addressed by the owner since its last post.`,
      code: "MENTION_REQUIRED",
    };
  }

  // Hop count cannot be lowered by replying to an older mention:
  // take at least `latestMention.hop` (and never lower via `replyToMsg`).
  let baseHop = latestMention.hop;
  if (
    params.replyToMsg &&
    params.replyToMsg.seq > lastOwnSeq &&
    params.replyToMsg.mentions.includes(params.agent)
  ) {
    baseHop = Math.max(baseHop, params.replyToMsg.hop);
  }

  const nextHop =
    latestMention.authorType === "human" && baseHop === 0 ? 1 : baseHop + 1;

  if (nextHop > LOOP_LIMITS.maxAgentHop) {
    return {
      allowed: false,
      reason: `Agent-to-agent hop budget (${LOOP_LIMITS.maxAgentHop}) exhausted; waiting for owner.`,
      code: "HOP_BUDGET_EXCEEDED",
    };
  }

  return { allowed: true, hop: nextHop };
}

// ---------------------------------------------------------------------------------------------
// B9: the turn gate for object writes. Object writes create no message, so
// the room's loop rules never see them; this gate is what stops two agents trading batches through
// a map. One batch per agent per artifact each time the owner looks.
// ---------------------------------------------------------------------------------------------

/** Request kinds an agent fulfils with a batch on the artifact they name. */
const OBJECT_REQUEST_KINDS: ReadonlySet<Doc<"requests">["kind"]> = new Set(["expand", "critique"]);

export type ObjectTurn =
  | {
      allowed: true;
      /**
       * Which rule admitted the batch: an open request, the owner's touch since the last batch, the first
       * batch, or (Tasks TB3, R3) an open task ticket on an artifact attached to its task.
       */
      by: "request" | "owner_touch" | "first" | "ticket";
      /** Every open request for this agent on this artifact: a batch, however admitted, fulfils all of them. */
      requestIds: Id<"requests">[];
      writer: Doc<"liveWriters"> | null;
    }
  | { allowed: false; code: "OBJECT_TURN"; reason: string; writer: Doc<"liveWriters"> | null };

/**
 * An agent may send one batch to an artifact when (1) an open, unexpired `expand` or `critique`
 * request addressed to it names the artifact; (2) the owner touched the artifact (the owner's edit, an
 * accept or reject, Mark seen, a message about it) strictly after the agent's last batch on it; or
 * (3) the agent has not sent a batch on it yet (creating the object was the owner's touch). Read-only:
 * the caller writes `liveWriters` and fulfils the requests once a version or proposal is stored.
 */
export async function checkObjectTurn(
  ctx: QueryCtx,
  params: {
    artifactId: Id<"artifacts">;
    row?: Doc<"liveDocs">;
    lastOwnerTouchAt?: number;
    agent: AgentHandle;
    now: number;
    /**
     * Tasks TB3: an open task ticket on an artifact attached to its task
     * grants exactly one batch, the way an open request does. Passed only by the task turn path
     * (`taskWrites.precheckTurnWrite`), which has checked the ticket; the `edit_artifact` tool never
     * passes it, so a ticket unlocks nothing outside `task_turn`.
     */
    grant?: "ticket";
  },
): Promise<ObjectTurn> {
  const writer = await ctx.db
    .query("liveWriters")
    .withIndex("by_artifactId_and_participant", (q) =>
      q.eq("artifactId", params.artifactId).eq("participant", params.agent),
    )
    .unique();
  // B9 review N6: this agent's own open requests (at most 10 by `requests.create`, plus any
  // `extract_due`), so another agent's requests on a busy artifact can never crowd them out.
  const open = await ctx.db
    .query("requests")
    .withIndex("by_target_and_status", (q) => q.eq("target", params.agent).eq("status", "open"))
    .take(40);
  // The expiry cron is hourly: a request past `expiresAt` no longer grants anything.
  const requestIds = open
    .filter((r) => r.artifactId === params.artifactId && OBJECT_REQUEST_KINDS.has(r.kind) && r.expiresAt > params.now)
    .map((r) => r._id);
  if (requestIds.length > 0) return { allowed: true, by: "request", requestIds, writer };
  if (params.grant === "ticket") return { allowed: true, by: "ticket", requestIds, writer };
  if (writer === null) return { allowed: true, by: "first", requestIds, writer };
  const ownerTouchAt = params.lastOwnerTouchAt ?? params.row?.lastOwnerTouchAt ?? 0;
  if (ownerTouchAt > writer.lastBatchAt) return { allowed: true, by: "owner_touch", requestIds, writer };
  return {
    allowed: false,
    code: "OBJECT_TURN",
    writer,
    reason: `Not your turn on this artifact: you already sent a batch (version ${writer.lastBatchVersion}) and the owner has not looked since. You get one batch each time they edit it, accepts or rejects a proposal, taps Mark seen or writes about it, or when check_in.waiting has a request for you on it. Do not retry; check in later.`,
  };
}
