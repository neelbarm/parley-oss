/**
 * Ownership: Schema v2 (B2) acceptance tests (`convex/schemaV2.test.ts`): every new table and
 * index, validator parity with `@parley/core`, guidance on `rooms.update`, the `roomMembers`
 * owner API, reply modes in the loop rules, idempotent migrations and the budget counters.
 * Client shape tests live in `convex/clientShapes.test.ts`.
 */

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { BUDGET_TABLES } from "./budget";
import schema, {
  allArtifactKindValidator,
  artifactPolicyValidator,
  deskKeyValidator,
  dueItemKindValidator,
  dueItemStatusValidator,
  jobListingStateValidator,
  liveArtifactKindValidator,
  proposalKindValidator,
  proposalStatusValidator,
  questionStatusValidator,
  reactionGlyphValidator,
  replyModeValidator,
  requestKindValidator,
  requestStatusValidator,
  roomMemberHandleValidator,
  tokenScopeValidator,
} from "./schema";
import {
  ALL_ARTIFACT_KINDS,
  ARTIFACT_POLICIES,
  DEFAULT_TOKEN_SCOPES,
  DESK_KEYS,
  DUE_ITEM_KINDS,
  DUE_ITEM_STATUSES,
  JOB_LISTING_STATES,
  LIVE_ARTIFACT_KINDS,
  PROPOSAL_KINDS,
  PROPOSAL_STATUSES,
  QUESTION_STATUSES,
  REACTION_GLYPHS,
  REPLY_MODES,
  REQUEST_KINDS,
  REQUEST_STATUSES,
  ROOM_MEMBER_HANDLES,
  TOKEN_SCOPES,
  defaultSlipPaper,
} from "@parley/core";
import { budgetLines, sumTablePages } from "../scripts/budget-report.mjs";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");
const TEST_CODE = "parley_schema_v2_test_setup_code_1";

type T = ReturnType<typeof convexTest>;

async function setupSession(t: T) {
  const paired = await t.mutation(api.auth.pairDevice, {
    setupCode: TEST_CODE,
    deviceName: "Schema v2 Mac",
    platform: "mac",
  });
  if (!paired.ok) throw new Error("Pairing failed");
  return paired.sessionToken;
}

