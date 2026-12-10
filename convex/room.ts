/**
 * Ownership: Room, participant, and settings bootstrap helpers, atomic `seq`
 * allocation, message insertion, and serialization (`convex/room.ts`).
 */

import { ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { ensureFileSigningSecret } from "./signedTokens";
import { planMessagePush, planNeedsPush } from "./pushPlan";
import { queueRoomReplies } from "./runnerQueue";
import {
  AGENT_HANDLES,
  DEFAULT_HOST_DAILY_CAP_CENTS,
  hostHasEnded,
  readHostEndsAt,
  MAX_ACTIVE_ROOMS,
  PARTICIPANT_DEFAULTS,
  PARTICIPANT_HANDLES,
  PENDING_ACTION_TTL_MS,
  ROOM_MEMBER_HANDLES,
  UNREAD_CAP,
  extractMentions,
  hasControlOrBidiChars,
  sha256Hex,
  type AgentHandle,
  type ParticipantHandle,
  type RoomMemberHandle,
} from "./validation";

export const MAIN_ROOM_SLUG = "main";
export const MAIN_ROOM_NAME = "Parley";

export function getRoomMembers(room: Doc<"rooms">): RoomMemberHandle[] {
  if (room.members === undefined) {
    return [...ROOM_MEMBER_HANDLES];
  }
  const seen = new Set<RoomMemberHandle>();
  const out: RoomMemberHandle[] = [];
  for (const m of room.members) {
    if ((ROOM_MEMBER_HANDLES as readonly string[]).includes(m)) {
      const handle = m as RoomMemberHandle;
      if (!seen.has(handle)) {
        seen.add(handle);
        out.push(handle);
      }
    }
  }
  return out;
}

export function isRoomMember(
  room: Doc<"rooms">,
  handle: ParticipantHandle,
): boolean {
  if (handle === "owner") return true;
  return getRoomMembers(room).includes(handle as RoomMemberHandle);
}

export function getRoomOrder(room: Doc<"rooms">): number {
  return room.order ?? 0;
}

export function isRoomArchived(room: Doc<"rooms">): boolean {
  return room.archivedAt !== undefined;
}

export async function listActiveRoomsOrdered(
  ctx: QueryCtx,
  limit = MAX_ACTIVE_ROOMS + 1,
): Promise<Doc<"rooms">[]> {
  const active = await ctx.db
    .query("rooms")
    .withIndex("by_archivedAt_and_order", (q) => q.eq("archivedAt", undefined))
    .order("asc")
    .take(limit);
  return active.sort((a, b) => {
    const orderDiff = getRoomOrder(a) - getRoomOrder(b);
    return orderDiff !== 0 ? orderDiff : a.createdAt - b.createdAt;
  });
}

export async function countUnreadMessagesCapped(
  ctx: QueryCtx,
  roomId: Id<"rooms">,
  lastReadSeq: number,
  viewerHandle: ParticipantHandle,
): Promise<{ count: number; capped: boolean }> {
  let count = 0;
  for (const author of PARTICIPANT_HANDLES) {
    if (author === viewerHandle) continue;
    const remaining = UNREAD_CAP + 1 - count;
    // B12: an agent counts only what it may read (no aside, no answer sealed from it); the owner counts
    // every visible row but the owner's own.
    const rows =
      viewerHandle === "owner"
        ? await roomMessages(ctx, roomId, { author, visibleOnly: true, afterSeq: lastReadSeq }).order("asc").take(remaining)
        : await agentVisibleMessages(ctx, roomId, {
            reader: viewerHandle as AgentReader,
            author,
            afterSeq: lastReadSeq,
          })
            .order("asc")
            .take(remaining);
    count += rows.length;
    if (count > UNREAD_CAP) {
      return { count: UNREAD_CAP, capped: true };
    }
  }
  return { count, capped: false };
}

export function getActionPayloadTargets(
  type: Doc<"actions">["type"],
  payloadJson: string,
): { targets: AgentHandle[]; hasExplicitTargets: boolean } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payloadJson);
  } catch {
    return { targets: [], hasExplicitTargets: false };
  }
  if (!parsed || typeof parsed !== "object") {
    return { targets: [], hasExplicitTargets: false };
  }
  const obj = parsed as Record<string, unknown>;
  if (type === "ping_agent" && typeof obj.target === "string") {
    if ((AGENT_HANDLES as readonly string[]).includes(obj.target)) {
      return { targets: [obj.target as AgentHandle], hasExplicitTargets: true };
    }
  }
  if (type === "ask_everyone" && Array.isArray(obj.targets)) {
    const targets = obj.targets.filter(
      (t): t is AgentHandle =>
        typeof t === "string" && (AGENT_HANDLES as readonly string[]).includes(t),
    );
    return { targets, hasExplicitTargets: true };
  }
  return { targets: [], hasExplicitTargets: false };
}

