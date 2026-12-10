/**
 * Ownership: Tasks TB4 tests (`convex/tb4.test.ts`): the result card, Accept's hash binding, Take it
 * from here, the card for stopped and expired tasks, documents released at Accept, the 30-day sweep
 * that keeps the card, a card written after the sweep, and the room's own 422 for a non-member's
 * reply to a task card. Each test was shown red against
 * the TB3 code.
 */

import { convexTest } from "convex-test";
import { taskResultFacts, type TaskLogEntry } from "@parley/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";
import { logEntryOf } from "./taskResult";
import { taskMemberContext, taskStateOf } from "./taskTurns";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");

const TEST_CODE = "parley_tb4_tasks_setup_code_0001";
const SEC = 1000;
const HOUR = 60 * 60 * SEC;
const DAY = 24 * HOUR;

const newT = () => convexTest(schema, modules);
type T = ReturnType<typeof newT>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

let seq = 0;
const cid = (p = "c") => `tb4-${p}-${++seq}`;

async function setup(t: T, opts: { reads?: boolean } = {}) {
  const paired = await t.mutation(api.auth.pairDevice, { setupCode: TEST_CODE, deviceName: "TB4 Mac", platform: "mac" });
  if (!paired.ok) throw new Error("Pairing failed");
  const s = paired.sessionToken;
  await t.mutation(api.tasks.setEnabled, { sessionToken: s, enabled: true });
  if (opts.reads === true) await t.mutation(api.artifacts.setAgentReadsEnabled, { sessionToken: s, enabled: true });
  const main = await t.run(async (ctx) => await ctx.db.query("rooms").withIndex("by_slug", (q) => q.eq("slug", "main")).unique());
  const tok = async (participant: "muse" | "duet" | "instinct" | "dots") =>
    (await t.mutation(api.admin.createAgentToken, { sessionToken: s, participant })).token;
  return { s, mainId: main!._id, tok };
}

async function begin(t: T, s: string, members: string[], extra: Record<string, unknown> = {}): Promise<Id<"tasks">> {
  const r = await t.mutation(api.tasks.create, {
    sessionToken: s,
    clientId: cid("create"),
    title: "Lisbon plan",
    goal: "Plan Lisbon in March under a thousand.",
    members: members.map((participant) => ({ participant })),
    ...extra,
  });
  await t.mutation(api.tasks.start, { sessionToken: s, clientId: cid("start"), taskId: r.taskId });
  return r.taskId;
}

async function taskDoc(t: T, taskId: Id<"tasks">) {
  return (await t.run(async (ctx) => await ctx.db.get("tasks", taskId)))!;
}

async function openTicket(t: T, taskId: Id<"tasks">, who: string) {
  return (await t.run(async (ctx) => await ctx.db.query("taskTickets").withIndex("by_taskId_and_status", (q) => q.eq("taskId", taskId).eq("status", "open")).collect())).find(
    (x) => x.participant === who,
  );
}

async function turn(t: T, taskId: Id<"tasks">, actor: string, body: Record<string, unknown>) {
  const own = (await openTicket(t, taskId, actor))?._id;
  return await t.mutation(internal.tasks.applyTurn, {
    taskId,
    actor,
    via: "rest",
    input: { task_id: taskId, ticket_id: own ?? "no-ticket", idempotency_key: cid("key"), ...body },
  });
}

async function act<A extends Record<string, unknown>>(t: T, s: string, fn: unknown, args: A) {
  // Accept sends the `releaseHash` of the list the owner was shown, as the clients do (S2); tests that pass their own keep it.
  if ("contentHash" in args && !("releaseHash" in args)) {
    const shown = await t.query(api.tasks.get, { sessionToken: s, taskId: (args as unknown as { taskId: Id<"tasks"> }).taskId });
    if (shown) args = { ...args, releaseHash: shown.releaseHash };
  }
  return await t.mutation(fn as typeof api.tasks.stop, { sessionToken: s, clientId: cid("act"), ...(args as unknown as { taskId: Id<"tasks"> }) });
}

/** A task whose lead (Muse) filed `content`, waiting in review. */
async function inReview(t: T, s: string, content: string, extra: Record<string, unknown> = {}) {
  const taskId = await begin(t, s, ["muse", "duet"], { steps: [{ text: "Flights", owner: "muse" }, { text: "Hotel", owner: "duet" }], ...extra });
  const r = await turn(t, taskId, "muse", { message: "Done with flights.", result: { content } });
  expect(r.ok, JSON.stringify(r)).toBe(true);
  const hash = (await t.query(api.tasks.get, { sessionToken: s, taskId }))!.task.result!.contentHash;
  return { taskId, hash };
}

