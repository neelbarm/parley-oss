/**
 * Ownership: MAC13 server tests — approvals waiting in any room reach the Mac.
 * `today.get` returns the approval rows its own `loadNeeds` call builds (`needs.approvals`: id, room, agent, short title; capped,
 * newest first, small), and `rooms.list`'s `lastMessage.approvalCard` marks an approval's card message, so a background room does
 * not also alert it as a message.
 */

import { convexTest } from "convex-test";
import { APPROVAL_ALERT_LIMITS } from "@parley/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { insertPendingAction, insertRoomMessage } from "./room";
import schema from "./schema";

const modules = (import.meta as unknown as { glob: (pattern: string) => Record<string, () => Promise<unknown>> }).glob("./**/*.ts");
const TEST_CODE = "parley_mac13_setup_code_FIXTURE_1";

type T = ReturnType<typeof convexTest>;

async function setup(t: T) {
  const paired = await t.mutation(api.auth.pairDevice, { setupCode: TEST_CODE, deviceName: "MAC13 Mac", platform: "mac" });
  if (!paired.ok) throw new Error("Pairing failed");
  const session = paired.sessionToken;
  const health = await t.mutation(api.rooms.create, { sessionToken: session, name: "Health", members: ["muse", "duet", "host"] });
  return { session, healthId: health.id as Id<"rooms"> };
}

async function agentMessage(t: T, roomId: Id<"rooms">, author: "muse" | "duet" | "host", text = "Something new") {
  return await t.run(async (ctx) => {
    const room = (await ctx.db.get("rooms", roomId))!;
    const { messageId } = await insertRoomMessage(ctx, {
      room,
      author,
      authorType: "agent",
      text,
      via: author === "host" ? "host" : "mcp",
      hop: 1,
      createdAt: Date.now(),
    });
    return messageId;
  });
}

async function propose(
  t: T,
  input: { roomId: Id<"rooms">; proposedBy: "muse" | "duet" | "host" | "owner"; messageId?: Id<"messages">; type?: "post_as_owner" | "ping_agent" | "mcp_tool_call"; payload?: string; ttlMs?: number },
) {
  return await t.run(
    async (ctx) =>
      await insertPendingAction(ctx, {
        roomId: input.roomId,
        type: input.type ?? "post_as_owner",
        payload: input.payload ?? JSON.stringify({ text: "Yes" }),
        proposedBy: input.proposedBy,
        ...(input.messageId !== undefined ? { messageId: input.messageId } : {}),
        ...(input.ttlMs !== undefined ? { ttlMs: input.ttlMs } : {}),
      }),
  );
}