export function getActionMembershipDenial(
  room: Doc<"rooms">,
  action: Pick<Doc<"actions">, "type" | "payload" | "proposedBy">,
): string | null {
  if (action.proposedBy === "host" && !isRoomMember(room, "host")) {
    return "Host is not a member of this room";
  }
  if (
    action.type === "mcp_tool_call" &&
    (AGENT_HANDLES as readonly string[]).includes(action.proposedBy) &&
    !isRoomMember(room, action.proposedBy as AgentHandle)
  ) {
    return `@${action.proposedBy} is not a member of this room`;
  }
  const { targets, hasExplicitTargets } = getActionPayloadTargets(
    action.type,
    action.payload,
  );
  for (const target of targets) {
    if (!isRoomMember(room, target)) {
      return `@${target} is not a member of this room`;
    }
  }
  if (
    action.type === "ask_everyone" &&
    !hasExplicitTargets &&
    !AGENT_HANDLES.some((h) => isRoomMember(room, h))
  ) {
    return "Room has no agent members to ask";
  }
  return null;
}

export async function getMainRoom(
  ctx: QueryCtx,
): Promise<Doc<"rooms"> | null> {
  return await ctx.db
    .query("rooms")
    .withIndex("by_slug", (q) => q.eq("slug", MAIN_ROOM_SLUG))
    .unique();
}

export async function getRoomSettings(
  ctx: QueryCtx,
  roomId: Id<"rooms">,
): Promise<Doc<"settings"> | null> {
  return await ctx.db
    .query("settings")
    .withIndex("by_roomId", (q) => q.eq("roomId", roomId))
    .unique();
}

/** Global settings row (stored on the main room). */
export async function getGlobalSettings(
  ctx: QueryCtx,
): Promise<Doc<"settings"> | null> {
  const main = await getMainRoom(ctx);
  if (main) {
    return await getRoomSettings(ctx, main._id);
  }
  const rows = await ctx.db.query("settings").take(1);
  return rows[0] ?? null;
}

/** Returns true if either the global pause or the specific room's pause is enabled. */
export async function isRoomEffectivelyPaused(
  ctx: QueryCtx,
  room: Doc<"rooms">,
): Promise<boolean> {
  if (room.paused) return true;
  const globalSettings = await getGlobalSettings(ctx);
  return globalSettings?.roomPaused ?? false;
}

/**
 * B12: who reads a room row on an agent path. An agent handle, or
 * Host. The owner never goes through these helpers: the owner reads every row the owner did not hide.
 */
export type AgentReader = AgentHandle | "host";

/**
 * B12: the one point check for a room message on every agent path (a read by id, a reply target, a
 * quote inset, a reaction target, a Make or Host source, an ask answer). A reader may see a room row
 * unless the owner hid it, it is the owner's aside, or it is another agent's answer sealed in an open blind ask.
 * A task thread row is never a room row. A row that fails reads exactly as a missing one.
 */
export function agentMayReadMessage(
  msg: Pick<Doc<"messages">, "hiddenAt" | "aside" | "sealed" | "author" | "taskId">,
  reader: AgentReader,
): boolean {
  if (msg.hiddenAt !== undefined || msg.aside !== undefined || !isRoomRow(msg)) return false;
  return msg.sealed === undefined || msg.author === reader;
}

/**
 * Audit #24, B12: the one range read of room messages an agent or Host may see:
 * not hidden, not an owner aside, not a task row or card, and not another agent's sealed answer, in
 * `seq` order after `afterSeq`. Every agent and Host read of room history goes through here. The
 * reader is required, so a new call site must say whose read it is.
 */
export function agentVisibleMessages(
  ctx: QueryCtx,
  roomId: Id<"rooms">,
  opts: { reader: AgentReader; author?: Doc<"messages">["author"]; afterSeq?: number },
) {
  const after = opts.afterSeq;
  const author = opts.author;
  const reader = opts.reader;
  // Tasks TB2: `taskId = undefined` keeps every task thread row out (it is a room read).
  // Review S6: a task's room card is written in the owner's voice (second person, "You stopped this task."),
  // so an agent never reads it: the filter keeps the card out of every agent and Host read.
  // B12: a sealed answer is the reader's own or nobody's (the filter runs before `take(n)`).
  if (author !== undefined) {
    return ctx.db
      .query("messages")
      .withIndex("by_roomId_and_taskId_and_author_and_hiddenAt_and_aside_and_seq", (q) => {
        const base = q
          .eq("roomId", roomId)
          .eq("taskId", undefined)
          .eq("author", author)
          .eq("hiddenAt", undefined)
          .eq("aside", undefined);
        return after !== undefined ? base.gt("seq", after) : base;
      })
      .filter((q) =>
        q.and(
          q.eq(q.field("taskCardId"), undefined),
          q.or(q.eq(q.field("sealed"), undefined), q.eq(q.field("author"), reader)),
        ),
      );
  }
  return ctx.db
    .query("messages")
    .withIndex("by_roomId_and_taskId_and_hiddenAt_and_aside_and_seq", (q) => {
      const base = q.eq("roomId", roomId).eq("taskId", undefined).eq("hiddenAt", undefined).eq("aside", undefined);
      return after !== undefined ? base.gt("seq", after) : base;
    })
    .filter((q) =>
      q.and(
        q.eq(q.field("taskCardId"), undefined),
        q.or(q.eq(q.field("sealed"), undefined), q.eq(q.field("author"), reader)),
      ),
    );
}