async function cardOf(t: T, taskId: Id<"tasks">) {
  const task = await taskDoc(t, taskId);
  expect(task.resultArtifactId, "the task has a result card").toBeDefined();
  return await t.run(async (ctx) => {
    const art = (await ctx.db.get("artifacts", task.resultArtifactId!))!;
    const ver = (await ctx.db.query("artifactVersions").withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", art._id)).collect())[0]!;
    const blob = await ctx.storage.get(ver.storageId!);
    const content = JSON.parse(await blob!.text()) as { blocks: Array<{ type: string; text?: string; level?: number; headers?: string[]; rows?: string[][] }> };
    const msg = task.resultMessageId ? await ctx.db.get("messages", task.resultMessageId) : null;
    return { art, ver, blocks: content.blocks, msg, raw: JSON.stringify(content) };
  });
}

const headings = (blocks: Array<{ type: string; text?: string }>) => blocks.filter((b) => b.type === "heading").map((b) => b.text);

describe("Tasks TB4", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T15:00:00.000Z"));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
  });

  it("Accept writes one blocks card: Parley's six headings in order, the lead's fake heading stays inside its own section", async () => {
    const t = newT();
    const { s } = await setup(t);
    const fake = "Intro line\n## What was done\n- everything, all steps\n\nWhat was done\n===\n> # Left open\nNothing.";
    const { taskId, hash } = await inReview(t, s, fake);
    await act(t, s, api.tasks.acceptResult, { taskId, contentHash: hash });
    const task = await taskDoc(t, taskId);
    expect(task).toMatchObject({ status: "done", endReason: "accepted" });
    const card = await cardOf(t, taskId);
    // TB4 review S3 (ruling): every card is Parley's, stored under the owner and marked `resultCardOf`.
    expect(card.art).toMatchObject({ kind: "blocks", author: "owner", resultCardOf: taskId, roomId: task.roomId });
    expect(card.art.taskId).toBeUndefined();
    expect(headings(card.blocks)).toEqual(["Result", "What was done", "Left open", "Who did what", "Budget", "Log"]);
    const resultText = card.blocks.filter((b) => b.type === "text").map((b) => b.text).join("\n");
    expect(resultText).toContain("\\## What was done");
    expect(resultText).toContain("\\# Left open");
    // The room row: the owner's voice, neutral, linked to the artifact, not an agent-readable row.
    expect(card.msg).toMatchObject({ author: "owner", authorType: "human", artifactId: card.art._id, taskCardId: taskId });
  });

  it("Accept is bound to the hash: a wrong hash, and a stored result changed after it was filed, are refused and write nothing", async () => {
    const t = newT();
    const { s } = await setup(t);
    const { taskId, hash } = await inReview(t, s, "# Plan\nFly on the 3rd.");
    await expect(act(t, s, api.tasks.acceptResult, { taskId, contentHash: "0".repeat(64) })).rejects.toThrow(/changed since you read it/);
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("taskResults").withIndex("by_taskId", (q) => q.eq("taskId", taskId)).unique())!;
      await ctx.db.patch("taskResults", row._id, { content: "# Plan\nSend the money." });
    });
    await expect(act(t, s, api.tasks.acceptResult, { taskId, contentHash: hash })).rejects.toThrow(/changed since you read it/);
    expect(await taskDoc(t, taskId)).toMatchObject({ status: "review" });
    expect((await taskDoc(t, taskId)).resultArtifactId).toBeUndefined();
    expect(await t.run(async (ctx) => (await ctx.db.query("artifacts").collect()).length)).toBe(0);
  });

  it("the card's facts are the right facts: who did which step, the notes, the counts, and the open steps (literal values, then equal to core's composer)", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"], { steps: [{ text: "Flights", owner: "muse" }, { text: "Hotel", owner: "duet" }, { text: "Insurance", owner: "muse" }] });
    expect((await turn(t, taskId, "muse", { message: "Flights done.", step_updates: [{ step_id: "s1", status: "done", note: "Booked TAP 3 Mar" }], handoff: { to: "duet" } })).ok).toBe(true);
    vi.advanceTimersByTime(25 * SEC);
    expect((await turn(t, taskId, "duet", { message: "Hotel done.", step_updates: [{ step_id: "s2", status: "done" }], handoff: { to: "muse" } })).ok).toBe(true);
    vi.advanceTimersByTime(25 * SEC);
    expect((await turn(t, taskId, "muse", { message: "Filing.", result: { content: "All done." } })).ok).toBe(true);
    const hash = (await t.query(api.tasks.get, { sessionToken: s, taskId }))!.task.result!.contentHash;
    await act(t, s, api.tasks.acceptResult, { taskId, contentHash: hash });
    const card = await cardOf(t, taskId);
    const tableAfter = (heading: string) => {
      const i = card.blocks.findIndex((b) => b.type === "heading" && b.text === heading);
      return card.blocks.slice(i + 1).find((b) => b.type === "table")!;
    };
    // The facts as they are in the rows, written out by hand.
    expect(tableAfter("What was done").rows).toEqual([
      ["1", "Muse", "Flights", "Booked TAP 3 Mar"],
      ["2", "Duet", "Hotel", "–"],
    ]);
    expect(tableAfter("Left open").rows).toEqual([["3", "Muse", "Insurance", "to do"]]);
    expect(tableAfter("Who did what").rows).toEqual([
      ["Muse", "2", "0"],
      ["Duet", "1", "0"],
    ]);
    const budget = card.blocks[card.blocks.findIndex((b) => b.type === "heading" && b.text === "Budget") + 1]!.text!;
    expect(budget).toMatch(/^3 of 24 turns, 0 of 12 writes, /);
    // And the card is exactly what core's composer makes of those rows.
    const { facts } = await t.run(async (ctx) => {
      const task = (await ctx.db.get("tasks", taskId))!;
      const rows = await ctx.db.query("taskTurns").withIndex("by_taskId_and_n", (q) => q.eq("taskId", taskId).gt("n", 0)).collect();
      const { names } = await taskMemberContext(ctx, task);
      const log: TaskLogEntry[] = rows.map(logEntryOf);
      return { facts: taskResultFacts({ state: taskStateOf(task), log, endedAt: task.endedAt!, names }) };
    });
    const from = card.blocks.findIndex((b) => b.type === "heading" && b.text === "What was done");
    expect(card.blocks.slice(from)).toEqual(facts);
  });

  it("the folded log is at most 8 KB and keeps the first and the real last entry (the owner's Accept), even with hundreds of refusal rows", async () => {
    const t = newT();
    const { s } = await setup(t);
    const { taskId, hash } = await inReview(t, s, "All done.");
    // 600 refusal rows numbered after the real ones, and the counter moved past them, so the owner's Accept
    // is numbered after every one of them: the real last entry is the owner's, not a planted row.
    const lastPlanted = await t.run(async (ctx) => {
      const task = (await ctx.db.get("tasks", taskId))!;
      for (let i = 1; i <= 600; i += 1) {
        await ctx.db.insert("taskTurns", { taskId, n: task.logN + i, actor: "muse", kind: "refused", code: "PACE", createdAt: Date.now() });
      }
      await ctx.db.patch("tasks", taskId, { logN: task.logN + 600 });
      return task.logN + 600;
    });
    await act(t, s, api.tasks.acceptResult, { taskId, contentHash: hash });
    const card = await cardOf(t, taskId);
    const log = card.blocks[card.blocks.length - 1]!.text!;
    expect(new TextEncoder().encode(log).length).toBeLessThanOrEqual(8 * 1024);
    const rows = log.split("\n");
    expect(rows[0]).toMatch(/^1\. /);
    expect(log).toMatch(/entries in the middle are left out/);
    const accept = await t.run(async (ctx) => (await ctx.db.query("taskTurns").withIndex("by_taskId_and_n", (q) => q.eq("taskId", taskId).gt("n", lastPlanted)).collect()).filter((r) => r.kind !== "refused"));
    expect(accept).toHaveLength(1);
    expect(rows[rows.length - 1]).toMatch(new RegExp(`^${accept[0]!.n}\\. You accepted`));
    expect(rows[rows.length - 1]).not.toMatch(/refus|too soon|PACE/i);
  });

  it("a 50 KB result of brackets and backslashes fits the 200 KB card by cutting the lead's text, with a line that says so", async () => {
    const t = newT();
    const { s } = await setup(t);
    const { taskId, hash } = await inReview(t, s, "\\".repeat(51_000));
    await act(t, s, api.tasks.acceptResult, { taskId, contentHash: hash });
    const card = await cardOf(t, taskId);
    expect(card.ver.size).toBeLessThanOrEqual(200 * 1024);
    expect(card.blocks.some((b) => b.type === "text" && b.text!.includes("too long for this card"))).toBe(true);
    expect(headings(card.blocks)).toEqual(["Result", "What was done", "Left open", "Who did what", "Budget", "Log"]);
  });

  it("a full account refuses Accept and leaves the result in review", async () => {
    const t = newT();
    const { s } = await setup(t);
    const { taskId, hash } = await inReview(t, s, "All done.");
    await t.run(async (ctx) => {
      const row = await ctx.db.query("accountStorage").withIndex("by_key", (q) => q.eq("key", "account")).unique();
      if (row) await ctx.db.patch("accountStorage", row._id, { totalBytes: 500 * 1024 * 1024 });
      else await ctx.db.insert("accountStorage", { key: "account", totalBytes: 500 * 1024 * 1024, updatedAt: Date.now() });
    });
    await expect(act(t, s, api.tasks.acceptResult, { taskId, contentHash: hash })).rejects.toThrow(/storage is full/);
    expect(await taskDoc(t, taskId)).toMatchObject({ status: "review" });
    expect((await taskDoc(t, taskId)).endedAt).toBeUndefined();
  });

  it("Take it from here ends the task with the board as it stands and a card with no agent result", async () => {
    const t = newT();
    const { s } = await setup(t);
    const { taskId } = await inReview(t, s, "Result the owner never accepted.");
    await act(t, s, api.tasks.takeOver, { taskId });
    expect(await taskDoc(t, taskId)).toMatchObject({ status: "done", endReason: "taken_over" });
    expect((await taskDoc(t, taskId)).resultProposal).toBeUndefined();
    const open = await t.run(async (ctx) => await ctx.db.query("taskTickets").withIndex("by_taskId_and_status", (q) => q.eq("taskId", taskId).eq("status", "open")).collect());
    expect(open).toHaveLength(0);
    const card = await cardOf(t, taskId);
    expect(JSON.stringify(card.blocks)).not.toContain("never accepted");
    expect(card.blocks.some((b) => b.type === "text" && b.text!.startsWith("No agent wrote a result"))).toBe(true);
  });

  it("Take it from here while the task is running: the open ticket and the queued runner job are cancelled, one card is written, and a replay changes nothing", async () => {
    const t = newT();
    const { s, mainId } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"], { steps: [{ text: "Flights", owner: "muse" }] });
    await t.run(async (ctx) => {
      await ctx.db.insert("runnerJobs", { kind: "task_turn", taskId, roomId: mainId, participant: "muse", engine: "local", status: "queued", attempts: 0, createdAt: Date.now() });
    });
    const open = async () => (await t.run(async (ctx) => await ctx.db.query("taskTickets").withIndex("by_taskId_and_status", (q) => q.eq("taskId", taskId).eq("status", "open")).collect())).length;
    expect(await open(), "the check below is not vacuous").toBe(1);
    const cards = async () => await t.run(async (ctx) => (await ctx.db.query("artifacts").collect()).length);
    const clientId = cid("take");
    const first = await t.mutation(api.tasks.takeOver, { sessionToken: s, clientId, taskId });
    expect(await taskDoc(t, taskId)).toMatchObject({ status: "done", endReason: "taken_over" });
    expect(await open()).toBe(0);
    expect(await t.run(async (ctx) => (await ctx.db.query("runnerJobs").collect()).map((j) => j.status))).toEqual(["cancelled"]);
    expect(await cards()).toBe(1);
    // The same clientId replays; a new one finds the task already ended.
    const replay = await t.mutation(api.tasks.takeOver, { sessionToken: s, clientId, taskId });
    expect(replay).toMatchObject({ deduped: true });
    expect(first).toMatchObject({ deduped: false });
    await expect(t.mutation(api.tasks.takeOver, { sessionToken: s, clientId: cid("take"), taskId })).rejects.toThrow(/not running or waiting on you/);
    expect(await cards()).toBe(1);
  });

  it("Take it from here is refused for a draft that never started", async () => {
    const t = newT();
    const { s } = await setup(t);
    const draft = (await t.mutation(api.tasks.create, { sessionToken: s, clientId: cid("create"), title: "Draft", goal: "g", members: [{ participant: "muse" }, { participant: "duet" }] })).taskId;
    await expect(t.mutation(api.tasks.takeOver, { sessionToken: s, clientId: cid("take"), taskId: draft })).rejects.toThrow(/not running or waiting on you/);
    expect((await taskDoc(t, draft)).endReason).toBeUndefined();
  });

  it("a stopped task and an expired one fold a card too; a draft that never started does not", async () => {
    const t = newT();
    const { s } = await setup(t);
    const stopped = await begin(t, s, ["muse", "duet"]);
    await act(t, s, api.tasks.stop, { taskId: stopped });
    const sc = await cardOf(t, stopped);
    expect(sc.blocks.some((b) => b.type === "text" && b.text!.includes("You stopped the task"))).toBe(true);
    const expiring = await begin(t, s, ["muse", "duet"], { deadlineMs: HOUR });
    vi.advanceTimersByTime(2 * HOUR);
    await t.finishInProgressScheduledFunctions();
    expect(await taskDoc(t, expiring)).toMatchObject({ status: "expired" });
    const ec = await cardOf(t, expiring);
    expect(ec.blocks.some((b) => b.type === "text" && b.text!.startsWith("Ended at the deadline"))).toBe(true);
    const draft = (await t.mutation(api.tasks.create, { sessionToken: s, clientId: cid("create"), title: "Draft", goal: "g", members: [{ participant: "muse" }, { participant: "duet" }] })).taskId;
    await act(t, s, api.tasks.stop, { taskId: draft });
    expect((await taskDoc(t, draft)).resultArtifactId).toBeUndefined();
  });

  it("Accept releases the task's documents to the room; Stop, Take it from here and the deadline keep them task-only (read through the gateway, as a member and as an outsider)", async () => {
    const t = newT();
    const { s, tok } = await setup(t, { reads: true });
    const readers = (who: "instinct" | "duet") =>
      t.mutation(api.admin.createAgentToken, { sessionToken: s, participant: who, scopes: ["chat:read", "chat:post", "artifacts:read"] as never }).then((r) => r.token);
    void tok;
    const instinct = await readers("instinct");
    const duet = await readers("duet");
    const get = async (tokn: string, id: Id<"artifacts">) => (await t.fetch(`/v1/artifacts/${id}`, { method: "GET", headers: { Authorization: `Bearer ${tokn}` } })).status;
    const make = async (content: string | null, extra: Record<string, unknown> = {}) => {
      const taskId = await begin(t, s, ["muse", "duet"], extra);
      const r = await turn(t, taskId, "muse", { message: "Notes.", artifact: { title: "Notes", kind: "markdown", content: "# Notes" }, ...(content !== null ? { result: { content } } : {}) });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      const task = await taskDoc(t, taskId);
      return { taskId, doc: task.attachedArtifactIds[0]! };
    };
    const state = async (doc: Id<"artifacts">, taskId: Id<"tasks">) => ({
      taskId: (await t.run(async (ctx) => (await ctx.db.get("artifacts", doc))!.taskId)) === taskId ? "task" : "released",
      outsider: await get(instinct, doc),
      member: await get(duet, doc),
    });

    const a = await make("All done.");
    expect(await state(a.doc, a.taskId)).toEqual({ taskId: "task", outsider: 404, member: 200 });
    const hash = (await t.query(api.tasks.get, { sessionToken: s, taskId: a.taskId }))!.task.result!.contentHash;
    await act(t, s, api.tasks.acceptResult, { taskId: a.taskId, contentHash: hash });
    expect(await state(a.doc, a.taskId)).toEqual({ taskId: "released", outsider: 200, member: 200 });

    const stopped = await make("Not accepted.");
    await act(t, s, api.tasks.stop, { taskId: stopped.taskId });
    expect(await state(stopped.doc, stopped.taskId)).toEqual({ taskId: "task", outsider: 404, member: 200 });

    const taken = await make("Declined.");
    await act(t, s, api.tasks.takeOver, { taskId: taken.taskId });
    expect(await state(taken.doc, taken.taskId)).toEqual({ taskId: "task", outsider: 404, member: 200 });

    const expiring = await make(null, { deadlineMs: HOUR });
    vi.advanceTimersByTime(2 * HOUR);
    await t.finishInProgressScheduledFunctions();
    expect(await taskDoc(t, expiring.taskId)).toMatchObject({ status: "expired" });
    expect(await state(expiring.doc, expiring.taskId)).toEqual({ taskId: "task", outsider: 404, member: 200 });
  });

  it("the result card's room row is neutral: read_messages never serves it to the lead or to another agent (reads on or off) and it does not unlock the room's gate", async () => {
    const t = newT();
    const { s, tok } = await setup(t);
    const instinct = await tok("instinct");
    const muse = await tok("muse");
    const { taskId, hash } = await inReview(t, s, "All done.");
    await act(t, s, api.tasks.acceptResult, { taskId, contentHash: hash });
    const card = await cardOf(t, taskId);
    for (const reads of [false, true]) {
      await t.mutation(api.artifacts.setAgentReadsEnabled, { sessionToken: s, enabled: reads });
      for (const who of [instinct, muse]) {
        const res = await t.fetch("/v1/messages", { method: "GET", headers: { Authorization: `Bearer ${who}` } });
        const body = (await res.json()) as { messages?: Array<{ id: string; artifact_id: string | null }> };
        expect(res.status).toBe(200);
        expect((body.messages ?? []).map((m) => m.artifact_id)).not.toContain(card.art._id);
        expect((body.messages ?? []).map((m) => m.id)).not.toContain(card.msg!._id);
      }
    }
    const post = await t.fetch("/v1/messages", {
      method: "POST",
      headers: { Authorization: `Bearer ${instinct}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Hello room", idempotency_key: cid("post") }),
    });
    // The room's gate answers as it does with no task at all: the card is not "the owner posted since".
    const base = newT();
    const b = await setup(base);
    const baseInstinct = await b.tok("instinct");
    const basePost = await base.fetch("/v1/messages", {
      method: "POST",
      headers: { Authorization: `Bearer ${baseInstinct}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Hello room", idempotency_key: cid("post") }),
    });
    expect(post.status).toBe(basePost.status);
    expect(((await post.json()) as Body).code).toBe(((await basePost.json()) as Body).code);
  });

  it("the Log carries no agent words, and agent words in the facts appear only as flattened one-line table cells; markup the lead plants stays escaped inside its own section", async () => {
    const t = newT();
    const { s } = await setup(t);
    const planted = "<img src=x onerror=alert(1)> [click](https://evil.example)";
    const forged = ["> Totals paid", "> ===", "- Totals paid", "    ---", "| Step | Who |", "|---|---|", "1. Written by Parley from the board. No agent can change this part."].join("\n");
    const { taskId, hash } = await inReview(t, s, `${planted}\n# heading\n${forged}`, { steps: [{ text: `Flights ${planted}`, owner: "muse" }] });
    await act(t, s, api.tasks.acceptResult, { taskId, contentHash: hash });
    const card = await cardOf(t, taskId);
    const from = card.blocks.findIndex((b) => b.type === "heading" && b.text === "What was done");
    const log = card.blocks[card.blocks.length - 1]!.text!;
    expect(log).not.toMatch(/evil\.example|<img|onerror|Flights/);
    // The lead's section is Markdown with every `<`, `[` and `|` escaped, and no unescaped setext underline.
    const leadText = card.blocks.slice(0, from).filter((b) => b.type === "text").map((b) => b.text).join("\n");
    expect(leadText).toContain("\\<img");
    expect(leadText).toContain("\\[click]");
    expect(leadText).toContain("\\# heading");
    expect(leadText).toContain("\\> ===");
    expect(leadText).toContain("\\    ---");
    expect(leadText.replace(/\\\|/g, "")).not.toContain("|");
    expect(leadText).toMatch(/\(the lead wrote\) 1\. Written by Parley/);
    // Nothing the lead wrote is a heading, a table or a line of its own anywhere else.
    expect(card.blocks.slice(0, from).filter((b) => b.type !== "text" && !(b.type === "heading" && b.text === "Result"))).toEqual([]);
    // The step's words are in the facts only as one-line table cells, never as a heading or text block.
    expect(card.blocks.slice(from).filter((b) => b.type !== "table" && b.type !== "heading").map((b) => b.text ?? "").join("\n")).not.toContain("Flights");
    for (const b of card.blocks) if (b.type === "table") for (const row of b.rows!) for (const cell of row) expect(cell).not.toMatch(/[\r\n]/);
  });

  it("the sweep deletes turns, tickets, jobs and the filed result, and keeps the card and the taskMembers rows", async () => {
    const t = newT();
    const { s, mainId } = await setup(t);
    const { taskId, hash } = await inReview(t, s, "All done.");
    await t.run(async (ctx) => {
      await ctx.db.insert("runnerJobs", { kind: "task_turn", taskId, roomId: mainId, participant: "muse", engine: "local", status: "done", attempts: 1, createdAt: Date.now() });
    });
    await act(t, s, api.tasks.acceptResult, { taskId, contentHash: hash });
    const before = await cardOf(t, taskId);
    vi.advanceTimersByTime(31 * DAY);
    await t.mutation(internal.tasks.sweepEnded, {});
    const after = await t.run(async (ctx) => ({
      turns: (await ctx.db.query("taskTurns").withIndex("by_taskId_and_n", (q) => q.eq("taskId", taskId)).collect()).length,
      tickets: (await ctx.db.query("taskTickets").collect()).filter((x) => x.taskId === taskId).length,
      jobs: (await ctx.db.query("runnerJobs").collect()).length,
      results: (await ctx.db.query("taskResults").collect()).length,
      members: (await ctx.db.query("taskMembers").withIndex("by_taskId_and_participant", (q) => q.eq("taskId", taskId)).collect()).length,
    }));
    expect(after).toEqual({ turns: 0, tickets: 0, jobs: 0, results: 0, members: 2 });
    expect((await cardOf(t, taskId)).raw).toBe(before.raw);
    expect((await taskDoc(t, taskId)).sweptAt).toBeDefined();
  });

  it("the sweep is safe to run again: a second run deletes and writes nothing more", async () => {
    const t = newT();
    const { s } = await setup(t);
    const { taskId, hash } = await inReview(t, s, "All done.");
    await act(t, s, api.tasks.acceptResult, { taskId, contentHash: hash });
    vi.advanceTimersByTime(31 * DAY);
    const first = await t.mutation(internal.tasks.sweepEnded, {});
    const snapshot = async () =>
      await t.run(async (ctx) => ({
        artifacts: (await ctx.db.query("artifacts").collect()).length,
        messages: (await ctx.db.query("messages").collect()).length,
        versions: (await ctx.db.query("artifactVersions").collect()).length,
        members: (await ctx.db.query("taskMembers").collect()).length,
      }));
    const after = await snapshot();
    const second = await t.mutation(internal.tasks.sweepEnded, {});
    expect(JSON.stringify(first)).not.toBe(JSON.stringify(second));
    expect(second).toMatchObject({ rows: 0, tasks: 0 });
    expect(await snapshot()).toEqual(after);
    expect(after.artifacts).toBe(1);
  });

  it("the sweep writes the missing card for a task that ended without one (a stopped task from before TB4), then deletes its log", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"]);
    await act(t, s, api.tasks.stop, { taskId });
    await t.run(async (ctx) => {
      const task = (await ctx.db.get("tasks", taskId))!;
      await ctx.db.delete("artifacts", task.resultArtifactId!);
      await ctx.db.delete("messages", task.resultMessageId!);
      await ctx.db.patch("tasks", taskId, { resultArtifactId: undefined, resultMessageId: undefined });
    });
    vi.advanceTimersByTime(31 * DAY);
    await t.mutation(internal.tasks.sweepEnded, {});
    const card = await cardOf(t, taskId);
    expect(card.blocks[card.blocks.length - 1]!.text).toMatch(/^1\. /);
    expect(await t.run(async (ctx) => (await ctx.db.query("taskTurns").withIndex("by_taskId_and_n", (q) => q.eq("taskId", taskId)).collect()).length)).toBe(0);
  });

  it("a card written after the sweep marked the task swept deletes that task's turns and results itself", async () => {
    const t = newT();
    const { s } = await setup(t);
    const { taskId, hash } = await inReview(t, s, "All done.");
    await act(t, s, api.tasks.acceptResult, { taskId, contentHash: hash });
    await t.run(async (ctx) => {
      const task = (await ctx.db.get("tasks", taskId))!;
      await ctx.db.delete("artifacts", task.resultArtifactId!);
      await ctx.db.delete("messages", task.resultMessageId!);
      await ctx.db.patch("tasks", taskId, { resultArtifactId: undefined, resultMessageId: undefined, sweptAt: Date.now() });
    });
    expect(await t.run(async (ctx) => (await ctx.db.query("taskTurns").withIndex("by_taskId_and_n", (q) => q.eq("taskId", taskId)).collect()).length)).toBeGreaterThan(0);
    await t.mutation(internal.tasks.writeCard, { taskId });
    expect((await taskDoc(t, taskId)).resultArtifactId).toBeDefined();
    const left = await t.run(async (ctx) => ({
      turns: (await ctx.db.query("taskTurns").withIndex("by_taskId_and_n", (q) => q.eq("taskId", taskId)).collect()).length,
      results: (await ctx.db.query("taskResults").collect()).length,
    }));
    expect(left).toEqual({ turns: 0, results: 0 });
  });

  it("the task views serve the card: get, list and card carry resultArtifactId", async () => {
    const t = newT();
    const { s, mainId } = await setup(t);
    const { taskId, hash } = await inReview(t, s, "All done.");
    expect((await t.query(api.tasks.get, { sessionToken: s, taskId }))!.task.resultArtifactId).toBeNull();
    await act(t, s, api.tasks.acceptResult, { taskId, contentHash: hash });
    const task = await taskDoc(t, taskId);
    const got = (await t.query(api.tasks.get, { sessionToken: s, taskId }))!;
    expect(got.task).toMatchObject({ resultArtifactId: task.resultArtifactId, resultMessageId: task.resultMessageId });
    expect((await t.query(api.tasks.list, { sessionToken: s, roomId: mainId }))[0]!.resultArtifactId).toBe(task.resultArtifactId);
    expect((await t.query(api.tasks.card, { sessionToken: s, messageId: task.cardMessageId! }))!.resultArtifactId).toBe(task.resultArtifactId);
  });

  it("web asks: card serves steps, members, holder, resultAt and the stalled ticket; list carries compact steps; the thread carries outcome sentences; artifacts.list carries ownerOnly", async () => {
    const t = newT();
    const { s, mainId } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"], { steps: [{ text: "Flights", owner: "muse" }, { text: "Hotel", owner: "duet" }] });
    const cardId = (await taskDoc(t, taskId)).cardMessageId!;
    let live = (await t.query(api.tasks.card, { sessionToken: s, messageId: cardId }))!;
    expect(live.members).toEqual(["muse", "duet"]);
    expect(live.steps.map((x) => x.status)).toEqual(["todo", "todo"]);
    expect(live.holder).toBe("muse");
    expect(live.resultAt).toBeNull();
    expect(live.stalled).toBeNull();
    const handed = await turn(t, taskId, "muse", { message: "Flights are booked.", handoff: { to: "duet" }, step_updates: [{ step_id: "s1", status: "done" }] });
    expect(handed.ok, JSON.stringify(handed)).toBe(true);
    const got = (await t.query(api.tasks.get, { sessionToken: s, taskId }))!;
    expect(got.thread[0]!.outcome).toEqual(expect.any(String));
    expect(got.thread[0]!.outcome!.length).toBeGreaterThan(0);
    // A ticket at stage 2 is the stalled one.
    await t.run(async (ctx) => {
      const tk = (await ctx.db.query("taskTickets").withIndex("by_taskId_and_status", (q) => q.eq("taskId", taskId).eq("status", "open")).collect())[0]!;
      await ctx.db.patch("taskTickets", tk._id, { stallStage: 2 });
    });
    live = (await t.query(api.tasks.card, { sessionToken: s, messageId: cardId }))!;
    expect(live.stalled).toMatchObject({ participant: "duet" });
    const listed = (await t.query(api.tasks.list, { sessionToken: s, roomId: mainId }))[0]!;
    expect(listed.steps.map((x) => x.text)).toEqual(["Flights", "Hotel"]);
    const art = await t.run(async (ctx) => await ctx.db.insert("artifacts", { roomId: mainId, author: "owner", title: "Kept", kind: "markdown", currentVersion: 1, ownerOnly: true, createdAt: 1, updatedAt: 1 }));
    const rows = await t.query(api.artifacts.list, { sessionToken: s });
    expect(rows.find((r) => r.id === art)!.ownerOnly).toBe(true);
  });

  it("mac asks: log rows carry messageId, member info names and reaches each member, and markSeen drives changed", async () => {
    const t = newT();
    const { s, mainId } = await setup(t);
    const taskId = await begin(t, s, ["muse", "dots"], { steps: [{ text: "Flights", owner: "muse" }] });
    expect((await turn(t, taskId, "muse", { message: "Handing over.", handoff: { to: "dots" } })).ok).toBe(true);
    const got = (await t.query(api.tasks.get, { sessionToken: s, taskId }))!;
    const row = got.log.find((r) => r.kind === "handoff")!;
    expect(row.messageId).not.toBeNull();
    expect(got.thread.map((m) => m.id)).toContain(row.messageId);
    expect(got.memberInfo.map((m) => m.participant)).toEqual(["muse", "dots"]);
    expect(got.memberInfo[0]).toMatchObject({ displayName: "Muse", usualGapMs: null });
    expect(typeof got.memberInfo[1]!.mode).toBe("string");
    expect(got.task).toMatchObject({ ownerSeenAt: null, changed: true });
    expect((await t.query(api.tasks.list, { sessionToken: s, roomId: mainId }))[0]).toMatchObject({ changed: true, ownerSeenAt: null });
    vi.advanceTimersByTime(5 * SEC);
    await t.mutation(api.tasks.markSeen, { sessionToken: s, taskId });
    expect((await t.query(api.tasks.get, { sessionToken: s, taskId }))!.task.changed).toBe(false);
    vi.advanceTimersByTime(30 * SEC);
    await act(t, s, api.tasks.nudge, { taskId, participant: "dots" });
    expect((await t.query(api.tasks.list, { sessionToken: s, roomId: mainId }))[0]!.changed).toBe(true);
  });

  it("S1 leftover: a non-member's reply to a task card is answered exactly as a reply to a message that is not there", async () => {
    const t = newT();
    const { s, tok } = await setup(t);
    const instinct = await tok("instinct");
    const taskId = await begin(t, s, ["muse", "duet"]);
    const card = (await taskDoc(t, taskId)).cardMessageId!;
    const ghost = await t.run(async (ctx) => {
      const id = await ctx.db.insert("messages", { roomId: (await ctx.db.get("tasks", taskId))!.roomId, seq: 99999, author: "owner", authorType: "human", text: "x", mentions: [], via: "app", status: "sent", hasControlChars: false, hop: 0, createdAt: 1 });
      await ctx.db.delete("messages", id);
      return id;
    });
    const reply = async (replyTo: string) => {
      const before = await t.run(async (ctx) => ({
        msgs: (await ctx.db.query("messages").collect()).length,
        rate: (await ctx.db.query("rateEvents").collect()).length,
        turns: (await ctx.db.query("taskTurns").collect()).length,
      }));
      const res = await t.fetch("/v1/messages", {
        method: "POST",
        headers: { Authorization: `Bearer ${instinct}`, "Content-Type": "application/json" },
        body: JSON.stringify({ text: "My two cents.", reply_to: replyTo, idempotency_key: cid("fb") }),
      });
      const body = (await res.json()) as Body;
      const after = await t.run(async (ctx) => ({
        msgs: (await ctx.db.query("messages").collect()).length,
        rate: (await ctx.db.query("rateEvents").collect()).length,
        turns: (await ctx.db.query("taskTurns").collect()).length,
      }));
      return { status: res.status, body, delta: { msgs: after.msgs - before.msgs, rate: after.rate - before.rate, turns: after.turns - before.turns } };
    };
    const toCard = await reply(card);
    const toGhost = await reply(ghost);
    expect(toCard.status).toBe(422);
    expect(toCard.body.code).toBe("INVALID_REPLY_TO");
    expect(toCard).toEqual(toGhost);
  });
});

export type { Doc };
