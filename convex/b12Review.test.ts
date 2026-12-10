/**
 * Ownership: B12 review fixes (independent review of asides, blind asks and the ask verdict). Each
 * test here was written red against the B12 build before its fix:
 *  - presence: the owner's aside never leaves an agent "behind" (it never moves the agents);
 *  - a blind ask reveals by itself once every asked agent still in the room is in, including when the owner
 *    removes the last one out;
 *  - a rundown is never taken as an agent's answer, so its real answer is still sealed;
 *  - the verdict request: VERDICT_SHAPE wants one heading block per section, the announcement of a
 *    verdict mentions nobody, and an expired request is refused and read as expired.
 */

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");
const TEST_CODE = "parley_b12_review_setup_code_0001";

type T = ReturnType<typeof convexTest>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

let n = 0;
const cid = (p = "c") => `b12r-${p}-${++n}`;

function bearer(token: string) {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

async function setup(t: T) {
  const paired = await t.mutation(api.auth.pairDevice, { setupCode: TEST_CODE, deviceName: "B12 review Mac", platform: "mac" });
  if (!paired.ok) throw new Error("Pairing failed");
  const session = paired.sessionToken;
  const tok = async (participant: "muse" | "duet" | "instinct") =>
    (await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant })).token;
  const rooms = await t.query(api.rooms.list, { sessionToken: session });
  const main = rooms.find((r) => r.slug === "main")!;
  return {
    session,
    mainId: main.id as Id<"rooms">,
    mainMembers: main.members as string[],
    muse: await tok("muse"),
    duet: await tok("duet"),
    instinct: await tok("instinct"),
  };
}

async function restJson(t: T, token: string, path: string): Promise<Body> {
  const res = await t.fetch(path, { headers: { Authorization: `Bearer ${token}` } });
  expect(res.status).toBe(200);
  return (await res.json()) as Body;
}

async function agentPost(t: T, token: string, text: string, extra: Record<string, unknown> = {}) {
  const res = await t.fetch("/v1/messages", {
    method: "POST",
    headers: bearer(token),
    body: JSON.stringify({ text, idempotency_key: cid("k"), ...extra }),
  });
  return { status: res.status, body: (await res.json()) as Body };
}

async function postArtifact(t: T, token: string, body: Record<string, unknown>) {
  const res = await t.fetch("/v1/artifacts", {
    method: "POST",
    headers: bearer(token),
    body: JSON.stringify({ title: "Verdict", kind: "blocks", idempotency_key: cid("a"), ...body }),
  });
  return { status: res.status, body: (await res.json()) as Body };
}

const ALL = ["The call", "How sure", "Where we still disagree", "What would change the answer"];

function verdictBlocks(sections: string[]) {
  return JSON.stringify({ blocks: sections.flatMap((s) => [{ type: "heading", text: s }, { type: "text", text: `Under ${s}.` }]) });
}

async function askDoc(t: T, id: Id<"asks">) {
  return (await t.run(async (ctx) => await ctx.db.get("asks", id)))!;
}

/** A closed ask with two answers (Duet, Instinct) and an open verdict request to Muse. */
async function verdictReady(t: T, a: Awaited<ReturnType<typeof setup>>) {
  const ask = await t.mutation(api.asks.create, { sessionToken: a.session, question: "Which NAS?", targets: ["duet", "instinct"], blind: true });
  expect((await agentPost(t, a.duet, "DUET answer")).status).toBe(201);
  expect((await agentPost(t, a.instinct, "INSTINCT answer")).status).toBe(201);
  expect((await askDoc(t, ask.askId)).closedAt).toBeDefined();
  const req = await t.mutation(api.asks.requestVerdict, { sessionToken: a.session, askId: ask.askId, target: "muse" });
  return { ask, req };
}