/**
 * B12: a quote inset is served to an agent only when the quoted row is one it may read. Otherwise the
 * quoting message is served without it (`reply_to: null`), as if it quoted nothing: the owner's quote of the owner's
 * own aside, or of an answer still sealed from this reader, never reaches it.
 */
export async function agentQuoteInsets<T extends { reply_to: string | null }>(
  ctx: QueryCtx,
  rows: T[],
  reader: AgentReader,
): Promise<T[]> {
  const out: T[] = [];
  const cache = new Map<string, boolean>();
  for (const r of rows) {
    if (r.reply_to === null) {
      out.push(r);
      continue;
    }
    let ok = cache.get(r.reply_to);
    if (ok === undefined) {
      const id = ctx.db.normalizeId("messages", r.reply_to);
      const quoted = id ? await ctx.db.get("messages", id) : null;
      ok = quoted !== null && agentMayReadMessage(quoted, reader);
      cache.set(r.reply_to, ok);
    }
    out.push(ok ? r : { ...r, reply_to: null });
  }
  return out;
}

/**
 * Tasks TB2: the one helper for every other room read of `messages` by
 * range (the owner feed, previews, unread counts, presence, the loop rules). It reads only room
 * rows: a task thread row (`taskId` set) is outside every range it builds, so it can never be
 * returned, counted, or crowd a `take(n)` window. `visibleOnly` leaves hidden rows out too. A task
 * thread is read only by naming the task (`taskThreadMessages`).
 */
export function roomMessages(
  ctx: QueryCtx,
  roomId: Id<"rooms">,
  opts: {
    author?: Doc<"messages">["author"];
    visibleOnly?: boolean;
    afterSeq?: number;
    beforeSeq?: number;
    seq?: number;
  } = {},
) {
  type Range = {
    gt: (f: "seq", v: number) => unknown;
    lt: (f: "seq", v: number) => unknown;
    eq: (f: "seq", v: number) => unknown;
  };
  const onSeq = <R>(base: R): R => {
    const b = base as unknown as Range;
    if (opts.seq !== undefined) return b.eq("seq", opts.seq) as R;
    if (opts.afterSeq !== undefined) return b.gt("seq", opts.afterSeq) as R;
    if (opts.beforeSeq !== undefined) return b.lt("seq", opts.beforeSeq) as R;
    return base;
  };
  const author = opts.author;
  if (opts.visibleOnly === true) {
    if (author !== undefined) {
      return ctx.db
        .query("messages")
        .withIndex("by_roomId_and_taskId_and_author_and_hiddenAt_and_seq", (q) =>
          onSeq(q.eq("roomId", roomId).eq("taskId", undefined).eq("author", author).eq("hiddenAt", undefined)),
        );
    }
    return ctx.db
      .query("messages")
      .withIndex("by_roomId_and_taskId_and_hiddenAt_and_seq", (q) =>
        onSeq(q.eq("roomId", roomId).eq("taskId", undefined).eq("hiddenAt", undefined)),
      );
  }
  if (author !== undefined) {
    return ctx.db
      .query("messages")
      .withIndex("by_roomId_and_taskId_and_author_and_seq", (q) =>
        onSeq(q.eq("roomId", roomId).eq("taskId", undefined).eq("author", author)),
      );
  }
  return ctx.db
    .query("messages")
    .withIndex("by_roomId_and_taskId_and_seq", (q) => onSeq(q.eq("roomId", roomId).eq("taskId", undefined)));
}

/** A task's thread rows, in task-local `seq` order (the only read path that returns them). */
export function taskThreadMessages(ctx: QueryCtx, taskId: Id<"tasks">, opts: { beforeSeq?: number } = {}) {
  return ctx.db.query("messages").withIndex("by_taskId_and_seq", (q) => {
    const base = q.eq("taskId", taskId);
    return opts.beforeSeq !== undefined ? base.lt("seq", opts.beforeSeq) : base;
  });
}