describe("MAC13: approvals in other rooms", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T15:00:00.000Z"));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
  });

  it("today.get returns the approval rows behind needs.count: id, room, agent and a short title; never the owner's own, never another kind", async () => {
    const t = convexTest(schema, modules);
    const { session, healthId } = await setup(t);
    const actionId = await propose(t, { roomId: healthId, proposedBy: "muse" });
    vi.advanceTimersByTime(1000);
    // The owner's own ask of an agent is a pending action too: it is not waiting on the owner.
    await propose(t, { roomId: healthId, proposedBy: "owner", type: "ping_agent", payload: JSON.stringify({ target: "muse" }) });
    // Expired: neither counted nor listed.
    await propose(t, { roomId: healthId, proposedBy: "duet", ttlMs: 1 });
    vi.advanceTimersByTime(1000);
    const page = await t.query(api.today.get, { sessionToken: session });
    expect(page.needs.approvals).toEqual([
      { id: actionId, roomId: healthId, agent: "muse", title: "Muse wants to post as you.", createdAt: expect.any(Number) },
    ]);
    // The count is unchanged: it is still every Needs-you row (the owner's own ping is one of them today).
    expect(page.needs.count).toBe((await t.query(api.needs.count, { sessionToken: session })).count);
  });

  it("caps the rows newest first and keeps the payload small", async () => {
    const t = convexTest(schema, modules);
    const { session, healthId } = await setup(t);
    const ids: string[] = [];
    for (let i = 0; i < APPROVAL_ALERT_LIMITS.rows + 10; i++) {
      // Long tool and connector names make the longest Parley sentence there is.
      const payload = JSON.stringify({ connectorId: "c", connectorName: "N".repeat(200), tool: `t${i}${"T".repeat(200)}`, args: {} });
      ids.push(await propose(t, { roomId: healthId, proposedBy: i % 2 === 0 ? "muse" : "host", type: "mcp_tool_call", payload }));
      vi.advanceTimersByTime(10);
    }
    const page = await t.query(api.today.get, { sessionToken: session });
    const approvals = page.needs.approvals!;
    expect(approvals).toHaveLength(APPROVAL_ALERT_LIMITS.rows);
    // The newest approval is always in the list (it is the one that must alert); the oldest fall off.
    expect(approvals.map((a) => a.id)).toContain(ids[ids.length - 1]);
    expect(approvals.map((a) => a.id)).not.toContain(ids[0]);
    for (const a of approvals) expect(a.title.length).toBeLessThanOrEqual(APPROVAL_ALERT_LIMITS.titleChars);
    const bytes = new TextEncoder().encode(JSON.stringify(approvals)).length;
    // About 260 bytes a row at the longest title: the whole list stays under 6 KB.
    expect(bytes).toBeLessThanOrEqual(6 * 1024);
    expect(page.needs.count).toBe(APPROVAL_ALERT_LIMITS.rows + 10);
  });

  it("rooms.list says when the newest message is still being written (Host thinking or streaming), so its card is known first", async () => {
    const t = convexTest(schema, modules);
    const { session, healthId } = await setup(t);
    const last = async () => (await t.query(api.rooms.list, { sessionToken: session })).find((r) => r.id === healthId)!.lastMessage!;
    const run = await agentMessage(t, healthId, "host", "");
    await t.run(async (ctx) => ctx.db.patch("messages", run, { status: "thinking" }));
    expect(await last()).toMatchObject({ author: "host", inProgress: true, approvalCard: false });
    await propose(t, { roomId: healthId, proposedBy: "host", messageId: run });
    await t.run(async (ctx) => ctx.db.patch("messages", run, { status: "streaming", text: "I can post" }));
    expect(await last()).toMatchObject({ inProgress: true, approvalCard: true });
    await t.run(async (ctx) => ctx.db.patch("messages", run, { status: "done", text: "I can post that for you." }));
    expect(await last()).toMatchObject({ inProgress: false, approvalCard: true });
    await agentMessage(t, healthId, "muse");
    expect((await last()).inProgress).toBe(false);
  });

  it("rooms.list marks an approval's card message, and only that message", async () => {
    const t = convexTest(schema, modules);
    const { session, healthId } = await setup(t);
    const last = async () => (await t.query(api.rooms.list, { sessionToken: session })).find((r) => r.id === healthId)!.lastMessage!;

    await agentMessage(t, healthId, "muse");
    expect((await last()).approvalCard).toBe(false);

    // Host's run message becomes the card of the action it proposes.
    const card = await agentMessage(t, healthId, "host", "I can post that for you.");
    await propose(t, { roomId: healthId, proposedBy: "host", messageId: card });
    expect(await last()).toMatchObject({ author: "host", approvalCard: true });

    // A stamped card still reads everywhere else: the owner's feed and an agent's read return it (no strict validator sees the field).
    const feed = await t.query(api.messages.feed, { sessionToken: session, roomId: healthId });
    expect(feed.messages.some((m) => m.id === card)).toBe(true);
    const muse = await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant: "muse" });
    const res = await t.fetch("/v1/messages?room=health", { method: "GET", headers: { Authorization: `Bearer ${muse.token}` } });
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).toContain(card);

    // An action that names someone else's message does not mark it: only the proposer's own message is its card.
    const duetMsg = await agentMessage(t, healthId, "duet");
    await propose(t, { roomId: healthId, proposedBy: "muse", messageId: duetMsg });
    expect(await last()).toMatchObject({ author: "duet", approvalCard: false });
  });
});