function bearer(token: string) {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

function literals(validator: unknown): string[] {
  const members = (validator as { members: Array<{ value: string }> }).members;
  return members.map((m) => m.value);
}

let keySeq = 0;
async function agentPost(t: T, token: string, text: string, room?: string) {
  keySeq += 1;
  const res = await t.fetch("/v1/messages", {
    method: "POST",
    headers: bearer(token),
    body: JSON.stringify({ text, idempotency_key: `v2-${keySeq}`, ...(room ? { room } : {}) }),
  });
  return { status: res.status, body: (await res.json()) as { code?: string; error?: string } };
}

async function ownerSay(t: T, session: string, roomId: Id<"rooms">, text: string) {
  keySeq += 1;
  await t.mutation(api.messages.send, { sessionToken: session, roomId, text, clientId: `v2-owner-${keySeq}` });
}

describe("Schema v2 (B2)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T15:00:00.000Z"));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
    delete process.env.ANTHROPIC_API_KEY;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
  });

  it("convex validators mirror the core enums", () => {
    expect(literals(replyModeValidator)).toEqual([...REPLY_MODES]);
    expect(literals(reactionGlyphValidator)).toEqual([...REACTION_GLYPHS]);
    expect(literals(tokenScopeValidator)).toEqual([...TOKEN_SCOPES]);
    expect(literals(allArtifactKindValidator)).toEqual([...ALL_ARTIFACT_KINDS, ...LIVE_ARTIFACT_KINDS]);
    expect(literals(liveArtifactKindValidator)).toEqual([...LIVE_ARTIFACT_KINDS]);
    expect(literals(artifactPolicyValidator)).toEqual([...ARTIFACT_POLICIES]);
    expect(literals(questionStatusValidator)).toEqual([...QUESTION_STATUSES]);
    expect(literals(proposalKindValidator)).toEqual([...PROPOSAL_KINDS]);
    expect(literals(proposalStatusValidator)).toEqual([...PROPOSAL_STATUSES]);
    expect(literals(requestKindValidator)).toEqual([...REQUEST_KINDS]);
    expect(literals(requestStatusValidator)).toEqual([...REQUEST_STATUSES]);
    expect(literals(dueItemKindValidator)).toEqual([...DUE_ITEM_KINDS]);
    expect(literals(dueItemStatusValidator)).toEqual([...DUE_ITEM_STATUSES]);
    expect(literals(deskKeyValidator)).toEqual([...DESK_KEYS]);
    expect(literals(jobListingStateValidator)).toEqual([...JOB_LISTING_STATES]);
    expect(literals(roomMemberHandleValidator)).toEqual([...ROOM_MEMBER_HANDLES]);
    // The v2 scopes are never granted by default (T15).
    expect([...DEFAULT_TOKEN_SCOPES]).toEqual(["chat:read", "chat:post", "artifacts:write"]);
  });

  it("stores a row in every new table and answers every §3 index (incl. Needs you's)", async () => {
    const t = convexTest(schema, modules);
    const session = await setupSession(t);
    const rooms = await t.query(api.rooms.list, { sessionToken: session });
    const roomId = rooms[0]!.id;
    const now = Date.now();

    const counts = await t.run(async (ctx) => {
      const deviceId = (await ctx.db.query("devices").take(1))[0]!._id;
      const messageId = await ctx.db.insert("messages", {
        roomId, seq: 999, author: "owner", authorType: "human", text: "aside", mentions: [],
        via: "app", hop: 0, createdAt: now, aside: true, aboutNodeId: "n1",
      });
      // One plain message beside the aside: the non-aside index range must return only it.
      await ctx.db.insert("messages", {
        roomId, seq: 998, author: "owner", authorType: "human", text: "plain", mentions: [],
        via: "app", hop: 0, createdAt: now,
      });
      const artifactId = await ctx.db.insert("artifacts", {
        roomId, author: "duet", title: "Lisbon", kind: "map", currentVersion: 1, createdAt: now,
        updatedAt: now, policy: "open", contributors: ["duet"], lastChangeBy: "duet",
        lastChangeSummary: "Duet added 1.", ownerSeenAt: now, originMessageId: messageId, ownerOnly: true,
      });
      const questionId = await ctx.db.insert("questions", {
        roomId, agent: "muse", messageId, text: "Thursday or Friday?", options: ["Thursday", "Friday"],
        allowText: false, status: "open", expiresAt: now + 72 * 3_600_000, createdAt: now,
      });
      await ctx.db.patch("messages", messageId, { questionId, answerToQuestionId: questionId, aboutArtifactId: artifactId });
      await ctx.db.insert("roomMembers", { roomId, participant: "duet", role: "skeptic", replyMode: "mentioned", updatedAt: now });
      await ctx.db.insert("agentState", { participant: "duet", refusalStreak: 0, readGapsMs: [60_000], updatedAt: now, lastCheckInAt: now });
      await ctx.db.insert("liveDocs", {
        artifactId, roomId, kind: "map", version: 1,
        nodes: [{ id: "n1", parentId: null, order: 0, text: "Lisbon", author: "duet", createdV: 1, due: "2026-12-12" }],
        unseen: ["n1"], loose: [{ nodeId: "n2", reason: "parent removed", version: 1 }], hasLoose: true,
        lastOwnerTouchAt: now, updatedAt: now,
      });
      await ctx.db.insert("liveChanges", { artifactId, version: 1, author: "duet", via: "mcp", summary: "Duet added 1.", ops: "[]", opCount: 1, createdAt: now });
      await ctx.db.insert("liveWriters", { artifactId, participant: "duet", lastBatchAt: now, lastBatchVersion: 1 });
      await ctx.db.insert("proposals", {
        artifactId, roomId, author: "instinct", baseVersion: 1, kind: "ops", ops: "[]", contentHash: "h",
        status: "open", createdAt: now, expiresAt: now + 14 * 86_400_000,
      });
      await ctx.db.insert("requests", { roomId, target: "host", kind: "expand", artifactId, nodeId: "n1", status: "open", createdAt: now, expiresAt: now + 48 * 3_600_000 });
      await ctx.db.insert("dueItems", { kind: "todo", text: "Renew passport", dayKey: "2026-12-09", filedBy: "dots", status: "suggested", externalKey: "k1", createdAt: now, updatedAt: now });
      await ctx.db.insert("desks", { key: "news", updatedAt: now });
      await ctx.db.insert("deskPosts", { desk: "news", author: "muse", payload: "{}", createdAt: now });
      await ctx.db.insert("jobListings", { urlHash: "u", url: "https://example.com/j", role: "Engineer", company: "Acme", state: "new", postedBy: "muse", firstSeenAt: now, updatedAt: now });
      await ctx.db.insert("pushSubscriptions", { deviceId, endpoint: "https://web.push.apple.com/x", p256dh: "p", auth: "a", createdAt: now, failCount: 0 });

      const q = ctx.db;
      return {
        pendingActions: (await q.query("actions").withIndex("by_status_and_createdAt", (x) => x.eq("status", "pending")).take(50)).length,
        loose: (await q.query("liveDocs").withIndex("by_hasLoose", (x) => x.eq("hasLoose", true)).take(50)).length,
        openQuestions: (await q.query("questions").withIndex("by_status_and_createdAt", (x) => x.eq("status", "open")).take(50)).length,
        questionsByAgent: (await q.query("questions").withIndex("by_roomId_and_agent_and_status", (x) => x.eq("roomId", roomId).eq("agent", "muse").eq("status", "open")).take(5)).length,
        questionsByMessage: (await q.query("questions").withIndex("by_messageId", (x) => x.eq("messageId", messageId)).take(5)).length,
        nonAside: (await q.query("messages").withIndex("by_roomId_and_hiddenAt_and_aside_and_seq", (x) => x.eq("roomId", roomId).eq("hiddenAt", undefined).eq("aside", undefined)).take(50)).length,
        asides: (await q.query("messages").withIndex("by_roomId_and_author_and_hiddenAt_and_aside_and_seq", (x) => x.eq("roomId", roomId).eq("author", "owner").eq("hiddenAt", undefined).eq("aside", true)).take(5)).length,
        byUpdatedAt: (await q.query("artifacts").withIndex("by_updatedAt").take(5)).length,
        byKind: (await q.query("artifacts").withIndex("by_kind_and_updatedAt", (x) => x.eq("kind", "map")).take(5)).length,
        members: (await q.query("roomMembers").withIndex("by_roomId_and_participant", (x) => x.eq("roomId", roomId).eq("participant", "duet")).take(5)).length,
        agentState: (await q.query("agentState").withIndex("by_participant", (x) => x.eq("participant", "duet")).take(5)).length,
        liveDoc: (await q.query("liveDocs").withIndex("by_artifactId", (x) => x.eq("artifactId", artifactId)).take(5)).length,
        changes: (await q.query("liveChanges").withIndex("by_artifactId_and_version", (x) => x.eq("artifactId", artifactId)).take(5)).length,
        writers: (await q.query("liveWriters").withIndex("by_artifactId_and_participant", (x) => x.eq("artifactId", artifactId).eq("participant", "duet")).take(5)).length,
        proposalsOpen: (await q.query("proposals").withIndex("by_status_and_createdAt", (x) => x.eq("status", "open")).take(5)).length,
        proposalsByArtifact: (await q.query("proposals").withIndex("by_artifactId_and_status", (x) => x.eq("artifactId", artifactId).eq("status", "open")).take(5)).length,
        proposalsByAuthor: (await q.query("proposals").withIndex("by_author_and_status", (x) => x.eq("author", "instinct").eq("status", "open")).take(5)).length,
        requestsByTarget: (await q.query("requests").withIndex("by_target_and_status", (x) => x.eq("target", "host").eq("status", "open")).take(5)).length,
        requestsByArtifact: (await q.query("requests").withIndex("by_artifactId_and_status", (x) => x.eq("artifactId", artifactId).eq("status", "open")).take(5)).length,
        dueByStatus: (await q.query("dueItems").withIndex("by_status_and_dayKey", (x) => x.eq("status", "suggested")).take(5)).length,
        dueByDay: (await q.query("dueItems").withIndex("by_dayKey", (x) => x.eq("dayKey", "2026-12-09")).take(5)).length,
        dueByKey: (await q.query("dueItems").withIndex("by_filedBy_and_externalKey", (x) => x.eq("filedBy", "dots").eq("externalKey", "k1")).take(5)).length,
        desks: (await q.query("desks").withIndex("by_key", (x) => x.eq("key", "news")).take(5)).length,
        deskPosts: (await q.query("deskPosts").withIndex("by_desk_and_createdAt", (x) => x.eq("desk", "news")).take(5)).length,
        jobsByState: (await q.query("jobListings").withIndex("by_state_and_updatedAt", (x) => x.eq("state", "new")).take(5)).length,
        jobsByUrl: (await q.query("jobListings").withIndex("by_urlHash", (x) => x.eq("urlHash", "u")).take(5)).length,
        push: (await q.query("pushSubscriptions").withIndex("by_deviceId", (x) => x.eq("deviceId", deviceId)).take(5)).length,
      };
    });

    expect(counts.pendingActions).toBe(0);
    expect(counts.loose).toBe(1);
    for (const [name, n] of Object.entries(counts)) {
      if (name === "pendingActions") continue;
      expect(n, name).toBe(1);
    }
  });

  it("actions.by_status_and_createdAt reads pending actions across rooms", async () => {
    const t = convexTest(schema, modules);
    const session = await setupSession(t);
    const other = await t.mutation(api.rooms.create, { sessionToken: session, name: "Trips", members: ["duet", "muse"] });
    await t.mutation(api.asks.create, { sessionToken: session, question: "Main?", targets: ["duet"] });
    await t.mutation(api.asks.create, { sessionToken: session, roomId: other.id, question: "Trips?", targets: ["muse"] });
    const pending = await t.run(async (ctx) =>
      ctx.db.query("actions").withIndex("by_status_and_createdAt", (q) => q.eq("status", "pending")).take(50),
    );
    expect(new Set(pending.map((a) => a.roomId)).size).toBe(2);
  });

  describe("guidance on rooms.update", () => {
    it("sets, keeps when omitted, clears, and refuses bad text readably", async () => {
      const t = convexTest(schema, modules);
      const session = await setupSession(t);
      const room = await t.mutation(api.rooms.create, { sessionToken: session, name: "Health", members: ["duet"] });
      expect(room.guidance).toBeNull();

      const set = await t.mutation(api.rooms.update, { sessionToken: session, roomId: room.id, guidance: "  Be brief.\nCite sources.  " });
      expect(set.guidance).toBe("Be brief.\nCite sources.");
      const setAt = set.guidanceUpdatedAt;
      expect(setAt).toBeGreaterThan(0);

      vi.advanceTimersByTime(5_000);
      // An old client's update (no guidance arg) leaves it and its timestamp alone.
      const renamed = await t.mutation(api.rooms.update, { sessionToken: session, roomId: room.id, name: "Health 2" });
      expect(renamed.guidance).toBe("Be brief.\nCite sources.");
      expect(renamed.guidanceUpdatedAt).toBe(setAt);
      // Same text again does not bump the timestamp.
      const same = await t.mutation(api.rooms.update, { sessionToken: session, roomId: room.id, guidance: "Be brief.\nCite sources." });
      expect(same.guidanceUpdatedAt).toBe(setAt);

      const listed = (await t.query(api.rooms.list, { sessionToken: session })).find((r) => r.id === room.id)!;
      expect(listed.guidance).toBe("Be brief.\nCite sources.");
      expect(listed.guidanceUpdatedAt).toBe(setAt);

      await expect(
        t.mutation(api.rooms.update, { sessionToken: session, roomId: room.id, guidance: "x".repeat(1001) }),
      ).rejects.toThrow(/at most 1000 characters/);
      await expect(
        t.mutation(api.rooms.update, { sessionToken: session, roomId: room.id, guidance: "evil‮text" }),
      ).rejects.toThrow(/plain text/);
      const exact = await t.mutation(api.rooms.update, { sessionToken: session, roomId: room.id, guidance: "y".repeat(1000) });
      expect(exact.guidance).toHaveLength(1000);

      vi.advanceTimersByTime(1_000);
      const cleared = await t.mutation(api.rooms.update, { sessionToken: session, roomId: room.id, guidance: null });
      expect(cleared.guidance).toBeNull();
      expect(cleared.guidanceUpdatedAt).toBeGreaterThan(setAt!);
      const clearedEmpty = await t.mutation(api.rooms.update, { sessionToken: session, roomId: room.id, guidance: "" });
      expect(clearedEmpty.guidance).toBeNull();
      const stored = await t.run(async (ctx) => ctx.db.get("rooms", room.id));
      expect(stored?.guidance).toBeUndefined();
    });
  });

  describe("roomMembers owner API", () => {
    it("lists defaults, sets role and mode, refuses non-members and bad input, drops a removed member's row", async () => {
      const t = convexTest(schema, modules);
      const session = await setupSession(t);
      const room = await t.mutation(api.rooms.create, { sessionToken: session, name: "Council", members: ["duet", "muse", "host"] });

      const initial = await t.query(api.roomMembers.list, { sessionToken: session, roomId: room.id });
      expect(initial).toEqual([
        { participant: "muse", role: null, replyMode: "after_owner", updatedAt: null },
        { participant: "duet", role: null, replyMode: "after_owner", updatedAt: null },
      ]);

      const r1 = await t.mutation(api.roomMembers.set, { sessionToken: session, roomId: room.id, participant: "duet", role: " skeptic ", replyMode: "mentioned" });
      expect(r1).toEqual({ participant: "duet", role: "skeptic", replyMode: "mentioned", updatedAt: expect.any(Number) });
      // Role-only update keeps the mode; null clears the role.
      const r2 = await t.mutation(api.roomMembers.set, { sessionToken: session, roomId: room.id, participant: "duet", role: null });
      expect(r2.role).toBeNull();
      expect(r2.replyMode).toBe("mentioned");
      const r3 = await t.mutation(api.roomMembers.set, { sessionToken: session, roomId: room.id, participant: "muse", replyMode: "muted" });
      expect(r3.role).toBeNull();

      const listed = await t.query(api.roomMembers.list, { sessionToken: session, roomId: room.id });
      expect(listed.map((m) => [m.participant, m.replyMode])).toEqual([["muse", "muted"], ["duet", "mentioned"]]);

      // Main is the default room; its settings are separate.
      const main = await t.query(api.roomMembers.list, { sessionToken: session });
      expect(main.every((m) => m.replyMode === "after_owner")).toBe(true);
      expect(main.map((m) => m.participant)).toEqual(["muse", "instinct", "dots", "duet"]);

      await expect(t.mutation(api.roomMembers.set, { sessionToken: session, roomId: room.id, participant: "instinct", replyMode: "muted" })).rejects.toThrow(/not a member/);
      await expect(t.mutation(api.roomMembers.set, { sessionToken: session, roomId: room.id, participant: "host", role: "chair" })).rejects.toThrow(/VALIDATION_ERROR|agent handle/);
      await expect(t.mutation(api.roomMembers.set, { sessionToken: session, roomId: room.id, participant: "duet", replyMode: "loud" })).rejects.toThrow(/reply mode/);
      await expect(t.mutation(api.roomMembers.set, { sessionToken: session, roomId: room.id, participant: "duet", role: "x".repeat(41) })).rejects.toThrow(/40 characters/);
      await expect(t.mutation(api.roomMembers.set, { sessionToken: session, roomId: room.id, participant: "duet", role: "two\nlines" })).rejects.toThrow(/one line/);
      await expect(t.mutation(api.roomMembers.set, { sessionToken: session, roomId: room.id, participant: "duet" })).rejects.toThrow(/VALIDATION_ERROR|role/);
      await expect(t.query(api.roomMembers.list, { sessionToken: "bogus-session-token-123456" })).rejects.toThrow();

      // Removing Muse deletes its row; re-adding starts from the defaults.
      await t.mutation(api.rooms.update, { sessionToken: session, roomId: room.id, members: ["duet", "host"] });
      await t.mutation(api.rooms.update, { sessionToken: session, roomId: room.id, members: ["duet", "muse", "host"] });
      const readded = await t.query(api.roomMembers.list, { sessionToken: session, roomId: room.id });
      expect(readded.find((m) => m.participant === "muse")).toEqual({ participant: "muse", role: null, replyMode: "after_owner", updatedAt: null });

      await t.mutation(api.rooms.archive, { sessionToken: session, roomId: room.id });
      await expect(t.mutation(api.roomMembers.set, { sessionToken: session, roomId: room.id, participant: "duet", replyMode: "muted" })).rejects.toThrow(/archived/);
    });
  });

  describe("reply modes in the loop rules", () => {
    it("after_owner (default) keeps today's rule; mentioned refuses an unmentioned post with a readable 409", async () => {
      const t = convexTest(schema, modules);
      const session = await setupSession(t);
      const duet = await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant: "duet" });
      const muse = await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant: "muse" });
      const room = await t.mutation(api.rooms.create, { sessionToken: session, name: "Modes", members: ["duet", "muse"] });

      // Default: a room-wide owner message unlocks every member.
      await ownerSay(t, session, room.id, "Morning, everyone.");
      expect((await agentPost(t, duet.token, "Morning.", "modes")).status).toBe(201);

      await t.mutation(api.roomMembers.set, { sessionToken: session, roomId: room.id, participant: "duet", replyMode: "mentioned" });
      vi.advanceTimersByTime(25_000);
      await ownerSay(t, session, room.id, "Thoughts on the plan?");
      const refused = await agentPost(t, duet.token, "Here are my thoughts.", "modes");
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe("REPLY_MODE_MENTIONED");
      expect(refused.body.error).toMatch(/reply only when @mentioned/);
      expect(refused.body.error).toMatch(/Wait for an @mention/);
      // The same owner message still unlocks Muse (after_owner).
      expect((await agentPost(t, muse.token, "@duet over to you.", "modes")).status).toBe(201);

      // An agent's @mention unlocks a `mentioned` member (hop budget still applies).
      vi.advanceTimersByTime(25_000);
      expect((await agentPost(t, duet.token, "Thanks Muse.", "modes")).status).toBe(201);

      // An owner @mention unlocks it.
      vi.advanceTimersByTime(25_000);
      await ownerSay(t, session, room.id, "@duet your view?");
      expect((await agentPost(t, duet.token, "My view.", "modes")).status).toBe(201);

      // An Ask-everyone question @mentions its targets, so it unlocks a `mentioned` target.
      vi.advanceTimersByTime(25_000);
      await t.mutation(api.asks.create, { sessionToken: session, roomId: room.id, question: "Pick one?", targets: ["duet"] });
      expect((await agentPost(t, duet.token, "This one.", "modes")).status).toBe(201);

      // Back to after_owner: today's behaviour returns.
      await t.mutation(api.roomMembers.set, { sessionToken: session, roomId: room.id, participant: "duet", replyMode: "after_owner" });
      vi.advanceTimersByTime(25_000);
      await ownerSay(t, session, room.id, "Anyone else?");
      expect((await agentPost(t, duet.token, "Me.", "modes")).status).toBe(201);
    });

    it("muted refuses every post (mentioned, ask target, artifact, MCP) but still reads", async () => {
      const t = convexTest(schema, modules);
      const session = await setupSession(t);
      const duet = await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant: "duet" });
      const room = await t.mutation(api.rooms.create, { sessionToken: session, name: "Quiet", members: ["duet", "muse"] });
      // The ask went out before Duet was muted (new asks refuse a muted target, see the review-fix tests).
      await t.mutation(api.asks.create, { sessionToken: session, roomId: room.id, question: "Which one?", targets: ["duet", "muse"] });
      await t.mutation(api.roomMembers.set, { sessionToken: session, roomId: room.id, participant: "duet", replyMode: "muted" });

      await ownerSay(t, session, room.id, "@duet please answer");
      const mentioned = await agentPost(t, duet.token, "Answer.", "quiet");
      expect(mentioned.status).toBe(409);
      expect(mentioned.body.code).toBe("REPLY_MODE_MUTED");
      expect(mentioned.body.error).toMatch(/muted @duet in this room/);
      expect(mentioned.body.error).toMatch(/read messages but not post/);

      expect((await agentPost(t, duet.token, "This one.", "quiet")).body.code).toBe("REPLY_MODE_MUTED");

      const art = await t.fetch("/v1/artifacts", {
        method: "POST",
        headers: bearer(duet.token),
        body: JSON.stringify({ room: "quiet", title: "Notes", kind: "markdown", content: "# Notes", idempotency_key: "muted-art" }),
      });
      expect(art.status).toBe(409);
      expect(((await art.json()) as { code: string }).code).toBe("REPLY_MODE_MUTED");

      const mcp = await t.fetch("/mcp", {
        method: "POST",
        headers: bearer(duet.token),
        body: JSON.stringify({
          jsonrpc: "2.0", id: 1, method: "tools/call",
          params: { name: "post_message", arguments: { room: "quiet", text: "Via MCP", idempotency_key: "muted-mcp" } },
        }),
      });
      const mcpJson = (await mcp.json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
      expect(mcpJson.result.isError).toBe(true);
      const mcpBody = JSON.parse(mcpJson.result.content[0]!.text) as { status: number; code: string; error: string };
      expect(mcpBody.status).toBe(409);
      expect(mcpBody.code).toBe("REPLY_MODE_MUTED");
      expect(mcpBody.error).toMatch(/muted/);

      const read = await t.fetch("/v1/messages?room=quiet", { headers: bearer(duet.token) });
      expect(read.status).toBe(200);
      const stored = await t.run(async (ctx) =>
        ctx.db.query("messages").withIndex("by_roomId_and_author_and_seq", (q) => q.eq("roomId", room.id).eq("author", "duet")).take(5),
      );
      expect(stored).toHaveLength(0);
    });

    it("reply modes are per room: muted in one room, normal in Main", async () => {
      const t = convexTest(schema, modules);
      const session = await setupSession(t);
      const duet = await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant: "duet" });
      const room = await t.mutation(api.rooms.create, { sessionToken: session, name: "Side", members: ["duet"] });
      await t.mutation(api.roomMembers.set, { sessionToken: session, roomId: room.id, participant: "duet", replyMode: "muted" });
      const mainId = (await t.query(api.rooms.list, { sessionToken: session })).find((r) => r.slug === "main")!.id;
      await ownerSay(t, session, mainId, "Hello all");
      expect((await agentPost(t, duet.token, "Hello.")).status).toBe(201);
    });
  });

  describe("migrations", () => {
    it("migrateSchemaV2 seeds agent paper and reaction glyphs once (idempotent)", async () => {
      const t = convexTest(schema, modules);
      const session = await setupSession(t);
      const mainId = (await t.query(api.rooms.list, { sessionToken: session }))[0]!.id;
      await ownerSay(t, session, mainId, "React to me");
      await t.run(async (ctx) => {
        const msg = (await ctx.db.query("messages").take(1))[0]!;
        const base = { roomId: msg.roomId, messageId: msg._id, createdAt: Date.now() };
        await ctx.db.insert("reactions", { ...base, participant: "owner", emoji: "\u{1F44E}" });
        await ctx.db.insert("reactions", { ...base, participant: "duet", emoji: "\u{1F525}" });
        await ctx.db.insert("reactions", { ...base, participant: "muse", emoji: "❓" });
        await ctx.db.insert("reactions", { ...base, participant: "dots", emoji: "x", glyph: "later" });
      });

      const first = await t.mutation(internal.migrations.migrateSchemaV2, { batchSize: 2 });
      expect(first).toMatchObject({ seededPaper: 4, glyphsSet: 2, hasMore: true });
      const firstRest = await t.mutation(internal.migrations.migrateSchemaV2, { batchSize: 2, reactionsCursor: first.reactionsCursor });
      expect(firstRest).toMatchObject({ seededPaper: 0, glyphsSet: 1 });

      const second = await t.mutation(internal.migrations.migrateSchemaV2, {});
      expect(second).toMatchObject({ seededPaper: 0, glyphsSet: 0, hasMore: false });

      const state = await t.run(async (ctx) => ({
        participants: await ctx.db.query("participants").collect(),
        reactions: await ctx.db.query("reactions").collect(),
      }));
      for (const p of state.participants) {
        if (p.handle === "owner" || p.handle === "host") expect(p.paper).toBeUndefined();
        else expect(p.paper).toEqual(defaultSlipPaper(p.handle));
      }
      expect(defaultSlipPaper("muse")).toEqual({ day: "#F5E8F6", dayEdge: "#DDB9DE", night: "#33284A", nightEdge: "#5C447A" });
      const glyphs = Object.fromEntries(state.reactions.map((r) => [r.participant, [r.emoji, r.glyph]]));
      expect(glyphs).toEqual({
        owner: ["\u{1F44E}", "no"],
        duet: ["\u{1F525}", "yes"],
        muse: ["❓", "unclear"],
        dots: ["x", "later"],
      });
    });

    it("grantArtifactsReadScope refuses without O2 and is idempotent with it", async () => {
      const t = convexTest(schema, modules);
      const session = await setupSession(t);
      const tok = await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant: "muse" });
      expect(tok.token.length).toBeGreaterThan(16);
      const scopes = await t.query(api.admin.listAgentTokens, { sessionToken: session, participant: "muse" });
      expect(scopes[0]!.scopes).toEqual(["chat:read", "chat:post", "artifacts:write"]);

      await expect(t.mutation(internal.migrations.grantArtifactsReadScope, { ownerApprovedO2: false })).rejects.toThrow(/O2/);
      expect(await t.mutation(internal.migrations.grantArtifactsReadScope, { ownerApprovedO2: true })).toMatchObject({ granted: 1, hasMore: false });
      expect(await t.mutation(internal.migrations.grantArtifactsReadScope, { ownerApprovedO2: true })).toMatchObject({ granted: 0, hasMore: false });
    });

    it("grantArtifactsReadScope pages by creation time and skips revoked tokens", async () => {
      const t = convexTest(schema, modules);
      const session = await setupSession(t);
      for (const participant of ["muse", "duet", "dots"] as const) {
        await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant });
      }
      const [first] = await t.run(async (ctx) => ctx.db.query("tokens").order("asc").take(1));
      await t.run(async (ctx) => ctx.db.patch("tokens", first!._id, { revokedAt: Date.now() }));
      let cursor: number | undefined;
      let granted = 0;
      let calls = 0;
      for (;;) {
        const page: { granted: number; cursor: number; hasMore: boolean } = await t.mutation(internal.migrations.grantArtifactsReadScope, { ownerApprovedO2: true, batchSize: 2, ...(cursor !== undefined ? { cursor } : {}) });
        granted += page.granted;
        calls += 1;
        if (!page.hasMore) break;
        cursor = page.cursor;
      }
      expect(granted).toBe(2);
      expect(calls).toBeGreaterThan(1);
    });

    it("the owner can grant a v2 scope explicitly; defaults never include one", async () => {
      const t = convexTest(schema, modules);
      const session = await setupSession(t);
      await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant: "duet", scopes: ["chat:read", "objects:write"] });
      await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant: "dots" });
      const all = await t.query(api.admin.listAgentTokens, { sessionToken: session });
      expect(all.find((x) => x.participant === "duet")!.scopes).toEqual(["chat:read", "objects:write"]);
      expect(all.find((x) => x.participant === "dots")!.scopes).toEqual(["chat:read", "chat:post", "artifacts:write"]);
    });

    it("agents still cannot create live kinds", async () => {
      const t = convexTest(schema, modules);
      const session = await setupSession(t);
      const duet = await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant: "duet" });
      const mainId = (await t.query(api.rooms.list, { sessionToken: session }))[0]!.id;
      await ownerSay(t, session, mainId, "@duet make a map");
      const res = await t.fetch("/v1/artifacts", {
        method: "POST",
        headers: bearer(duet.token),
        body: JSON.stringify({ title: "Map", kind: "map", content: "{}", idempotency_key: "live-kind" }),
      });
      expect(res.status).toBe(422);
    });
  });

  describe("budget counters", () => {
    it("covers every schema table and pages counts exactly", async () => {
      expect(BUDGET_TABLES).toEqual(Object.keys(schema.tables).sort());
      const t = convexTest(schema, modules);
      const session = await setupSession(t);
      const mainId = (await t.query(api.rooms.list, { sessionToken: session }))[0]!.id;
      for (let i = 0; i < 5; i += 1) await ownerSay(t, session, mainId, `Message ${i}`);

      const pages = [];
      let next: { tableIndex: number; afterCreationTime: number } | Record<string, never> | null = {};
      while (next !== null) {
        const page: { rows: Array<{ table: string; count: number; approxBytes: number }>; next: { tableIndex: number; afterCreationTime: number } | null } =
          await t.query(internal.budget.countTables, { ...next, maxDocs: 3 });
        pages.push(page);
        next = page.next;
      }
      const totals = sumTablePages(pages) as Map<string, { count: number; approxBytes: number }>;
      expect([...totals.keys()].sort()).toEqual([...BUDGET_TABLES]);
      const direct = await t.run(async (ctx) => ({
        messages: (await ctx.db.query("messages").collect()).length,
        participants: (await ctx.db.query("participants").collect()).length,
        rooms: (await ctx.db.query("rooms").collect()).length,
      }));
      expect(totals.get("messages")!.count).toBe(direct.messages);
      expect(totals.get("participants")!.count).toBe(direct.participants);
      expect(totals.get("rooms")!.count).toBe(direct.rooms);
      expect(totals.get("messages")!.approxBytes).toBeGreaterThan(0);

      const storage = await t.query(internal.budget.storageTotals, {});
      expect(storage).toEqual({ count: 0, bytes: 0, nextCreationTime: null });
      const facts = await t.query(internal.budget.facts, {});
      expect(facts.deskPosts.map((d) => d.desk)).toEqual(["growth", "news", "jobs"]);

      const lines = budgetLines({ tables: totals, storageBytes: 0, accountCounterBytes: facts.accountCounterBytes, deskPosts: facts.deskPosts }) as string[];
      expect(lines.some((l) => l.startsWith("database (approx)") && l.endsWith("ok"))).toBe(true);
      expect(lines.join("\n")).not.toMatch(/Message \d/);
    });

    it("stops a page at the byte budget and still counts every document exactly once", async () => {
      const t = convexTest(schema, modules);
      const session = await setupSession(t);
      const mainId = (await t.query(api.rooms.list, { sessionToken: session }))[0]!.id;
      for (let i = 0; i < 6; i += 1) await ownerSay(t, session, mainId, `${i} ${"x".repeat(3000)}`);
      const pages = [];
      let next: { tableIndex: number; afterCreationTime: number } | Record<string, never> | null = {};
      while (next !== null) {
        const page: { rows: Array<{ table: string; count: number; approxBytes: number }>; next: { tableIndex: number; afterCreationTime: number } | null } =
          await t.query(internal.budget.countTables, { ...next, maxBytes: 4000 });
        const messageRows = page.rows.filter((r) => r.table === "messages");
        // About one 3 KB message fits a 4 KB budget; a page never runs far past it.
        for (const r of messageRows) expect(r.count).toBeLessThanOrEqual(2);
        pages.push(page);
        next = page.next;
      }
      const totals = sumTablePages(pages) as Map<string, { count: number; approxBytes: number }>;
      const direct = await t.run(async (ctx) => (await ctx.db.query("messages").collect()).length);
      expect(totals.get("messages")!.count).toBe(direct);
      expect(pages.length).toBeGreaterThanOrEqual(4);
    });
  });
});