/** True for a room row; false for a task thread row, which a room path must treat as missing. */
export function isRoomRow(msg: Pick<Doc<"messages">, "taskId">): boolean {
  return msg.taskId === undefined;
}

/** Resolves a room for an owner query (omitted = main; archived rooms are readable). */
export async function resolveOwnerRoomQuery(
  ctx: QueryCtx,
  roomId?: Id<"rooms">,
): Promise<Doc<"rooms"> | null> {
  if (roomId !== undefined) {
    const room = await ctx.db.get("rooms", roomId);
    if (!room) {
      throw new ConvexError({
        code: "NOT_FOUND",
        message: "Room not found",
      });
    }
    return room;
  }
  return await getMainRoom(ctx);
}

/** Resolves a room for an owner mutation (omitted = main; rejects missing or archived unless allowed). */
export async function resolveOwnerRoomMutation(
  ctx: MutationCtx,
  roomId?: Id<"rooms">,
  opts?: { allowArchived?: boolean },
): Promise<Doc<"rooms">> {
  const main = await ensureRoomAndParticipants(ctx);
  if (roomId === undefined) {
    return main;
  }
  const room = await ctx.db.get("rooms", roomId);
  if (!room) {
    throw new ConvexError({
      code: "NOT_FOUND",
      message: "Room not found",
    });
  }
  if (!opts?.allowArchived && room.archivedAt !== undefined) {
    throw new ConvexError({
      code: "ROOM_ARCHIVED",
      message: "Room is archived",
    });
  }
  return room;
}

/** Generates a unique lowercase `[a-z0-9-]+` slug from a room name. */
export async function generateUniqueRoomSlug(
  ctx: QueryCtx,
  name: string,
): Promise<string> {
  const raw = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const base = raw.slice(0, 64) || "room";

  const existingBase = await ctx.db
    .query("rooms")
    .withIndex("by_slug", (q) => q.eq("slug", base))
    .unique();
  if (!existingBase) {
    return base;
  }

  for (let suffix = 2; suffix < 10_000; suffix += 1) {
    const candidate = `${base}-${suffix}`;
    const clash = await ctx.db
      .query("rooms")
      .withIndex("by_slug", (q) => q.eq("slug", candidate))
      .unique();
    if (!clash) {
      return candidate;
    }
  }
  throw new ConvexError({
    code: "CONFLICT",
    message: "Unable to allocate unique room slug",
  });
}

export async function ensureRoomAndParticipants(
  ctx: MutationCtx,
): Promise<Doc<"rooms">> {
  const now = Date.now();
  let room = await ctx.db
    .query("rooms")
    .withIndex("by_slug", (q) => q.eq("slug", MAIN_ROOM_SLUG))
    .unique();

  if (!room) {
    const roomId = await ctx.db.insert("rooms", {
      slug: MAIN_ROOM_SLUG,
      name: MAIN_ROOM_NAME,
      members: [...ROOM_MEMBER_HANDLES],
      order: 0,
      nextSeq: 1,
      paused: false,
      storageBytes: 0,
      createdAt: now,
      updatedAt: now,
    });
    const inserted = await ctx.db.get("rooms", roomId);
    if (!inserted) {
      throw new Error("Failed to create main room");
    }
    room = inserted;
  } else if (room.members === undefined || room.order === undefined) {
    await ctx.db.patch("rooms", room._id, {
      members: room.members ?? [...ROOM_MEMBER_HANDLES],
      order: room.order ?? 0,
    });
    const patched = await ctx.db.get("rooms", room._id);
    if (patched) {
      room = patched;
    }
  }
  await ensureFileSigningSecret(ctx);

  for (const handle of PARTICIPANT_HANDLES) {
    const seed = PARTICIPANT_DEFAULTS[handle];
    const existing = await ctx.db
      .query("participants")
      .withIndex("by_handle", (q) => q.eq("handle", seed.handle))
      .unique();
    if (!existing) {
      await ctx.db.insert("participants", {
        handle: seed.handle,
        kind: seed.kind,
        displayName: seed.displayName,
        accent: seed.accent,
        avatar: seed.initial,
        mode: seed.mode,
        paused: false,
        createdAt: now,
      });
    } else if (existing.accent === undefined || existing.avatar === undefined) {
      await ctx.db.patch("participants", existing._id, {
        accent: existing.accent ?? seed.accent,
        avatar: existing.avatar ?? seed.initial,
      });
    }
  }

  const existingSettings = await getRoomSettings(ctx, room._id);
  if (!existingSettings) {
    const hostStillActive = !hostHasEnded(readHostEndsAt(), now);
    await ctx.db.insert("settings", {
      roomId: room._id,
      roomPaused: room.paused,
      maker: hostStillActive ? "host" : "duet",
      hostEnabled: hostStillActive,
      hostDailyCapCents: DEFAULT_HOST_DAILY_CAP_CENTS,
      updatedAt: now,
    });
  }

  return room;
}

