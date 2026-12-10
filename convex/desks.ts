/**
 * Ownership: Desks (`convex/desks.ts`): `desks`, `deskPosts`, `jobListings`.
 * The owner's side (who keeps each desk, the Growth plan, Keep and Dismiss on a
 * Jobs listing, the desk pages) and the one write path the keeper's `post_desk` shares
 * (`recordDeskPost`). The server never fetches an address a post carries.
 *
 * Jobs rules: listings live in `jobListings` only. No query that feeds Due, This week, Needs you
 * or any count reads that table; `today.get` shows Jobs last and as a sentence; a Jobs post plans
 * no alert and sends nothing. The only readers of `jobListings` are this file's owner queries and
 * the keeper's own post (which upserts by address).
 */

import { ConvexError, v } from "convex/values";
import {
  DESK_KEYS,
  DESK_LIMITS,
  hostOf,
  nyDayKeyOf,
  nyWallToMs,
  sha256Hex,
  storedDeskPayload,
  summarizeDeskPost,
  type DeskPayload,
  type JobListingInput,
} from "@parley/core";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { ownerMutation, ownerQuery } from "./ownerGuard";
import { ensureRoomAndParticipants, getMainRoom, getParticipantByHandle, isRoomMember } from "./room";
import { agentHandleValidator, deskKeyValidator, jobListingStateValidator } from "./schema";
import type { AgentHandle } from "./validation";

type DeskKey = (typeof DESK_KEYS)[number];

export async function getDeskRow(ctx: QueryCtx, key: DeskKey): Promise<Doc<"desks"> | null> {
  return await ctx.db
    .query("desks")
    .withIndex("by_key", (q) => q.eq("key", key))
    .first();
}

/** The room a desk uses: the one the owner chose, else Main. */
export async function getDeskRoom(ctx: QueryCtx, desk: Doc<"desks"> | null): Promise<Doc<"rooms"> | null> {
  if (desk?.roomId !== undefined) return await ctx.db.get("rooms", desk.roomId);
  return await getMainRoom(ctx);
}

/** Posts this desk has taken since the start of the New York day of `now` (bounded read). */
export async function countDeskPostsToday(ctx: QueryCtx, key: DeskKey, now: number): Promise<number> {
  const dayStart = nyWallToMs(nyDayKeyOf(now), 0, 0) ?? now - 86_400_000;
  const rows = await ctx.db
    .query("deskPosts")
    .withIndex("by_desk_and_createdAt", (q) => q.eq("desk", key).gte("createdAt", dayStart))
    .take(DESK_LIMITS.postsPerDay + 1);
  return rows.length;
}

// ---------------------------------------------------------------------------------------------
// Summaries shared with `today.get` / `today.summary`.
// ---------------------------------------------------------------------------------------------

const summaryValidator = v.union(
  v.object({
    kind: v.literal("growth"),
    lead: v.string(),
    meter: v.union(v.null(), v.object({ done: v.number(), total: v.number(), label: v.string() })),
    note: v.union(v.string(), v.null()),
    planArtifactId: v.union(v.string(), v.null()),
  }),
  v.object({
    kind: v.literal("news"),
    total: v.number(),
    headlines: v.array(v.object({ headline: v.string(), why: v.string(), host: v.string() })),
  }),
  v.object({ kind: v.literal("jobs"), sentence: v.string() }),
);

export const deskSummaryValidator = v.object({
  key: deskKeyValidator,
  keeper: v.union(agentHandleValidator, v.null()),
  roomId: v.union(v.id("rooms"), v.null()),
  planArtifactId: v.union(v.id("artifacts"), v.null()),
  latest: v.union(
    v.null(),
    v.object({
      id: v.id("deskPosts"),
      author: agentHandleValidator,
      /** What was stored. Jobs: the sentence only, never a listing. */
      payload: v.string(),
      createdAt: v.number(),
    }),
  ),
  summary: v.union(v.null(), summaryValidator),
});