describe("B12 review", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-20T15:00:00.000Z"));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
    delete process.env.ANTHROPIC_API_KEY;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
  });

  it("presence: an aside never leaves an agent behind (it is not the owner's word to the agents)", async () => {
    const t = convexTest(schema, modules);
    const { session, mainId, muse } = await setup(t);
    await t.mutation(api.messages.send, { sessionToken: session, text: "Morning, room.", clientId: cid() });
    await restJson(t, muse, "/v1/messages");
    const before = (await t.query(api.presence.forRoom, { sessionToken: session, roomId: mainId })).find((f) => f.participant === "muse")!;
    expect(before.cursorSeq).toBeGreaterThanOrEqual(before.ownerLastSeq);

    await t.mutation(api.messages.send, { sessionToken: session, text: "note to self", clientId: cid(), aside: true });
    // Muse reads again: there is nothing it may read, so its cursor cannot move past the aside.
    await restJson(t, muse, "/v1/messages");
    const after = (await t.query(api.presence.forRoom, { sessionToken: session, roomId: mainId })).find((f) => f.participant === "muse")!;
    expect(after.ownerLastSeq).toBe(before.ownerLastSeq);
    expect(after.ownerUnread).toBe(0);
    expect(after.cursorSeq).toBeGreaterThanOrEqual(after.ownerLastSeq);
  });

  it("a blind ask reveals by itself when the owner removes the last asked agent still out", async () => {
    const t = convexTest(schema, modules);
    const { session, mainId, mainMembers, muse, instinct } = await setup(t);
    const ask = await t.mutation(api.asks.create, { sessionToken: session, question: "Pick", targets: ["muse", "duet"], blind: true });
    const m = await agentPost(t, muse, "MUSE-SEALED");
    expect(m.status).toBe(201);
    expect((await askDoc(t, ask.askId)).closedAt).toBeUndefined();
    expect(JSON.stringify(await restJson(t, instinct, "/v1/messages"))).not.toContain("MUSE-SEALED");

    // The owner removes Duet (still out): every asked agent still in the room is in, so the ask opens.
    await t.mutation(api.rooms.update, { sessionToken: session, roomId: mainId, members: mainMembers.filter((h) => h !== "duet") });
    const doc = await askDoc(t, ask.askId);
    expect(doc.closedAt).toBeDefined();
    expect(JSON.stringify(await restJson(t, instinct, "/v1/messages"))).toContain("MUSE-SEALED");
    const got = await t.query(api.asks.get, { sessionToken: session, askId: ask.askId });
    expect(got!.ask.absent).toEqual(["duet"]);
  });

  it("a blind ask whose asked agent left the room reveals once the agents still in have answered", async () => {
    const t = convexTest(schema, modules);
    const { session, mainId, mainMembers, muse, instinct } = await setup(t);
    const ask = await t.mutation(api.asks.create, {
      sessionToken: session,
      question: "Pick",
      targets: ["muse", "duet", "instinct"],
      blind: true,
    });
    await t.mutation(api.rooms.update, { sessionToken: session, roomId: mainId, members: mainMembers.filter((h) => h !== "duet") });
    expect((await askDoc(t, ask.askId)).closedAt).toBeUndefined();
    expect((await agentPost(t, muse, "MUSE-SEALED")).status).toBe(201);
    expect((await askDoc(t, ask.askId)).closedAt).toBeUndefined();
    expect((await agentPost(t, instinct, "INSTINCT-SEALED")).status).toBe(201);
    expect((await askDoc(t, ask.askId)).closedAt).toBeDefined();
    expect(JSON.stringify(await restJson(t, instinct, "/v1/messages"))).toContain("MUSE-SEALED");
  });

  it("a rundown is never an ask answer: the agent's real answer is still the sealed one", async () => {
    const t = convexTest(schema, modules);
    const { session, muse, instinct } = await setup(t);
    const ask = await t.mutation(api.asks.create, { sessionToken: session, question: "Pick", targets: ["muse", "instinct"], blind: true });
    const rundown = await agentPost(t, muse, "Rundown: nothing due today.", { topic: "rundown" });
    expect(rundown.status).toBe(201);
    expect((await askDoc(t, ask.askId)).answers.muse).toBeUndefined();
    vi.advanceTimersByTime(60_000);
    // The owner's nudge addresses Muse again (its rundown used up the ask's address); it is no ask itself.
    await t.mutation(api.messages.send, { sessionToken: session, text: "@muse your pick?", clientId: cid() });
    const answer = await agentPost(t, muse, "MUSE-REAL-ANSWER take the two-bay");
    expect(answer.status).toBe(201);
    expect((await askDoc(t, ask.askId)).answers.muse).toBe(answer.body.message.id);
    const seen = JSON.stringify(await restJson(t, instinct, "/v1/messages"));
    expect(seen).toContain("Rundown: nothing due today.");
    expect(seen).not.toContain("MUSE-REAL-ANSWER");
  });

  it("VERDICT_SHAPE wants a heading block for each section, not one heading naming them all", async () => {
    const t = convexTest(schema, modules);
    const a = await setup(t);
    const { ask } = await verdictReady(t, a);
    const crammed = JSON.stringify({
      blocks: [
        { type: "heading", text: ALL.join("\n") },
        { type: "text", text: "Anything at all, under one heading." },
      ],
    });
    const res = await postArtifact(t, a.muse, { ask_id: ask.askId, content: crammed });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("VERDICT_SHAPE");
    expect((await askDoc(t, ask.askId)).verdictArtifactId).toBeUndefined();
  });

  it("the verdict's announcement mentions nobody: the request is no licence to ping other agents", async () => {
    const t = convexTest(schema, modules);
    const a = await setup(t);
    const { ask } = await verdictReady(t, a);
    const ok = await postArtifact(t, a.muse, { ask_id: ask.askId, title: "@instinct @duet verdict", content: verdictBlocks(ALL) });
    expect(ok.status).toBe(201);
    const msg = await t.run(async (ctx) => (await ctx.db.get("messages", ok.body.message_id as Id<"messages">))!);
    expect(msg.mentions).toEqual([]);
    const mentionRows = await t.run(async (ctx) =>
      (await ctx.db.query("messageMentions").collect()).filter((r) => r.messageId === msg._id),
    );
    expect(mentionRows).toHaveLength(0);
    const ci = await restJson(t, a.instinct, "/v1/check-in");
    expect(ci.rooms.find((r: Body) => r.slug === "main").mentions_for_you).toBe(0);
  });

  it("an expired verdict request is refused, left out of check_in, and reads as expired", async () => {
    const t = convexTest(schema, modules);
    const a = await setup(t);
    const { ask, req } = await verdictReady(t, a);
    vi.advanceTimersByTime(48 * 60 * 60 * 1000 + 1_000);
    const ci = await restJson(t, a.muse, "/v1/check-in");
    expect(ci.waiting.filter((w: Body) => w.kind === "verdict")).toHaveLength(0);
    const late = await postArtifact(t, a.muse, { ask_id: ask.askId, content: verdictBlocks(ALL) });
    expect(late.status).toBe(409);
    expect(late.body.code).toBe("NO_VERDICT_REQUEST");
    const got = await t.query(api.asks.get, { sessionToken: a.session, askId: ask.askId });
    expect(got!.verdictRequest).toMatchObject({ requestId: req.requestId, status: "expired" });
    // A new tap writes a new request.
    const again = await t.mutation(api.asks.requestVerdict, { sessionToken: a.session, askId: ask.askId, target: "muse" });
    expect(again.created).toBe(true);
    expect(again.requestId).not.toBe(req.requestId);
  });
});