export async function getParticipantByHandle(
  ctx: QueryCtx,
  handle: ParticipantHandle,
): Promise<Doc<"participants"> | null> {
  return await ctx.db
    .query("participants")
    .withIndex("by_handle", (q) => q.eq("handle", handle))
    .unique();
}

export async function allocateNextSeq(
  ctx: MutationCtx,
  room: Doc<"rooms">,
): Promise<number> {
  const fresh = await ctx.db.get("rooms", room._id);
  const seq = fresh ? fresh.nextSeq : room.nextSeq;
  await ctx.db.patch("rooms", room._id, {
    nextSeq: seq + 1,
    updatedAt: Date.now(),
  });
  room.nextSeq = seq + 1;
  return seq;
}

/**
 * Resolves a `reply_to` (a message id or a room `seq`) in a room. A hidden row, a task thread row and
 * a row that does not exist all answer `null` (no existence oracle). B12: for an agent (`reader`),
 * so does any row it may not read (the owner's aside, another agent's sealed answer); the owner may quote the owner's own
 * aside (`reader` omitted on owner paths), and the quote is then shown to the owner only.
 */
export async function resolveReplyToMessage(
  ctx: QueryCtx,
  roomId: Id<"rooms">,
  replyToRaw: string | undefined,
  reader?: AgentReader,
): Promise<Doc<"messages"> | null> {
  if (!replyToRaw) {
    return null;
  }
  const usable = (msg: Doc<"messages"> | null): Doc<"messages"> | null => {
    // A hidden message must look exactly like a missing one (no existence oracle). So must a task
    // thread row: a room post never replies to one (Tasks TB2).
    if (!msg || msg.roomId !== roomId || msg.hiddenAt !== undefined || !isRoomRow(msg)) return null;
    if (reader !== undefined && !agentMayReadMessage(msg, reader)) return null;
    return msg;
  };
  const normalizedId = ctx.db.normalizeId("messages", replyToRaw);
  if (normalizedId) {
    return usable(await ctx.db.get("messages", normalizedId));
  }
  if (/^\d+$/.test(replyToRaw)) {
    const seqNum = Number(replyToRaw);
    if (Number.isSafeInteger(seqNum) && seqNum > 0) {
      return usable(await roomMessages(ctx, roomId, { seq: seqNum }).unique());
    }
  }
  return null;
}

export type InsertRoomMessageParams = {
  room: Doc<"rooms">;
  author: ParticipantHandle;
  authorId?: Id<"participants">;
  authorType: "human" | "agent";
  text: string;
  replyTo?: Id<"messages">;
  artifactId?: Id<"artifacts">;
  artifactVersion?: number;
  askId?: Id<"asks">;
  topic?: string;
  via: "app" | "mcp" | "rest" | "paste" | "host" | "cli";
  clientId?: string;
  idempotencyKey?: string;
  idempotencyPayloadHash?: string;
  hop: number;
  createdAt: number;
  /** B4: question cards and answer slips carry no mentions, so they can never wake or unlock anyone. */
  noMentions?: boolean;
  questionId?: Id<"questions">;
  answerToQuestionId?: Id<"questions">;
  /** B9: an owner message about an artifact (and a node of it): a touch for the turn gate. */
  aboutArtifactId?: Id<"artifacts">;
  aboutNodeId?: string;
  /**
   * B12: the owner's aside. Stored as `aside: true`, with no mentions (the `@name` stays
   * plain text), and it wakes nothing: the insert returns before the reply queue and every hook below.
   */
  aside?: true;
  /** B12: an answer to an open blind ask: sealed from the other agents, with no mentions. */
  sealed?: true;
};