export async function loadDeskSummaries(ctx: QueryCtx) {
  const out = [];
  for (const key of DESK_KEYS) {
    const desk = await getDeskRow(ctx, key);
    const post = await ctx.db
      .query("deskPosts")
      .withIndex("by_desk_and_createdAt", (q) => q.eq("desk", key))
      .order("desc")
      .first();
    out.push({
      key,
      keeper: desk?.keeper ?? null,
      roomId: desk?.roomId ?? null,
      planArtifactId: desk?.planArtifactId ?? null,
      latest: post ? { id: post._id, author: post.author, payload: post.payload, createdAt: post.createdAt } : null,
      summary: post ? summarizeDeskPost(key, post.payload) : null,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The keeper's write.
// ---------------------------------------------------------------------------------------------

export type JobsPlan = {
  inserts: Array<{ hash: string; listing: JobListingInput }>;
  updates: Array<{ row: Doc<"jobListings">; listing: JobListingInput }>;
  /** Listings that are not dismissed now (new plus kept), bounded. */
  openBefore: number;
};

/** Reads only: which listings are new, which update a kept or new row; a dismissed one is skipped. */
export async function planJobListings(ctx: QueryCtx, listings: readonly JobListingInput[]): Promise<JobsPlan> {
  const plan: JobsPlan = { inserts: [], updates: [], openBefore: 0 };
  const seen = new Set<string>();
  for (const listing of listings) {
    const hash = await sha256Hex(listing.url);
    if (seen.has(hash)) continue;
    seen.add(hash);
    const row = await ctx.db
      .query("jobListings")
      .withIndex("by_urlHash", (q) => q.eq("urlHash", hash))
      .first();
    // A dismissed listing stays dismissed; a kept one stays kept (the owner's taps outlast the agent's re-post).
    if (!row) plan.inserts.push({ hash, listing });
    else if (row.state !== "dismissed") plan.updates.push({ row, listing });
  }
  for (const state of ["new", "kept"] as const) {
    const rows = await ctx.db
      .query("jobListings")
      .withIndex("by_state_and_updatedAt", (q) => q.eq("state", state))
      .take(DESK_LIMITS.jobsOpenMax + 1);
    plan.openBefore += rows.length;
  }
  return plan;
}

export type DeskPostOutcome = {
  postId: Id<"deskPosts">;
  /** Growth only: `set` (first plan), `unchanged`, or `needs_owner` (a different plan waits for the owner's tap). */
  plan?: "set" | "unchanged" | "needs_owner";
};

/**
 * Writes one desk post. The caller has already checked everything (keeper, room, limits, the plan
 * artifact, the Jobs cap); this only writes. Makes no fetch, schedules nothing, files no due item.
 */
export async function recordDeskPost(
  ctx: MutationCtx,
  args: {
    desk: Doc<"desks"> | null;
    post: DeskPayload;
    author: AgentHandle;
    now: number;
    jobsPlan?: JobsPlan;
    planArtifactId?: Id<"artifacts">;
  },
): Promise<DeskPostOutcome> {
  const { post, author, now } = args;
  const key = post.desk;
  const postId = await ctx.db.insert("deskPosts", {
    desk: key,
    author,
    payload: storedDeskPayload(post),
    createdAt: now,
  });

  // Keep the newest 14.
  const all = await ctx.db
    .query("deskPosts")
    .withIndex("by_desk_and_createdAt", (q) => q.eq("desk", key))
    .order("desc")
    .take(DESK_LIMITS.postsKept + 6);
  for (const old of all.slice(DESK_LIMITS.postsKept)) await ctx.db.delete("deskPosts", old._id);

  let plan: DeskPostOutcome["plan"];
  if (post.desk === "growth" && args.planArtifactId !== undefined && args.desk) {
    if (args.desk.planArtifactId === undefined) {
      await ctx.db.patch("desks", args.desk._id, { planArtifactId: args.planArtifactId, updatedAt: now });
      plan = "set";
    } else {
      plan = args.desk.planArtifactId === args.planArtifactId ? "unchanged" : "needs_owner";
    }
  }

  if (post.desk === "jobs" && args.jobsPlan) {
    for (const { hash, listing } of args.jobsPlan.inserts) {
      await ctx.db.insert("jobListings", {
        urlHash: hash,
        url: listing.url,
        role: listing.role,
        company: listing.company,
        ...(listing.place !== undefined ? { place: listing.place } : {}),
        ...(listing.fit !== undefined ? { fit: listing.fit } : {}),
        ...(listing.closes_day !== undefined ? { closesDay: listing.closes_day } : {}),
        state: "new",
        postedBy: author,
        firstSeenAt: now,
        updatedAt: now,
      });
    }
    for (const { row, listing } of args.jobsPlan.updates) {
      const next = {
        role: listing.role,
        company: listing.company,
        place: listing.place ?? row.place,
        fit: listing.fit ?? row.fit,
        closesDay: listing.closes_day ?? row.closesDay,
      };
      const changed =
        next.role !== row.role ||
        next.company !== row.company ||
        next.place !== row.place ||
        next.fit !== row.fit ||
        next.closesDay !== row.closesDay;
      // An identical re-post writes nothing, so a row's `updatedAt` moves only when what the owner sees moves.
      if (changed) await ctx.db.patch("jobListings", row._id, { ...next, updatedAt: now });
    }
  }

  return plan !== undefined ? { postId, plan } : { postId };
}

// ---------------------------------------------------------------------------------------------
// Owner API.
// ---------------------------------------------------------------------------------------------

/** The three desks with their keeper, room, plan and latest post. */
export const list = ownerQuery({
  args: {},
  returns: v.array(deskSummaryValidator),
  handler: async (ctx) => await loadDeskSummaries(ctx),
});

const listingViewValidator = v.object({
  id: v.id("jobListings"),
  role: v.string(),
  company: v.string(),
  place: v.union(v.string(), v.null()),
  fit: v.union(v.string(), v.null()),
  closesDay: v.union(v.string(), v.null()),
  url: v.string(),
  host: v.string(),
  state: jobListingStateValidator,
  postedBy: agentHandleValidator,
  firstSeenAt: v.number(),
  updatedAt: v.number(),
});

function listingView(row: Doc<"jobListings">) {
  return {
    id: row._id,
    role: row.role,
    company: row.company,
    place: row.place ?? null,
    fit: row.fit ?? null,
    closesDay: row.closesDay ?? null,
    url: row.url,
    host: hostOf(row.url),
    state: row.state,
    postedBy: row.postedBy,
    firstSeenAt: row.firstSeenAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * One desk's page: the desk, its last 14 posts (newest first) and, for Growth, the plan artifact's
 * title. For Jobs, the listings in two lists, New and Kept, with no count anywhere.
 */
export const get = ownerQuery({
  args: { key: deskKeyValidator },
  returns: v.object({
    desk: deskSummaryValidator,
    roomName: v.union(v.string(), v.null()),
    posts: v.array(
      v.object({
        id: v.id("deskPosts"),
        author: agentHandleValidator,
        createdAt: v.number(),
        payload: v.string(),
        summary: v.union(v.null(), summaryValidator),
      }),
    ),
    plan: v.union(v.null(), v.object({ id: v.id("artifacts"), title: v.string() })),
    jobs: v.union(v.null(), v.object({ new: v.array(listingViewValidator), kept: v.array(listingViewValidator) })),
  }),
  handler: async (ctx, args) => {
    const desk = (await loadDeskSummaries(ctx)).find((d) => d.key === args.key)!;
    const room = await getDeskRoom(ctx, await getDeskRow(ctx, args.key));
    const rows = await ctx.db
      .query("deskPosts")
      .withIndex("by_desk_and_createdAt", (q) => q.eq("desk", args.key))
      .order("desc")
      .take(DESK_LIMITS.postsKept);
    const plan = desk.planArtifactId ? await ctx.db.get("artifacts", desk.planArtifactId) : null;
    let jobs = null;
    if (args.key === "jobs") {
      const newRows = await ctx.db
        .query("jobListings")
        .withIndex("by_state_and_updatedAt", (q) => q.eq("state", "new"))
        .order("desc")
        .take(DESK_LIMITS.jobsOpenMax);
      const keptRows = await ctx.db
        .query("jobListings")
        .withIndex("by_state_and_updatedAt", (q) => q.eq("state", "kept"))
        .order("desc")
        .take(DESK_LIMITS.jobsOpenMax);
      jobs = { new: newRows.map(listingView), kept: keptRows.map(listingView) };
    }
    return {
      desk,
      roomName: room?.name ?? null,
      posts: rows.map((p) => ({
        id: p._id,
        author: p.author,
        createdAt: p.createdAt,
        payload: p.payload,
        summary: summarizeDeskPost(args.key, p.payload),
      })),
      plan: plan ? { id: plan._id, title: plan.title } : null,
      jobs,
    };
  },
});

/**
 * Picks (or clears) a desk's keeper, and optionally the room its composer talks in (default Main).
 * The keeper must be an agent that can call tools (a Ping or paste agent cannot keep a desk, and
 * Host cannot at all) and must be a member of the desk's room.
 */
export const setKeeper = ownerMutation({
  args: {
    key: deskKeyValidator,
    keeper: v.union(agentHandleValidator, v.null()),
    roomId: v.optional(v.id("rooms")),
  },
  returns: v.object({
    key: deskKeyValidator,
    keeper: v.union(agentHandleValidator, v.null()),
    roomId: v.id("rooms"),
  }),
  handler: async (ctx, args) => {
    const main = await ensureRoomAndParticipants(ctx);
    const existing = await getDeskRow(ctx, args.key);
    const roomId = args.roomId ?? existing?.roomId ?? main._id;
    const room = await ctx.db.get("rooms", roomId);
    if (!room) throw new ConvexError({ code: "NOT_FOUND", message: "Room not found" });
    if (room.archivedAt !== undefined) {
      throw new ConvexError({ code: "ROOM_ARCHIVED", message: "That room is archived; pick another." });
    }
    if (args.keeper !== null) {
      const participant = await getParticipantByHandle(ctx, args.keeper);
      if (!participant || participant.mode !== "connected") {
        throw new ConvexError({
          code: "CANNOT_KEEP",
          message: "That agent is reached by Ping or paste and has no tool to post a desk. Pick an agent that connects.",
        });
      }
      if (!isRoomMember(room, args.keeper)) {
        throw new ConvexError({
          code: "NOT_A_MEMBER",
          message: `@${args.keeper} is not a member of ${room.name}. Add them to the room first, or pick another room.`,
        });
      }
    }
    const now = Date.now();
    const roomChanged = existing?.roomId !== undefined && existing.roomId !== roomId;
    if (existing) {
      await ctx.db.patch("desks", existing._id, {
        keeper: args.keeper ?? undefined,
        roomId,
        // A plan from another room cannot stay the desk's plan.
        ...(roomChanged ? { planArtifactId: undefined } : {}),
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("desks", {
        key: args.key,
        ...(args.keeper !== null ? { keeper: args.keeper } : {}),
        roomId,
        updatedAt: now,
      });
    }
    return { key: args.key, keeper: args.keeper, roomId };
  },
});

/** The owner's tap: makes `artifactId` the Growth plan (replacing one needs this), or clears it. */
export const setPlan = ownerMutation({
  args: { artifactId: v.union(v.id("artifacts"), v.null()) },
  returns: v.object({ planArtifactId: v.union(v.id("artifacts"), v.null()) }),
  handler: async (ctx, args) => {
    const main = await ensureRoomAndParticipants(ctx);
    const existing = await getDeskRow(ctx, "growth");
    const room = await getDeskRoom(ctx, existing);
    if (args.artifactId !== null) {
      const artifact = await ctx.db.get("artifacts", args.artifactId);
      if (!artifact || artifact.roomId !== (room?._id ?? main._id)) {
        throw new ConvexError({ code: "NOT_FOUND", message: "That plan is not in the Growth desk's room." });
      }
    }
    const now = Date.now();
    if (existing) {
      await ctx.db.patch("desks", existing._id, { planArtifactId: args.artifactId ?? undefined, updatedAt: now });
    } else {
      await ctx.db.insert("desks", {
        key: "growth",
        roomId: main._id,
        ...(args.artifactId !== null ? { planArtifactId: args.artifactId } : {}),
        updatedAt: now,
      });
    }
    return { planArtifactId: args.artifactId };
  },
});

/** Keep (new to kept) or Dismiss / Let go (new or kept to dismissed). Only the owner changes a listing's state. */
export const setListingState = ownerMutation({
  args: { listingId: v.id("jobListings"), state: v.union(v.literal("kept"), v.literal("dismissed")) },
  returns: v.object({ id: v.id("jobListings"), state: jobListingStateValidator }),
  handler: async (ctx, args) => {
    const row = await ctx.db.get("jobListings", args.listingId);
    if (!row) throw new ConvexError({ code: "NOT_FOUND", message: "Listing not found" });
    if (row.state === args.state) return { id: row._id, state: row.state };
    if (row.state === "dismissed") {
      throw new ConvexError({ code: "INVALID_STATE", message: "A dismissed listing stays dismissed." });
    }
    await ctx.db.patch("jobListings", row._id, { state: args.state, updatedAt: Date.now() });
    return { id: row._id, state: args.state };
  },
});