export async function insertRoomMessage(
  ctx: MutationCtx,
  params: InsertRoomMessageParams,
): Promise<{
  messageId: Id<"messages">;
  seq: number;
  mentions: ParticipantHandle[];
  hasControlChars: boolean;
}> {
  const seq = await allocateNextSeq(ctx, params.room);
  const mentions = params.noMentions || params.aside || params.sealed ? [] : extractMentions(params.text);
  const hasControlChars = hasControlOrBidiChars(params.text);

  let authorId = params.authorId;
  if (!authorId) {
    const participantDoc = await getParticipantByHandle(ctx, params.author);
    if (participantDoc) {
      authorId = participantDoc._id;
    }
  }

  const messageId = await ctx.db.insert("messages", {
    roomId: params.room._id,
    seq,
    author: params.author,
    ...(authorId !== undefined ? { authorId } : {}),
    authorType: params.authorType,
    text: params.text,
    ...(params.replyTo !== undefined ? { replyTo: params.replyTo } : {}),
    mentions,
    ...(params.artifactId !== undefined ? { artifactId: params.artifactId } : {}),
    ...(params.artifactVersion !== undefined
      ? { artifactVersion: params.artifactVersion }
      : {}),
    ...(params.askId !== undefined ? { askId: params.askId } : {}),
    ...(params.topic !== undefined ? { topic: params.topic } : {}),
    ...(params.aboutArtifactId !== undefined ? { aboutArtifactId: params.aboutArtifactId } : {}),
    ...(params.aboutNodeId !== undefined ? { aboutNodeId: params.aboutNodeId } : {}),
    via: params.via,
    ...(params.clientId !== undefined ? { clientId: params.clientId } : {}),
    status: "sent",
    ...(params.idempotencyKey !== undefined
      ? { idempotencyKey: params.idempotencyKey }
      : {}),
    ...(params.idempotencyPayloadHash !== undefined
      ? { idempotencyPayloadHash: params.idempotencyPayloadHash }
      : {}),
    hasControlChars,
    hop: params.hop,
    createdAt: params.createdAt,
    ...(params.questionId !== undefined ? { questionId: params.questionId } : {}),
    ...(params.answerToQuestionId !== undefined
      ? { answerToQuestionId: params.answerToQuestionId }
      : {}),
    ...(params.aside ? { aside: true as const } : {}),
    ...(params.sealed ? { sealed: true as const } : {}),
  });

  // B12: an aside reaches no agent: no mention row and no runner wake (its mentions are [] already;
  // this guard keeps it so if that ever changes). B11's planner gets the flag below and never alerts on it.
  if (!params.aside) {
    for (const target of mentions) {
      if (target !== params.author) {
        await ctx.db.insert("messageMentions", {
          roomId: params.room._id,
          target,
          messageId,
          seq,
          authorType: params.authorType,
          hop: params.hop,
        });
      }
    }
    // Tasks TB6 (ruling 4): an @mention of a runner seat queues its reply, under the room's own loop rules.
    // No read at all unless an agent is mentioned; nothing is queued while the runner is off.
    // A Make draft (`topic: "make:<kind>"`) is not a chat turn: the agent answers it with `post_artifact`, which
    // needs the agent to still be "addressed", and a tool-less text reply from the runner would use that up.
    // The same goes for an owner message about an artifact (`aboutArtifactId`, "@duet expand this map"): the agent
    // answers it with its edit tools (TB6 review S4).
    if (mentions.length > 0 && !(params.topic?.startsWith("make:") ?? false) && params.aboutArtifactId === undefined) {
      await queueRoomReplies(ctx, { room: params.room, messageId, author: params.author, mentions, now: params.createdAt });
    }
  }
  // B11: the planner on the message-insert path (agent messages; returns at once while push is off).
  await planMessagePush(ctx, {
    room: params.room,
    messageId,
    author: params.author,
    authorType: params.authorType,
    via: params.via,
    mentions,
    replyTo: params.replyTo,
    questionId: params.questionId,
    topic: params.topic,
    aside: params.aside === true,
    now: params.createdAt,
  });

  return { messageId, seq, mentions, hasControlChars };
}

export type SerializedMessage = {
  id: string;
  seq: number;
  author: ParticipantHandle;
  author_type: "human" | "agent";
  text: string;
  reply_to: string | null;
  mentions: ParticipantHandle[];
  artifact_id: string | null;
  artifact_version: number | null;
  topic: string | null;
  via: string;
  has_control_chars: boolean;
  created_at: number;
  /** Set on a question card (ask_owner), so an agent can tell it from prose. */
  question_id?: string;
  /** Set on the owner's answer slip: the text is an option or words picked in answer to that card. */
  answer_to_question_id?: string;
};

/** Served text of an owner answer slip says what it is, so other agents never read an agent's option text as the owner's prose. */
export const ANSWER_SLIP_TEXT_PREFIX = "Answer to a question card: ";

export function serializeMessage(msg: Doc<"messages">): SerializedMessage {
  return {
    id: msg._id,
    seq: msg.seq,
    author: msg.author,
    author_type: msg.authorType,
    text: msg.answerToQuestionId !== undefined ? `${ANSWER_SLIP_TEXT_PREFIX}${msg.text}` : msg.text,
    reply_to: msg.replyTo ?? null,
    mentions: msg.mentions,
    artifact_id: msg.artifactId ?? null,
    artifact_version: msg.artifactVersion ?? null,
    topic: msg.topic ?? null,
    via: msg.via,
    has_control_chars: msg.hasControlChars ?? hasControlOrBidiChars(msg.text),
    created_at: msg.createdAt,
    ...(msg.questionId !== undefined ? { question_id: msg.questionId } : {}),
    ...(msg.answerToQuestionId !== undefined ? { answer_to_question_id: msg.answerToQuestionId } : {}),
  };
}

/**
 * Creates a pending owner action bound to the SHA-256 of its payload with an expiry.
 * Groundwork only: nothing executes on approval yet (approve just flips status).
 */
export async function insertPendingAction(
  ctx: MutationCtx,
  input: {
    roomId: Id<"rooms">;
    type: Doc<"actions">["type"];
    payload: string;
    proposedBy: Doc<"actions">["proposedBy"];
    messageId?: Id<"messages">;
    now?: number;
    ttlMs?: number;
  },
): Promise<Id<"actions">> {
  const now = input.now ?? Date.now();
  const actionId = await ctx.db.insert("actions", {
    roomId: input.roomId,
    type: input.type,
    payload: input.payload,
    payloadHash: await sha256Hex(input.payload),
    proposedBy: input.proposedBy,
    status: "pending",
    expiresAt: now + (input.ttlMs ?? PENDING_ACTION_TTL_MS),
    ...(input.messageId !== undefined ? { messageId: input.messageId } : {}),
    createdAt: now,
  });
  // MAC13: the proposer's own message in this room is the approval's card. Marked so `rooms.list` can tell it from any other
  // message without reading actions. The owner's own asks are not marked (they never alert), nor someone else's message an id names.
  if (input.messageId !== undefined && input.proposedBy !== "owner") {
    const card = await ctx.db.get("messages", input.messageId);
    if (card && card.roomId === input.roomId && card.author === input.proposedBy && card.approvalCard !== true) {
      await ctx.db.patch("messages", input.messageId, { approvalCard: true });
    }
  }
  // B11: a new Needs-you row (the owner's own actions never push).
  await planNeedsPush(ctx, {
    source: input.type === "mcp_tool_call" ? "connection_call" : "action",
    agent: input.proposedBy,
    roomId: input.roomId,
    now,
  });
  return actionId;
}

/** True when this ask's question message is one the agent may answer (not hidden, not an aside). */
async function askQuestionVisible(ctx: QueryCtx, ask: Doc<"asks">): Promise<boolean> {
  const askMsg = await ctx.db.get("messages", ask.messageId);
  // The agent cannot see a hidden question, so its next post is not an answer to it.
  return askMsg !== null && askMsg.hiddenAt === undefined && askMsg.aside === undefined;
}

/**
 * Which ask an agent's next room post answers, read before the post is written (B12: a blind ask's
 * answer is written sealed and with no mentions, so the choice must be known first). The ask is the
 * one named explicitly (`askId`, a reply to the question, topic `ask:<id>`), else the most recent
 * open ask in the room that targets this agent and that it has not answered. A closed ask, a hidden
 * question, an ask not asking this agent and one it already answered take no answer.
 */
export async function pickAskForAnswer(
  ctx: QueryCtx,
  params: {
    roomId: Id<"rooms">;
    agent: AgentHandle;
    explicitAskId?: Id<"asks">;
    replyToMsg?: Doc<"messages"> | null;
    topic?: string;
  },
): Promise<Doc<"asks"> | null> {
  // B12 review: a rundown (the keeper's daily post) is never an answer. Taken as one, it would be
  // sealed from the room, and the agent's real answer after it would land unsealed.
  if (params.topic === "rundown") return null;
  let ask: Doc<"asks"> | null = null;

  if (params.explicitAskId) {
    const found = await ctx.db.get("asks", params.explicitAskId);
    if (found && found.roomId === params.roomId) ask = found;
  }

  if (!ask && params.replyToMsg?.askId) {
    const found = await ctx.db.get("asks", params.replyToMsg.askId);
    if (found && found.roomId === params.roomId) ask = found;
  }

  if (!ask && params.topic?.startsWith("ask:")) {
    const rawId = params.topic.slice("ask:".length).trim();
    const norm = ctx.db.normalizeId("asks", rawId);
    if (norm) {
      const found = await ctx.db.get("asks", norm);
      if (found && found.roomId === params.roomId) ask = found;
    }
  }

  if (!ask) {
    const recentAsks = await ctx.db
      .query("asks")
      .withIndex("by_roomId_and_createdAt", (q) => q.eq("roomId", params.roomId))
      .order("desc")
      .take(10);
    for (const candidate of recentAsks) {
      // B12: a closed ask takes no late answer; look past it to an older open one.
      if (candidate.closedAt !== undefined) continue;
      if (!candidate.targets.includes(params.agent) || params.agent in candidate.answers) continue;
      if (!(await askQuestionVisible(ctx, candidate))) continue;
      ask = candidate;
      break;
    }
  }

  if (!ask || ask.closedAt !== undefined || !ask.targets.includes(params.agent)) return null;
  if (params.agent in ask.answers) return null;
  // Explicit paths (askId / topic `ask:<id>`) must not attach answers to a hidden question either.
  if (!(await askQuestionVisible(ctx, ask))) return null;
  return ask;
}

/** B12: an answer to this ask is written sealed (a blind ask that is still open). */
export function answerSealedFor(ask: Doc<"asks"> | null): boolean {
  return ask !== null && ask.blind === true && ask.closedAt === undefined;
}

/** B12: the ask's answers in arrival order (stored at capture; older asks fall back to `seq` order). */
export async function askArrivals(
  ctx: QueryCtx,
  ask: Doc<"asks">,
): Promise<Array<{ participant: AgentHandle; messageId: Id<"messages">; answeredAt: number }>> {
  if (ask.arrivals !== undefined) return ask.arrivals;
  const rows: Array<{ participant: AgentHandle; messageId: Id<"messages">; answeredAt: number; seq: number }> = [];
  for (const [participant, messageId] of Object.entries(ask.answers)) {
    const msg = await ctx.db.get("messages", messageId);
    rows.push({ participant: participant as AgentHandle, messageId, answeredAt: msg?.createdAt ?? 0, seq: msg?.seq ?? Number.MAX_SAFE_INTEGER });
  }
  rows.sort((a, b) => a.seq - b.seq);
  return rows.map(({ participant, messageId, answeredAt }) => ({ participant, messageId, answeredAt }));
}

/**
 * B12: closes an ask (the owner's tap, or every asked agent is in). Idempotent. Every sealed answer is opened
 * at once, so from now on every agent in the room reads them, in the order they came in. The targets
 * with no answer are named absent. Returns null when it was already closed.
 */
export async function closeAsk(
  ctx: MutationCtx,
  ask: Doc<"asks">,
  now: number,
): Promise<{ closedAt: number; absent: AgentHandle[] } | null> {
  if (ask.closedAt !== undefined) return null;
  await ctx.db.patch("asks", ask._id, { closedAt: now, updatedAt: now });
  for (const messageId of Object.values(ask.answers)) {
    const msg = await ctx.db.get("messages", messageId);
    if (msg && msg.sealed !== undefined) await ctx.db.patch("messages", messageId, { sealed: undefined });
  }
  return { closedAt: now, absent: ask.targets.filter((t) => !(t in ask.answers)) };
}

/**
 * Records an agent's post as its answer to `ask` (chosen by `pickAskForAnswer` before the post was
 * written). B12: the arrival is appended (its number never changes), and a blind ask closes by itself
 * once every asked agent is in.
 */
export async function recordAskAnswer(
  ctx: MutationCtx,
  ask: Doc<"asks">,
  params: { agent: AgentHandle; messageId: Id<"messages">; now: number },
): Promise<Id<"asks">> {
  const answers = { ...ask.answers, [params.agent]: params.messageId };
  const arrivals = [...(await askArrivals(ctx, ask)), { participant: params.agent, messageId: params.messageId, answeredAt: params.now }];
  await ctx.db.patch("asks", ask._id, { answers, arrivals, updatedAt: params.now });
  await ctx.db.patch("messages", params.messageId, { askId: ask._id });
  const room = await ctx.db.get("rooms", ask.roomId);
  if (room !== null && blindAskSettled({ ...ask, answers }, room)) {
    await closeAsk(ctx, { ...ask, answers, arrivals }, params.now);
  }
  return ask._id;
}

/**
 * B12 review: an open blind ask is settled once every asked agent still in the room has answered.
 * An asked agent the owner removed can no longer answer (it cannot post here), so it is not waited for: it
 * is named absent at the reveal, like any agent that never answered.
 */
function blindAskSettled(ask: Doc<"asks">, room: Doc<"rooms">): boolean {
  return ask.blind === true && ask.closedAt === undefined && ask.targets.every((t) => t in ask.answers || !isRoomMember(room, t));
}

/**
 * B12 review: after the owner removes agents from a room, an open blind ask that now waits on nobody still
 * in the room reveals at once. Bounded: the room's 20 newest asks (an agent's post is matched against
 * the 10 newest).
 */
export async function closeSettledBlindAsks(ctx: MutationCtx, room: Doc<"rooms">, now: number): Promise<void> {
  const recent = await ctx.db
    .query("asks")
    .withIndex("by_roomId_and_createdAt", (q) => q.eq("roomId", room._id))
    .order("desc")
    .take(20);
  for (const ask of recent) {
    if (blindAskSettled(ask, room)) await closeAsk(ctx, ask, now);
  }
}
