/**
 * Ownership: Tasks TB2 acceptance tests (`convex/tasks.test.ts`): the twelve loop-safety tests of
 * TB2 (test 1 per the TB1 ruling: reach `turnsMax` through the owner's Continue between
 * pauses), one test per room read path for test 7, the review C2 refusal limiter, the card's
 * neutrality and "no write per turn", idempotency of the owner's acts and of a turn, timers, reads, the
 * sweep and the budget-report rows. Every rule is core's; these prove Convex loads and writes it
 * in one mutation and keeps task rows out of every room path.
 */

import { convexTest } from "convex-test";
import { getNewYorkDayBoundsMs } from "@parley/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";
import { cancelDeadlineJob, insertThreadRow } from "./taskTurns";
import { budgetLines } from "../scripts/budget-report.mjs";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");

const TEST_CODE = "parley_tb2_tasks_setup_code_0001";
const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const newT = () => convexTest(schema, modules);
type T = ReturnType<typeof newT>;
type Agent = "muse" | "duet" | "instinct" | "dots";
// Gateway bodies are JSON; the tests read them loosely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

let seq = 0;
const cid = (p = "c") => `tb2-${p}-${++seq}`;

async function setup(t: T, opts: { enable?: boolean } = {}) {
  const paired = await t.mutation(api.auth.pairDevice, { setupCode: TEST_CODE, deviceName: "TB2 Mac", platform: "mac" });
  if (!paired.ok) throw new Error("Pairing failed");
  const s = paired.sessionToken;
  if (opts.enable !== false) await t.mutation(api.tasks.setEnabled, { sessionToken: s, enabled: true });
  const main = await t.run(async (ctx) => await ctx.db.query("rooms").withIndex("by_slug", (q) => q.eq("slug", "main")).unique());
  return { s, mainId: main!._id };
}

async function token(t: T, s: string, participant: Agent): Promise<string> {
  return (await t.mutation(api.admin.createAgentToken, { sessionToken: s, participant })).token;
}

function bearer(tok: string) {
  return { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" };
}

async function restGet(t: T, tok: string, path: string) {
  const res = await t.fetch(path, { method: "GET", headers: bearer(tok) });
  return { status: res.status, text: await res.text() };
}

async function agentPost(t: T, tok: string, text: string, extra: Record<string, unknown> = {}) {
  const res = await t.fetch("/v1/messages", { method: "POST", headers: bearer(tok), body: JSON.stringify({ text, idempotency_key: cid("post"), ...extra }) });
  return { status: res.status, body: (await res.json()) as Body };
}

async function mcp(t: T, tok: string, name: string, args: Record<string, unknown>) {
  const res = await t.fetch("/mcp", {
    method: "POST",
    headers: bearer(tok),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  return await res.text();
}

async function ownerSay(t: T, s: string, text: string, extra: Record<string, unknown> = {}) {
  return await t.mutation(api.messages.send, { sessionToken: s, text, clientId: cid("say"), ...extra });
}

async function newTask(t: T, s: string, members: string[], extra: Record<string, unknown> = {}): Promise<Id<"tasks">> {
  const r = await t.mutation(api.tasks.create, {
    sessionToken: s,
    clientId: cid("create"),
    title: "Lisbon plan",
    goal: "Plan Lisbon in March under a thousand.",
    members: members.map((participant) => ({ participant })),
    ...extra,
  });
  return r.taskId;
}

async function startTask(t: T, s: string, taskId: Id<"tasks">) {
  return await t.mutation(api.tasks.start, { sessionToken: s, clientId: cid("start"), taskId });
}

async function begin(t: T, s: string, members: string[], extra: Record<string, unknown> = {}) {
  const taskId = await newTask(t, s, members, extra);
  await startTask(t, s, taskId);
  return taskId;
}

async function tickets(t: T, taskId: Id<"tasks">, status: Doc<"taskTickets">["status"] = "open") {
  return await t.run(
    async (ctx) => await ctx.db.query("taskTickets").withIndex("by_taskId_and_status", (q) => q.eq("taskId", taskId).eq("status", status)).collect(),
  );
}

async function allTickets(t: T, taskId: Id<"tasks">) {
  const out: Doc<"taskTickets">[] = [];
  for (const st of ["open", "used", "passed", "expired", "cancelled"] as const) out.push(...(await tickets(t, taskId, st)));
  return out;
}

async function taskDoc(t: T, taskId: Id<"tasks">) {
  return (await t.run(async (ctx) => await ctx.db.get("tasks", taskId)))!;
}

async function logRows(t: T, taskId: Id<"tasks">) {
  return await t.run(async (ctx) => await ctx.db.query("taskTurns").withIndex("by_taskId_and_n", (q) => q.eq("taskId", taskId)).collect());
}

async function queuedJobs(t: T, taskId: Id<"tasks">) {
  return await t.run(async (ctx) => {
    const q = await ctx.db.query("runnerJobs").withIndex("by_taskId_and_status", (x) => x.eq("taskId", taskId).eq("status", "queued")).collect();
    const c = await ctx.db.query("runnerJobs").withIndex("by_taskId_and_status", (x) => x.eq("taskId", taskId).eq("status", "claimed")).collect();
    return [...q, ...c];
  });
}

/** One `task_turn` through the single writer, with the actor's own open ticket unless one is named. */
async function turn(t: T, taskId: Id<"tasks">, actor: string, body: Record<string, unknown>, opts: { ticketId?: string; key?: string } = {}) {
  const own = (await tickets(t, taskId)).find((x) => x.participant === actor)?._id;
  return await t.mutation(internal.tasks.applyTurn, {
    taskId,
    actor,
    via: "rest",
    input: { task_id: taskId, ticket_id: opts.ticketId ?? own ?? "no-ticket", idempotency_key: opts.key ?? cid("key"), ...body },
  });
}

const wait = (ms = 21 * SEC) => vi.advanceTimersByTime(ms);

async function act<A extends Record<string, unknown>>(t: T, s: string, fn: unknown, args: A) {
  // Accept sends the `releaseHash` of the list the owner was shown, as both clients do.
  if ("contentHash" in args && !("releaseHash" in args)) {
    const shown = await t.query(api.tasks.get, { sessionToken: s, taskId: (args as unknown as { taskId: Id<"tasks"> }).taskId });
    if (shown) args = { ...args, releaseHash: shown.releaseHash };
  }
  return await t.mutation(fn as typeof api.tasks.stop, { sessionToken: s, clientId: cid("act"), ...(args as unknown as { taskId: Id<"tasks"> }) });
}

/** The task row without the fields every write moves. */
function stable(d: Doc<"tasks">) {
  const { logN: _l, version: _v, updatedAt: _u, _creationTime: _c, ...rest } = d;
  return rest;
}

/** Drives a chain: whoever holds the one open ticket hands to `next(holder)`; stops when it waits. */
async function playChain(t: T, taskId: Id<"tasks">, next: (holder: string) => string, opts: { mention?: (i: number) => boolean } = {}) {
  let landed = 0;
  for (let i = 0; i < 80; i += 1) {
    const task = await taskDoc(t, taskId);
    if (task.status !== "running") return landed;
    const open = await tickets(t, taskId);
    expect(open).toHaveLength(1);
    const holder = open[0]!.participant;
    const to = next(holder);
    const body = opts.mention?.(i) ? { message: `@${to} over to you (${seq}-${i})` } : { message: `turn ${seq}-${i}`, handoff: { to } };
    const r = await turn(t, taskId, holder, body);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    landed += 1;
    wait();
  }
  return landed;
}

describe("Tasks TB2", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T15:00:00.000Z"));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
  });

  // -------------------------------------------------------------------------------------------
  // Loop safety 1 to 12
  // -------------------------------------------------------------------------------------------

  it("1. two members handing off stop at exactly turnsMax (Continue between pauses); it then waits with one Needs-you row", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"], { turnsMax: 16 });
    const other = (h: string) => (h === "muse" ? "duet" : "muse");
    let landed = 0;
    const pauses: string[] = [];
    for (let round = 0; round < 6; round += 1) {
      landed += await playChain(t, taskId, other);
      const task = await taskDoc(t, taskId);
      pauses.push(`${task.waitReason}@${task.budget.turnsUsed}`);
      if (task.waitReason === "budget_turns") break;
      await act(t, s, api.tasks.continue, { taskId });
    }
    const task = await taskDoc(t, taskId);
    expect(landed).toBe(16);
    expect(task.budget).toMatchObject({ turnsUsed: 16, turnsMax: 16 });
    expect(pauses).toEqual(["pair@7", "pair@14", "budget_turns@16"]);
    expect(task.status).toBe("waiting_owner");
    // Test 6: the cap hit leaves no open ticket and no queued job.
    expect(await tickets(t, taskId)).toHaveLength(0);
    expect(await queuedJobs(t, taskId)).toHaveLength(0);
    // The next turn is refused 409. Core checks the ticket first (rule 1), and the spent budget wrote
    // none, so the code is TICKET (an open question); a ticket held from before is TASK_BUDGET (1b).
    const next = await turn(t, taskId, "duet", { message: "one more" });
    expect(next).toMatchObject({ ok: false, status: 409, code: "TICKET" });
    const rows = (await t.query(api.tasks.needing, { sessionToken: s })).filter((r) => r.taskId === taskId);
    expect(rows).toEqual([expect.objectContaining({ kind: "waiting", waitReason: "budget_turns", sentence: "Lisbon plan has used its 16 turns." })]);
  });

  it("1b. a ticket written before the budget ran out is refused 409 TASK_BUDGET, and Give 12 more lets it land", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"], { steps: [{ text: "Flights", owner: "muse" }, { text: "Hotels", owner: "duet" }] });
    await t.run(async (ctx) => {
      const d = await ctx.db.get("tasks", taskId);
      await ctx.db.patch("tasks", taskId, { budget: { ...d!.budget, turnsUsed: d!.budget.turnsMax - 1 } });
    });
    expect((await turn(t, taskId, "muse", { message: "last unit" })).ok).toBe(true);
    wait();
    expect(await turn(t, taskId, "duet", { message: "over budget" })).toMatchObject({ ok: false, status: 409, code: "TASK_BUDGET" });
    expect((await taskDoc(t, taskId)).waitReason).toBe("budget_turns");
    await act(t, s, api.tasks.extend, { taskId, kind: "turns" });
    expect((await turn(t, taskId, "duet", { message: "after Give 12 more" })).ok).toBe(true);
  });

  it("2. two turns in the same instant against the last unit of budget: exactly one applies (concurrent mutations, 50 runs)", async () => {
    let applied = 0;
    for (let run = 0; run < 50; run += 1) {
      const t = newT();
      const { s } = await setup(t);
      const taskId = await begin(t, s, ["muse", "duet"], { steps: [{ text: "A", owner: "muse" }, { text: "B", owner: "duet" }] });
      await t.run(async (ctx) => {
        const d = await ctx.db.get("tasks", taskId);
        await ctx.db.patch("tasks", taskId, { budget: { ...d!.budget, turnsUsed: d!.budget.turnsMax - 1 } });
      });
      const [a, b] = await Promise.all([turn(t, taskId, "muse", { message: `m ${run}` }), turn(t, taskId, "duet", { message: `d ${run}` })]);
      expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
      // The loser is refused by the budget itself (not by the pace floor): the budget was written back.
      expect([a, b].find((r) => !r.ok)).toMatchObject({ ok: false, status: 409, code: "TASK_BUDGET" });
      const d = await taskDoc(t, taskId);
      expect(d.budget.turnsUsed).toBe(d.budget.turnsMax);
      expect((await logRows(t, taskId)).filter((r) => r.kind === "message")).toHaveLength(1);
      applied += 1;
    }
    expect(applied).toBe(50);
  }, 120_000);

  it("2b. the same, 11 s apart so the pace floor is out of the way: the second turn is refused TASK_BUDGET", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"], { steps: [{ text: "A", owner: "muse" }, { text: "B", owner: "duet" }] });
    await t.run(async (ctx) => {
      const d = await ctx.db.get("tasks", taskId);
      await ctx.db.patch("tasks", taskId, { budget: { ...d!.budget, turnsUsed: d!.budget.turnsMax - 1 } });
    });
    expect((await turn(t, taskId, "muse", { message: "the last unit" })).ok).toBe(true);
    wait(11 * SEC);
    expect(await turn(t, taskId, "duet", { message: "one too many" })).toMatchObject({ ok: false, status: 409, code: "TASK_BUDGET" });
    expect((await taskDoc(t, taskId)).budget.turnsUsed).toBe((await taskDoc(t, taskId)).budget.turnsMax);
  });

  it("3. checkpoint: a ring of three takes exactly 8 turns; the 8th lands without its hand-off; Continue resets run and pair counts only; room counters untouched", async () => {
    const t = newT();
    const { s, mainId } = await setup(t);
    await ownerSay(t, s, "Morning all");
    const taskId = await begin(t, s, ["muse", "duet", "instinct"]);
    const roomBefore = await t.run(async (ctx) => await ctx.db.get("rooms", mainId));
    const mentionsBefore = await t.run(async (ctx) => (await ctx.db.query("messageMentions").collect()).length);
    const ring: Record<string, string> = { muse: "duet", duet: "instinct", instinct: "muse" };
    // Messages that name members: still inert for the room.
    const landed = await playChain(t, taskId, (h) => ring[h]!, { mention: (i) => i % 2 === 1 });
    expect(landed).toBe(8);
    const task = await taskDoc(t, taskId);
    expect(task).toMatchObject({ status: "waiting_owner", waitReason: "checkpoint", agentTurnsSinceOwner: 8 });
    expect(task.budget.turnsUsed).toBe(8);
    expect(task.held).not.toBeNull();
    expect(await tickets(t, taskId)).toHaveLength(0);
    expect(await allTickets(t, taskId)).toHaveLength(8); // the start ticket and 7 paid hand-offs
    expect(await queuedJobs(t, taskId)).toHaveLength(0);
    // No hop counter inside a task, and the room's counters never move.
    const roomAfter = await t.run(async (ctx) => await ctx.db.get("rooms", mainId));
    expect(roomAfter!.nextSeq).toBe(roomBefore!.nextSeq);
    expect(await t.run(async (ctx) => (await ctx.db.query("messageMentions").collect()).length)).toBe(mentionsBefore);
    const muse = await token(t, s, "muse");
    const post = await agentPost(t, muse, "Room reply after the task turns");
    expect(post.status).toBe(201);
    expect(post.body.message.hop ?? 1).toBe(1);

    const before = stable(task);
    await act(t, s, api.tasks.continue, { taskId });
    const after = stable(await taskDoc(t, taskId));
    expect(after.agentTurnsSinceOwner).toBe(0);
    expect(after.pairCounts).toEqual({});
    expect(after.status).toBe("running");
    for (const k of ["steps", "budget", "members", "lead", "goal", "title", "deadlineAt", "agentTurns", "lastTurnAt", "lastTurnBy", "messageKeys", "checkpointEvery", "attachedArtifactIds", "leadExtraTurns"] as const) {
      expect(after[k], k).toEqual(before[k]);
    }
    // Ruling 3: the owner's Continue resumes the held hand-off as one ticket.
    expect(await tickets(t, taskId)).toEqual([expect.objectContaining({ participant: task.held!.participant, reason: "owner" })]);
  });

  it("4. pair cap: two members trading stop after 7 turns (6 paid); the 4th A to B writes no ticket; mixing hand-offs and mentions does not get round it", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"]);
    const landed = await playChain(t, taskId, (h) => (h === "muse" ? "duet" : "muse"), { mention: (i) => i % 2 === 0 });
    expect(landed).toBe(7);
    const task = await taskDoc(t, taskId);
    expect(task).toMatchObject({ status: "waiting_owner", waitReason: "pair" });
    expect(task.pairCounts).toEqual({ "muse>duet": 3, "duet>muse": 3 });
    const all = await allTickets(t, taskId);
    expect(all.filter((x) => x.participant === "duet")).toHaveLength(3); // muse to duet paid 3 times; the 4th wrote none
    expect(all.filter((x) => x.reason === "mention").length).toBeGreaterThan(0);
    expect(all.filter((x) => x.reason === "handoff").length).toBeGreaterThan(0);
    const log = await logRows(t, taskId);
    expect(log.filter((r) => r.actor !== "owner" && r.actor !== "parley" && r.kind !== "refused")).toHaveLength(7);
    expect(await tickets(t, taskId)).toHaveLength(0);
    expect(await queuedJobs(t, taskId)).toHaveLength(0);
  });

  it("5. pace floor: a second turn inside 10 s is 429 with Retry-After", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"], { steps: [{ text: "A", owner: "muse" }, { text: "B", owner: "duet" }] });
    expect((await turn(t, taskId, "muse", { message: "first" })).ok).toBe(true);
    wait(4 * SEC);
    const r = await turn(t, taskId, "duet", { message: "too soon" });
    // The clock moves a few milliseconds between calls, so the 6 s left can round up to 7.
    expect(r).toMatchObject({ ok: false, status: 429, code: "PACE" });
    expect((r as Body).retry_after_seconds).toBeGreaterThanOrEqual(6);
    expect((r as Body).retry_after_seconds).toBeLessThanOrEqual(7);
    wait(7 * SEC);
    expect((await turn(t, taskId, "duet", { message: "now" })).ok).toBe(true);
  });

  it("6. a turn without an open ticket, with another member's ticket, with a used ticket, or after Stop is refused and writes only a refused row", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet", "instinct"]);
    const museTicket = (await tickets(t, taskId))[0]!;
    const expectOnlyRefusedRow = async (run: () => Promise<unknown>, code: string) => {
      const d0 = await taskDoc(t, taskId);
      const log0 = await logRows(t, taskId);
      const tk0 = await allTickets(t, taskId);
      const msgs0 = await t.run(async (ctx) => (await ctx.db.query("messages").collect()).length);
      expect(await run()).toMatchObject({ ok: false, code });
      const log1 = await logRows(t, taskId);
      expect(log1.length).toBe(log0.length + 1);
      // A refusal of a caller without a ticket is unnumbered (n 0), so it sorts first: take the newest by creation.
      const newest = [...log1].sort((a, b) => a._creationTime - b._creationTime).at(-1);
      expect(newest).toMatchObject({ kind: "refused", code });
      expect(stable(await taskDoc(t, taskId))).toEqual(stable(d0));
      expect(await allTickets(t, taskId)).toEqual(tk0);
      expect(await t.run(async (ctx) => (await ctx.db.query("messages").collect()).length)).toBe(msgs0);
    };
    await expectOnlyRefusedRow(() => turn(t, taskId, "duet", { message: "no ticket" }), "TICKET");
    await expectOnlyRefusedRow(() => turn(t, taskId, "duet", { message: "muse's ticket" }, { ticketId: museTicket._id }), "TICKET");
    expect((await turn(t, taskId, "muse", { message: "real", handoff: { to: "duet" } })).ok).toBe(true);
    wait();
    await expectOnlyRefusedRow(() => turn(t, taskId, "muse", { message: "used ticket" }, { ticketId: museTicket._id }), "TICKET");
    await act(t, s, api.tasks.stop, { taskId });
    await expectOnlyRefusedRow(() => turn(t, taskId, "duet", { message: "after stop" }), "TICKET");
  });

  it("6 (C2). a caller without its own ticket: 5 refusals in 10 s are logged, then nothing at all is written", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"]);
    for (let i = 0; i < 5; i += 1) expect((await turn(t, taskId, "duet", { message: `flood ${i}` })).ok).toBe(false);
    const d0 = await taskDoc(t, taskId);
    const log0 = await logRows(t, taskId);
    const win0 = await t.run(async (ctx) => await ctx.db.query("taskCallerRefusals").collect());
    for (let i = 5; i < 40; i += 1) {
      expect(await turn(t, taskId, "duet", { message: `flood ${i}` })).toMatchObject({ ok: false, status: 409, code: "TICKET" });
    }
    expect(await taskDoc(t, taskId)).toEqual(d0);
    expect(await logRows(t, taskId)).toEqual(log0);
    expect(await t.run(async (ctx) => await ctx.db.query("taskCallerRefusals").collect())).toEqual(win0);
    expect(log0.filter((r) => r.kind === "refused")).toHaveLength(5);
    wait(11 * SEC);
    await turn(t, taskId, "duet", { message: "a new period" });
    expect((await logRows(t, taskId)).filter((r) => r.kind === "refused")).toHaveLength(6);
  });

  it("S3 (a). a caller that is not a member is refused 403 NOT_MEMBER before anything is read or written", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"]);
    const d0 = await taskDoc(t, taskId);
    const log0 = await logRows(t, taskId);
    for (let i = 0; i < 12; i += 1) expect(await turn(t, taskId, "dots", { message: `intruder ${i}` })).toMatchObject({ ok: false, status: 403, code: "NOT_MEMBER" });
    expect(await taskDoc(t, taskId)).toEqual(d0);
    expect(await logRows(t, taskId)).toEqual(log0);
    expect(await t.run(async (ctx) => await ctx.db.query("taskCallerRefusals").collect())).toHaveLength(0);
  });

  it("S3 (b, c). a member without a ticket logs at most 30 refusals a day, unnumbered, and never rewrites the task row", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"]);
    const d0 = await taskDoc(t, taskId);
    for (let i = 0; i < 40; i += 1) {
      expect(await turn(t, taskId, "duet", { message: `flood ${i}` })).toMatchObject({ ok: false, status: 409, code: "TICKET" });
      wait(11 * SEC);
    }
    const refused = (await logRows(t, taskId)).filter((r) => r.kind === "refused");
    expect(refused).toHaveLength(30);
    expect(refused.every((r) => r.n === 0)).toBe(true);
    // The task row is never touched by a ticketless refusal: no logN, no version, no updatedAt.
    expect(await taskDoc(t, taskId)).toEqual(d0);
    // The next New York day starts a new count.
    vi.advanceTimersByTime(DAY);
    await turn(t, taskId, "duet", { message: "a new day" });
    expect((await logRows(t, taskId)).filter((r) => r.kind === "refused")).toHaveLength(31);
  });

  it("S3 (b). a ticket holder's retry-later refusals stop being logged after 30 a day", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"]);
    await t.run(async (ctx) => {
      await ctx.db.insert("taskDaily", { dayKey: getNewYorkDayBoundsMs(Date.now()).dayKey, participant: "*", turns: 500 });
    });
    for (let i = 0; i < 40; i += 1) {
      expect(await turn(t, taskId, "muse", { message: `capped ${i}` })).toMatchObject({ ok: false, code: "DAILY_CAP" });
      wait(11 * SEC);
    }
    expect((await logRows(t, taskId)).filter((r) => r.kind === "refused")).toHaveLength(30);
    expect((await tickets(t, taskId)).map((x) => x.participant)).toContain("muse");
  });

  it("S3 (d). tasks.get leaves refused rows out of its log page, pages back by beforeN and counts refusals apart", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"]);
    for (let i = 0; i < 25; i += 1) {
      await turn(t, taskId, "duet", { message: `flood ${i}` });
      wait(11 * SEC);
    }
    for (let i = 0; i < 40; i += 1) await act(t, s, api.tasks.post, { taskId, text: `post ${i}` });
    // Ten numbered refusals of a ticket holder sit among the newest rows.
    await t.run(async (ctx) => {
      await ctx.db.insert("taskDaily", { dayKey: getNewYorkDayBoundsMs(Date.now()).dayKey, participant: "*", turns: 500 });
    });
    for (let i = 0; i < 10; i += 1) {
      expect(await turn(t, taskId, "muse", { message: `capped ${i}` })).toMatchObject({ code: "DAILY_CAP" });
      wait(11 * SEC);
    }
    for (let i = 40; i < 70; i += 1) await act(t, s, api.tasks.post, { taskId, text: `post ${i}` });
    const first = (await t.query(api.tasks.get, { sessionToken: s, taskId }))!;
    expect(first.log).toHaveLength(60);
    expect(first.log.every((r) => r.kind !== "refused")).toBe(true);
    expect(first.logHasMore).toBe(true);
    expect(first.refusedCount).toBe(35);
    const older = (await t.query(api.tasks.get, { sessionToken: s, taskId, beforeN: first.log[0]!.n }))!;
    expect(older.log.length).toBeGreaterThan(0);
    expect(older.log.every((r) => r.n < first.log[0]!.n && r.kind !== "refused")).toBe(true);
    expect(older.logHasMore).toBe(false);
  });

  it("N8. a counted refusal retried with the same key is answered from the ticket and counted once", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"]);
    const key = cid("retry");
    const bad = { message: "to nobody", handoff: { to: "nobody" } };
    const first = await turn(t, taskId, "muse", bad, { key });
    expect(first).toMatchObject({ ok: false });
    const ticket = (await tickets(t, taskId))[0]!;
    expect(ticket.refusals).toBe(1);
    const again = await turn(t, taskId, "muse", bad, { key });
    expect(again).toEqual(first);
    expect((await tickets(t, taskId))[0]!.refusals).toBe(1);
    expect((await logRows(t, taskId)).filter((r) => r.kind === "refused")).toHaveLength(1);
    // The same key with another body is a conflict, and counts nothing.
    expect(await turn(t, taskId, "muse", { message: "other" }, { key })).toMatchObject({ ok: false, code: "IDEMPOTENCY_CONFLICT" });
    expect((await tickets(t, taskId))[0]!.refusals).toBe(1);
    // Fresh keys still count: the third cancels the ticket, and a retry of the third is answered, not logged again.
    await turn(t, taskId, "muse", bad, { key: cid("k2") });
    const lastKey = cid("k3");
    const third = await turn(t, taskId, "muse", bad, { key: lastKey });
    expect(await tickets(t, taskId)).toHaveLength(0);
    const rows = (await logRows(t, taskId)).length;
    expect(await turn(t, taskId, "muse", bad, { key: lastKey, ticketId: ticket._id })).toEqual(third);
    expect((await logRows(t, taskId)).length).toBe(rows);
  });

  describe("7. task messages never reach a room path", () => {
    async function withThread(t: T) {
      const { s, mainId } = await setup(t);
      const taskId = await begin(t, s, ["muse", "duet"]);
      expect((await turn(t, taskId, "muse", { message: "SECRET-AGENT-TURN @duet @instinct look", handoff: { to: "duet" } })).ok).toBe(true);
      wait();
      await act(t, s, api.tasks.post, { taskId, text: "SECRET-OWNER-POST in the task" });
      return { s, mainId, taskId };
    }

    it("read_messages (REST and MCP), list_mentions and check_in never return a thread row", async () => {
      const t = newT();
      const { s } = await withThread(t);
      for (const who of ["muse", "duet", "instinct"] as const) {
        const tok = await token(t, s, who);
        for (const path of ["/v1/messages?room=main", "/v1/mentions?room=main", "/v1/check-in"]) {
          const r = await restGet(t, tok, path);
          expect(r.status, path).toBe(200);
          expect(r.text, path).not.toContain("SECRET-");
        }
        expect(await mcp(t, tok, "read_messages", { room: "main" })).not.toContain("SECRET-");
        expect(await mcp(t, tok, "list_mentions", { room: "main" })).not.toContain("SECRET-");
      }
    });

    it("the room card is the owner's row in the owner's voice: no agent read path (REST, MCP, Host) returns it (S6)", async () => {
      const t = newT();
      const { s, mainId } = await withThread(t);
      await act(t, s, api.tasks.stop, { taskId: (await t.run(async (ctx) => await ctx.db.query("tasks").collect()))[0]!._id });
      const card = await t.run(async (ctx) => (await ctx.db.query("messages").collect()).find((m) => m.taskCardId !== undefined));
      expect(card!.text).toContain("You stopped this task.");
      for (const who of ["muse", "duet", "instinct"] as const) {
        const tok = await token(t, s, who);
        for (const path of ["/v1/messages?room=main", "/v1/mentions?room=main", "/v1/check-in", "/v1/rooms", "/v1/whoami"]) {
          expect((await restGet(t, tok, path)).text, path).not.toContain("Task: Lisbon plan");
        }
        for (const [name, args] of [["read_messages", { room: "main" }], ["list_mentions", { room: "main" }], ["check_in", {}], ["list_rooms", {}], ["whoami", {}]] as const) {
          expect(await mcp(t, tok, name, args), name).not.toContain("Task: Lisbon plan");
        }
      }
      expect(JSON.stringify(await t.query(internal.host.toolReadRoom, { roomId: mainId }))).not.toContain("Task: Lisbon plan");
      // Host's by-id source list (the owner's picked messages) skips it too.
      const sources = await t.query(internal.host.getHostRunContext, { roomId: mainId, messageId: card!._id, feature: "reply", sourceMessageIds: [card!._id] });
      expect(JSON.stringify(sources.selectedMessages)).not.toContain("Task: Lisbon plan");
      // The owner still sees it.
      const feed = await t.query(api.messages.feed, { sessionToken: s });
      expect(feed.messages.some((m) => m.text.includes("You stopped this task."))).toBe(true);
    });

    it("Host's room read never returns a thread row", async () => {
      const t = newT();
      const { mainId } = await withThread(t);
      expect(JSON.stringify(await t.query(internal.host.toolReadRoom, { roomId: mainId }))).not.toContain("SECRET-");
    });

    it("the owner feed, room previews, unread counts and presence never see a thread row", async () => {
      const t = newT();
      const { s, mainId } = await withThread(t);
      const feed = await t.query(api.messages.feed, { sessionToken: s });
      expect(JSON.stringify(feed)).not.toContain("SECRET-");
      expect(feed.messages.filter((m) => m.topic === "task")).toHaveLength(1); // the card, once
      const rooms = await t.query(api.rooms.list, { sessionToken: s });
      expect(JSON.stringify(rooms)).not.toContain("SECRET-");
      const main = rooms.find((r) => r.id === mainId);
      expect(main).toBeDefined();
      // Muse's and Duet's task turns are not unread room messages for the owner; the preview is the card.
      expect(main!.unreadCount).toBe(0);
      expect(JSON.stringify(main!.lastMessage)).toContain("Task: Lisbon plan");
      const presence = await t.query(api.presence.forRoom, { sessionToken: s });
      expect(JSON.stringify(presence)).not.toContain("SECRET-");
    });

    it("task turns never count toward the room's consecutive run, and the owner's task post never breaks one", async () => {
      const t = newT();
      const { s } = await setup(t);
      await ownerSay(t, s, "sound off everyone");
      const toks = { muse: await token(t, s, "muse"), duet: await token(t, s, "duet"), instinct: await token(t, s, "instinct"), dots: await token(t, s, "dots") };
      for (const a of ["muse", "duet", "instinct"] as const) {
        expect((await agentPost(t, toks[a], `room ${a}`)).status).toBe(201);
        wait();
      }
      const taskId = await begin(t, s, ["muse", "duet"]);
      for (let i = 0; i < 4; i += 1) {
        const holder = (await tickets(t, taskId))[0]!.participant;
        expect((await turn(t, taskId, holder, { message: `task ${i}`, handoff: { to: holder === "muse" ? "duet" : "muse" } })).ok).toBe(true);
        wait();
      }
      // 3 room posts + 4 task turns: the room's run is 3, so a 4th agent post lands.
      expect((await agentPost(t, toks.dots, "fourth in the room")).status).toBe(201);
      wait();
      // The owner's post inside the task does not break the room's run of 4.
      await act(t, s, api.tasks.post, { taskId, text: "keep going in the task" });
      const fifth = await agentPost(t, toks.muse, "fifth in the room");
      expect(fifth.status).toBe(409);
      expect(fifth.body.code).toBe("CONSECUTIVE_LIMIT");
    });

    it("the owner's post in a task never counts as 'the owner posted since' for any agent", async () => {
      const t = newT();
      const { s } = await setup(t);
      await ownerSay(t, s, "one room-wide line");
      const duet = await token(t, s, "duet");
      expect((await agentPost(t, duet, "duet answers once")).status).toBe(201);
      wait();
      const taskId = await begin(t, s, ["muse", "duet"]);
      // Enough posts that their task-local seq passes Duet's last room seq: only the range keeps them out.
      for (let i = 0; i < 4; i += 1) await act(t, s, api.tasks.post, { taskId, text: `Duet, over to you in the task (${i})`, to: "duet" });
      wait();
      const again = await agentPost(t, duet, "duet tries the room again");
      expect(again.status).toBe(409);
      expect(again.body.code).toBe("MENTION_REQUIRED");
    });

    it("an @mention in a task turn opens no room mention gate and sets no hop", async () => {
      const t = newT();
      const { s } = await withThread(t);
      const instinct = await token(t, s, "instinct");
      const post = await agentPost(t, instinct, "mentioned in the task, trying the room");
      expect(post.status).toBe(409);
      expect(post.body.code).toBe("MENTION_REQUIRED");
    });

    it("a thread row cannot be replied to, hidden or used as a source from the room; a shared seq never breaks a room read", async () => {
      const t = newT();
      const { s, mainId } = await withThread(t);
      const thread = await t.run(async (ctx) => await ctx.db.query("messages").withIndex("by_taskId_and_seq").collect());
      const row = thread.find((m) => m.text.startsWith("SECRET-AGENT"))!;
      expect(row.seq).toBe(1); // task-local seq: the room has a seq 1 too
      await expect(ownerSay(t, s, "reply to it", { replyTo: row._id })).rejects.toThrow(/INVALID_REPLY_TO|not found/i);
      const duet = await token(t, s, "duet");
      const reply = await agentPost(t, duet, "agent reply", { reply_to: row._id });
      expect(reply.status, JSON.stringify(reply.body)).toBeGreaterThanOrEqual(400);
      await expect(t.mutation(api.messages.hide, { sessionToken: s, messageId: row._id })).rejects.toThrow(/NOT_FOUND|not found/i);
      await expect(t.mutation(api.maker.make, { sessionToken: s, kind: "memo", messageIds: [row._id] })).rejects.toThrow(/not found in room/);
      // A room reply by seq number still reads the room's own seq 1, never the thread row.
      const bySeq = await ownerSay(t, s, "reply by number", { replyTo: "1" });
      const stored = await t.run(async (ctx) => await ctx.db.get("messages", bySeq.messageId));
      const target = await t.run(async (ctx) => await ctx.db.get("messages", stored!.replyTo!));
      expect(target!.taskId).toBeUndefined();
      expect(target!.roomId).toBe(mainId);
    });

    it("the keeper cannot file against a thread row, so no thread row becomes Today's rundown (S1)", async () => {
      const t = newT();
      const { s } = await withThread(t);
      const keeper = await token(t, s, "instinct");
      const agentRow = (await t.run(async (ctx) => await ctx.db.query("messages").withIndex("by_taskId_and_seq").collect())).find((m) => m.text.startsWith("SECRET-AGENT"))!;
      const keeperRowId = await t.run(async (ctx) => {
        const { _id, _creationTime, ...rest } = agentRow;
        return await ctx.db.insert("messages", { ...rest, author: "instinct", seq: 99, text: "SECRET-KEEPER-THREAD" });
      });
      const filed = await t.fetch("/v1/today/items", {
        method: "POST",
        headers: bearer(keeper),
        body: JSON.stringify({ items: [{ text: "Call the landlord", key: "k1" }], rundown_message_id: keeperRowId }),
      });
      expect(filed.status).toBe(404);
      expect((await t.run(async (ctx) => await ctx.db.get("messages", keeperRowId)))!.topic).toBeUndefined();
      expect(await t.run(async (ctx) => (await ctx.db.query("dueItems").collect()).length)).toBe(0);
    });

    it("a thread row that carries topic rundown is still no source for the owner's pull or for Host (S1)", async () => {
      const t = newT();
      const { s, mainId } = await withThread(t);
      const agentRow = (await t.run(async (ctx) => await ctx.db.query("messages").withIndex("by_taskId_and_seq").collect())).find((m) => m.text.startsWith("SECRET-AGENT"))!;
      await t.run(async (ctx) => await ctx.db.patch("messages", agentRow._id, { topic: "rundown" }));
      await expect(t.mutation(api.dueItems.pullFromRundown, { sessionToken: s, messageId: agentRow._id })).rejects.toThrow(/rundown/);
      const hostCtx = await t.query(internal.host.getHostRunContext, { roomId: mainId, messageId: agentRow._id, feature: "pull_due", sourceMessageIds: [agentRow._id] });
      expect(hostCtx.allowed).toBe(false);
    });

    it("an agent's reaction to a thread row reads it as missing (S8)", async () => {
      const t = newT();
      const { s } = await withThread(t);
      const agentRow = (await t.run(async (ctx) => await ctx.db.query("messages").withIndex("by_taskId_and_seq").collect())).find((m) => m.text.startsWith("SECRET-AGENT"))!;
      const reacted = await t.fetch("/v1/reactions", { method: "POST", headers: bearer(await token(t, s, "duet")), body: JSON.stringify({ message_id: agentRow._id, glyph: "yes" }) });
      expect(reacted.status).toBe(404);
      expect(await t.run(async (ctx) => (await ctx.db.query("reactions").collect()).length)).toBe(0);
    });

    it("the owner's reaction and a live object's origin read a thread row as missing (S1)", async () => {
      const t = newT();
      const { s, mainId } = await withThread(t);
      const agentRow = (await t.run(async (ctx) => await ctx.db.query("messages").withIndex("by_taskId_and_seq").collect())).find((m) => m.text.startsWith("SECRET-AGENT"))!;
      await expect(t.mutation(api.messages.toggleReaction, { sessionToken: s, roomId: mainId, messageId: agentRow._id, glyph: "yes" })).rejects.toThrow(/not found/i);
      await t.mutation(api.live.setKindsEnabled, { sessionToken: s, enabled: true });
      await expect(t.mutation(api.live.create, { sessionToken: s, kind: "map", title: "X", originMessageId: agentRow._id })).rejects.toThrow(/Origin message/);
      expect(await t.run(async (ctx) => (await ctx.db.query("reactions").collect()).length)).toBe(0);
    });

    it("the card is neutral: Start neither unlocks an after_owner agent nor resets the consecutive run", async () => {
      const t = newT();
      const { s } = await setup(t);
      await ownerSay(t, s, "go");
      const toks = { muse: await token(t, s, "muse"), duet: await token(t, s, "duet"), instinct: await token(t, s, "instinct"), dots: await token(t, s, "dots") };
      for (const a of ["muse", "duet", "instinct", "dots"] as const) {
        expect((await agentPost(t, toks[a], `run ${a}`)).status).toBe(201);
        wait();
      }
      await begin(t, s, ["muse", "duet"]);
      const fifth = await agentPost(t, toks.muse, "after the card");
      expect(fifth.body.code).toBe("CONSECUTIVE_LIMIT");
      // And on a fresh room: the card alone addresses nobody.
      const t2 = newT();
      const r2 = await setup(t2);
      const duet = await token(t2, r2.s, "duet");
      await ownerSay(t2, r2.s, "hello");
      expect((await agentPost(t2, duet, "answer")).status).toBe(201);
      wait();
      await begin(t2, r2.s, ["muse", "duet"]);
      expect((await agentPost(t2, duet, "unlocked by the card?")).body.code).toBe("MENTION_REQUIRED");
    });
  });

  it("8. a hand-off to a non-member, a paused agent, a muted agent or itself is refused; a mention of a non-member creates no ticket", async () => {
    const t = newT();
    const { s } = await setup(t);
    const one = async (to: string, before?: () => Promise<unknown>, after?: () => Promise<unknown>) => {
      const taskId = await begin(t, s, ["muse", "duet", "instinct"]);
      await before?.();
      const r = await turn(t, taskId, "muse", { message: `hand to ${to}`, handoff: { to } });
      await after?.();
      await act(t, s, api.tasks.stop, { taskId });
      return r;
    };
    expect(await one("dots")).toMatchObject({ ok: false, code: "BAD_HANDOFF" });
    expect(await one("muse")).toMatchObject({ ok: false, code: "BAD_HANDOFF" });
    expect(
      await one(
        "instinct",
        () => t.mutation(api.admin.setAgentPaused, { sessionToken: s, participant: "instinct", paused: true }),
        () => t.mutation(api.admin.setAgentPaused, { sessionToken: s, participant: "instinct", paused: false }),
      ),
    ).toMatchObject({ ok: false, code: "BAD_HANDOFF" });
    expect(
      await one(
        "instinct",
        () => t.mutation(api.roomMembers.set, { sessionToken: s, participant: "instinct", replyMode: "muted" }),
        () => t.mutation(api.roomMembers.set, { sessionToken: s, participant: "instinct", replyMode: "after_owner" }),
      ),
    ).toMatchObject({ ok: false, code: "BAD_HANDOFF" });
    const taskId = await begin(t, s, ["muse", "duet"]);
    expect((await turn(t, taskId, "muse", { message: "@dots and @instinct, have a look" })).ok).toBe(true);
    expect((await allTickets(t, taskId)).map((x) => x.participant)).toEqual(["muse"]);
  });

  it("9. daily caps (120 total, 40 per agent, 3 running tasks) refuse with a readable reason and reset on the New York day", async () => {
    const t = newT();
    const { s } = await setup(t);
    const dayKey = getNewYorkDayBoundsMs(Date.now()).dayKey;
    const taskId = await begin(t, s, ["muse", "duet"], { steps: [{ text: "A", owner: "muse" }, { text: "B", owner: "duet" }] });
    await t.run(async (ctx) => {
      await ctx.db.insert("taskDaily", { dayKey, participant: "*", turns: 120 });
    });
    expect(await turn(t, taskId, "muse", { message: "total cap" })).toMatchObject({
      ok: false,
      status: 409,
      code: "DAILY_CAP",
      reason: "Today's task turns are used up.",
    });
    await t.run(async (ctx) => {
      const row = await ctx.db.query("taskDaily").withIndex("by_dayKey_and_participant", (q) => q.eq("dayKey", dayKey).eq("participant", "*")).unique();
      await ctx.db.patch("taskDaily", row!._id, { turns: 0 });
      await ctx.db.insert("taskDaily", { dayKey, participant: "muse", turns: 40 });
    });
    expect(await turn(t, taskId, "muse", { message: "agent cap" })).toMatchObject({ ok: false, code: "DAILY_CAP" });
    expect((await turn(t, taskId, "duet", { message: "duet still may" })).ok).toBe(true);
    // The next New York day (05:00 UTC is midnight in New York in December).
    vi.setSystemTime(new Date("2026-12-10T05:00:30.000Z"));
    expect((await turn(t, taskId, "muse", { message: "a new day" })).ok).toBe(true);
    const counters = await t.run(async (ctx) => await ctx.db.query("taskDaily").collect());
    expect(counters.filter((r) => r.dayKey !== dayKey).map((r) => [r.participant, r.turns]).sort()).toEqual([["*", 1], ["muse", 1]]);
    // Three tasks at once.
    await begin(t, s, ["muse", "duet"]);
    await begin(t, s, ["muse", "duet"]);
    const fourth = await newTask(t, s, ["muse", "duet"]);
    await expect(startTask(t, s, fourth)).rejects.toThrow(/Three tasks are already going/);
  });

  it("10. Extend adds a fixed step and never passes the hard ceiling; only an owner session can call it", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"]);
    const seen: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      try {
        await act(t, s, api.tasks.extend, { taskId, kind: "turns" });
        seen.push((await taskDoc(t, taskId)).budget.turnsMax);
      } catch (e) {
        expect(String(e)).toMatch(/CEILING|as far as it can go/);
        break;
      }
    }
    expect(seen).toEqual([36, 48, 60]);
    const writes: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      try {
        await act(t, s, api.tasks.extend, { taskId, kind: "writes" });
        writes.push((await taskDoc(t, taskId)).budget.writesMax);
      } catch {
        break;
      }
    }
    expect(writes).toEqual([18, 24, 30]);
    const started = (await taskDoc(t, taskId)).startedAt!;
    for (let i = 0; i < 10; i += 1) {
      try {
        await act(t, s, api.tasks.extend, { taskId, kind: "deadline" });
      } catch {
        break;
      }
    }
    expect((await taskDoc(t, taskId)).deadlineAt).toBe(started + 7 * DAY);
    await expect(t.mutation(api.tasks.extend, { sessionToken: "not-a-real-session-token-000", clientId: cid(), taskId, kind: "turns" })).rejects.toThrow(
      /UNAUTHORIZED|invalid or revoked/i,
    );
  });

  it("11. Stop cancels every open ticket and queued job in one mutation; pause room and pause agent refuse turns", async () => {
    const t = newT();
    const { s, mainId } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet", "instinct"], {
      steps: [{ text: "A", owner: "muse" }, { text: "B", owner: "duet" }, { text: "C", owner: "instinct" }],
    });
    expect(await tickets(t, taskId)).toHaveLength(3);
    await t.run(async (ctx) => {
      const tk = (await ctx.db.query("taskTickets").withIndex("by_taskId_and_status", (q) => q.eq("taskId", taskId).eq("status", "open")).collect())[0]!;
      for (const status of ["queued", "queued", "claimed"] as const) {
        await ctx.db.insert("runnerJobs", { kind: "task_turn", taskId, ticketId: tk._id, roomId: mainId, participant: "muse", engine: "local", status, attempts: 0, createdAt: Date.now() });
      }
    });
    await t.mutation(api.admin.setRoomPaused, { sessionToken: s, paused: true });
    expect(await turn(t, taskId, "muse", { message: "paused room" })).toMatchObject({ ok: false, code: "ROOM_PAUSED" });
    await t.mutation(api.admin.setRoomPaused, { sessionToken: s, paused: false });
    await t.mutation(api.admin.setAgentPaused, { sessionToken: s, participant: "duet", paused: true });
    expect(await turn(t, taskId, "duet", { message: "paused agent" })).toMatchObject({ ok: false, code: "AGENT_PAUSED" });
    await t.mutation(api.admin.setAgentPaused, { sessionToken: s, participant: "duet", paused: false });
    await act(t, s, api.tasks.stop, { taskId });
    expect(await tickets(t, taskId)).toHaveLength(0);
    expect(await tickets(t, taskId, "cancelled")).toHaveLength(3);
    expect(await queuedJobs(t, taskId)).toHaveLength(0);
    expect(
      (await t.run(async (ctx) => await ctx.db.query("runnerJobs").withIndex("by_taskId_and_status", (q) => q.eq("taskId", taskId).eq("status", "cancelled")).collect())).length,
    ).toBe(3);
    const d = await taskDoc(t, taskId);
    expect(d).toMatchObject({ status: "stopped", endReason: "stopped" });
    expect(await turn(t, taskId, "instinct", { message: "after stop" })).toMatchObject({ ok: false });
  });

  it("S2 (members). a member removed from the room cannot start, take a turn or be handed work", async () => {
    const t = newT();
    const { s } = await setup(t);
    const made = await t.mutation(api.rooms.create, { sessionToken: s, name: "Health", members: ["muse", "duet", "instinct"] });
    const roomId = made.id;
    const draft = await newTask(t, s, ["muse", "duet"], { roomId, steps: [{ text: "A", owner: "muse" }, { text: "B", owner: "duet" }] });
    // Removed before Start: Start is refused.
    await t.mutation(api.rooms.update, { sessionToken: s, roomId, members: ["muse", "instinct"] });
    await expect(startTask(t, s, draft)).rejects.toThrow(/agent in this room/);
    await t.mutation(api.rooms.update, { sessionToken: s, roomId, members: ["muse", "duet", "instinct"] });
    await startTask(t, s, draft);
    // Removed after Start: the owner's turn is refused and nobody can hand to the owner.
    await t.mutation(api.rooms.update, { sessionToken: s, roomId, members: ["muse", "instinct"] });
    expect(await turn(t, draft, "duet", { message: "still here?" })).toMatchObject({ ok: false, code: "AGENT_PAUSED" });
    expect(await turn(t, draft, "muse", { message: "over to Duet", handoff: { to: "duet" } })).toMatchObject({ ok: false });
    await expect(act(t, s, api.tasks.reassign, { taskId: draft, participant: "duet" })).rejects.toThrow(/cannot take it now/);
  });

  it("S2 (archive). a task in an archived room takes no turn", async () => {
    const t = newT();
    const { s } = await setup(t);
    const made = await t.mutation(api.rooms.create, { sessionToken: s, name: "Health", members: ["muse", "duet", "instinct"] });
    const roomId = made.id;
    const taskId = await begin(t, s, ["muse", "duet"], { roomId });
    await t.mutation(api.rooms.archive, { sessionToken: s, roomId });
    expect(await turn(t, taskId, "muse", { message: "in an archived room" })).toMatchObject({ ok: false, code: "ROOM_PAUSED" });
    expect((await taskDoc(t, taskId)).budget.turnsUsed).toBe(0);
  });

  it("12. deadline: the task expires, the card says how many steps were done, no turn applies afterwards; a stale timer does nothing", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"], {
      deadlineMs: HOUR,
      steps: [{ text: "Flights", owner: "muse" }, { text: "Hotels", owner: "duet" }],
    });
    expect((await turn(t, taskId, "muse", { step_updates: [{ step_id: "s1", status: "done" }] })).ok).toBe(true);
    // A second task whose deadline the owner extends: the timer planned at Start must not end it.
    const later = await begin(t, s, ["muse", "duet"], { deadlineMs: HOUR });
    const before = await taskDoc(t, later);
    await act(t, s, api.tasks.extend, { taskId: later, kind: "deadline" });
    vi.advanceTimersByTime(HOUR + SEC);
    await t.finishInProgressScheduledFunctions();
    expect((await taskDoc(t, later)).status).toBe("running");
    expect((await taskDoc(t, later)).deadlineAt).toBe(before.deadlineAt + DAY);
    const d = await taskDoc(t, taskId);
    expect(d).toMatchObject({ status: "expired", endReason: "expired" });
    const cardRow = await t.run(async (ctx) => await ctx.db.get("messages", d.cardMessageId!));
    expect(cardRow!.text).toContain("Ended at the deadline, 1 of 2 steps done.");
    expect((await logRows(t, taskId)).some((r) => r.kind === "expire" && r.detail?.done === 1 && r.detail?.total === 2)).toBe(true);
    expect(await tickets(t, taskId)).toHaveLength(0);
    const late = await turn(t, taskId, "duet", { message: "too late" }, { ticketId: (await tickets(t, taskId, "cancelled"))[0]!._id });
    expect(late.ok).toBe(false);
    expect((await taskDoc(t, taskId)).budget.turnsUsed).toBe(1);
    vi.advanceTimersByTime(DAY);
    await t.finishInProgressScheduledFunctions();
    expect((await taskDoc(t, later)).status).toBe("expired");
  });

  // -------------------------------------------------------------------------------------------
  // The rest of TB2
  // -------------------------------------------------------------------------------------------

  it("the card row is written at Start and only on a state change; turns move neither it nor the room doc", async () => {
    const t = newT();
    const { s, mainId } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet", "instinct"]);
    const d0 = await taskDoc(t, taskId);
    const card0 = await t.run(async (ctx) => await ctx.db.get("messages", d0.cardMessageId!));
    const room0 = await t.run(async (ctx) => await ctx.db.get("rooms", mainId));
    expect(card0).toMatchObject({ taskCardId: taskId, topic: "task", author: "owner", mentions: [] });
    const ring: Record<string, string> = { muse: "duet", duet: "instinct", instinct: "muse" };
    for (let i = 0; i < 5; i += 1) {
      const holder = (await tickets(t, taskId))[0]!.participant;
      expect((await turn(t, taskId, holder, { message: `quiet ${i}`, handoff: { to: ring[holder]! } })).ok).toBe(true);
      wait();
    }
    expect(await t.run(async (ctx) => await ctx.db.get("messages", d0.cardMessageId!))).toEqual(card0);
    expect(await t.run(async (ctx) => await ctx.db.get("rooms", mainId))).toEqual(room0);
    const live = await t.query(api.tasks.card, { sessionToken: s, messageId: d0.cardMessageId! });
    expect(live).toMatchObject({ taskId, status: "running", budget: expect.objectContaining({ turnsUsed: 5 }) });
    await act(t, s, api.tasks.stop, { taskId });
    const card1 = await t.run(async (ctx) => await ctx.db.get("messages", d0.cardMessageId!));
    expect(card1!.text).toBe("Task: Lisbon plan\nYou stopped this task.");
  });

  it("the owner's acts are idempotent by clientId; a turn retried with its key is answered from its ticket and spends nothing", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await newTask(t, s, ["muse", "duet"]);
    const clientId = cid("start-once");
    const first = await t.mutation(api.tasks.start, { sessionToken: s, clientId, taskId });
    const again = await t.mutation(api.tasks.start, { sessionToken: s, clientId, taskId });
    expect(first.deduped).toBe(false);
    expect(again).toEqual({ ...first, deduped: true });
    expect(await allTickets(t, taskId)).toHaveLength(1);
    await expect(t.mutation(api.tasks.stop, { sessionToken: s, clientId, taskId })).rejects.toThrow(/IDEMPOTENCY_CONFLICT|different act/);
    const key = cid("turn-key");
    const r1 = await turn(t, taskId, "muse", { message: "once", handoff: { to: "duet" } }, { key });
    const museTicket = (await tickets(t, taskId, "used"))[0]!;
    wait();
    const r2 = await turn(t, taskId, "muse", { message: "once", handoff: { to: "duet" } }, { key, ticketId: museTicket._id });
    expect(r2).toEqual({ ...r1, deduped: true });
    expect((await taskDoc(t, taskId)).budget.turnsUsed).toBe(1);
    expect(await turn(t, taskId, "muse", { message: "different" }, { key, ticketId: museTicket._id })).toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  });

  it("tasksEnabled is off by default and refuses create and start; its owner pair is separate from admin.getSettings", async () => {
    const t = newT();
    const { s } = await setup(t, { enable: false });
    expect(await t.query(api.tasks.enabled, { sessionToken: s })).toEqual({ enabled: false });
    await expect(newTask(t, s, ["muse", "duet"])).rejects.toThrow(/TASKS_OFF|switched off/);
    const settings = await t.query(api.admin.getSettings, { sessionToken: s });
    expect(JSON.stringify(settings)).not.toContain("tasksEnabled");
    await t.mutation(api.tasks.setEnabled, { sessionToken: s, enabled: true });
    const taskId = await newTask(t, s, ["muse", "duet"]);
    await t.mutation(api.tasks.setEnabled, { sessionToken: s, enabled: false });
    await expect(startTask(t, s, taskId)).rejects.toThrow(/TASKS_OFF|switched off/);
  });

  it("create accepts a council, refuses a member outside the room or not an agent, and refuses a paused member at Start", async () => {
    const t = newT();
    const { s } = await setup(t);
    const councilId = await newTask(t, s, ["muse", "duet"], { type: "council" });
    expect((await taskDoc(t, councilId)).type).toBe("council");
    await expect(newTask(t, s, ["muse", "host"])).rejects.toThrow(/agent in this room/);
    const room = await t.mutation(api.rooms.create, { sessionToken: s, name: "Health", members: ["muse"] } as never);
    const roomId = (room as Body).roomId ?? (room as Body).id ?? (room as Body)._id;
    await expect(newTask(t, s, ["muse", "duet"], { roomId })).rejects.toThrow(/agent in this room/);
    const taskId = await newTask(t, s, ["muse", "duet"]);
    await t.mutation(api.admin.setAgentPaused, { sessionToken: s, participant: "duet", paused: true });
    await expect(startTask(t, s, taskId)).rejects.toThrow(/paused or muted/);
  });

  it("stall timers: a poller waits 15 min then stalls (one Needs-you row); a Ping-only member is a row at once; Nudge re-stamps", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await begin(t, s, ["muse", "dots"], { steps: [{ text: "Flights", owner: "muse" }, { text: "Ask around", owner: "dots" }] });
    await t.finishInProgressScheduledFunctions();
    vi.advanceTimersByTime(SEC);
    await t.finishInProgressScheduledFunctions();
    vi.advanceTimersByTime(SEC);
    await t.finishInProgressScheduledFunctions();
    let rows = (await t.query(api.tasks.needing, { sessionToken: s })).filter((r) => r.taskId === taskId);
    expect(rows).toEqual([expect.objectContaining({ kind: "stalled", participant: "dots", sentence: "Lisbon plan waits on Dots for step 2." })]);
    vi.advanceTimersByTime(16 * MIN);
    await t.finishInProgressScheduledFunctions();
    expect((await tickets(t, taskId)).find((x) => x.participant === "muse")!.stallStage).toBe(1);
    await act(t, s, api.tasks.nudge, { taskId, participant: "muse" });
    expect((await tickets(t, taskId)).find((x) => x.participant === "muse")!.stallStage).toBe(0);
    vi.advanceTimersByTime(20 * MIN);
    await t.finishInProgressScheduledFunctions();
    // The old stage-2 timer (planned before the Nudge) did nothing: muse is at stage 1 again, not 2.
    expect((await tickets(t, taskId)).find((x) => x.participant === "muse")!.stallStage).toBe(1);
    rows = (await t.query(api.tasks.needing, { sessionToken: s })).filter((r) => r.taskId === taskId);
    expect(rows).toHaveLength(1);
    expect((await logRows(t, taskId)).filter((r) => r.kind === "stall").map((r) => r.actor)).toEqual(["dots"]);
  });

  it("get, list and needing are bounded reads with Parley's sentences; the result is hash-bound and Send back withdraws it", async () => {
    const t = newT();
    const { s, mainId } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"]);
    expect((await turn(t, taskId, "muse", { message: "Here is the plan", result: { content: "# Plan\nFly on the 3rd." } })).ok).toBe(true);
    const got = await t.query(api.tasks.get, { sessionToken: s, taskId });
    expect(got!.task).toMatchObject({ status: "review", lead: "muse" });
    expect(got!.thread.map((m) => m.text)).toEqual(["Here is the plan"]);
    expect(got!.log.map((r) => r.sentence)).toContain("Muse filed the result.");
    expect(await t.query(api.tasks.list, { sessionToken: s, roomId: mainId })).toHaveLength(1);
    expect((await t.query(api.tasks.needing, { sessionToken: s }))[0]).toMatchObject({ kind: "result", sentence: "Muse filed the result of Lisbon plan." });
    await expect(act(t, s, api.tasks.acceptResult, { taskId, contentHash: "0".repeat(64) })).rejects.toThrow(/changed since you read it/);
    await act(t, s, api.tasks.sendBack, { taskId, note: "Add the hotel." });
    expect((await taskDoc(t, taskId)).resultProposal).toBeUndefined();
    wait();
    expect((await turn(t, taskId, "muse", { result: { content: "# Plan v2" } })).ok).toBe(true);
    const hash = (await t.query(api.tasks.get, { sessionToken: s, taskId }))!.task.result!.contentHash;
    await act(t, s, api.tasks.acceptResult, { taskId, contentHash: hash });
    expect(await taskDoc(t, taskId)).toMatchObject({ status: "done", endReason: "accepted" });
  });

  it("a filed result outlives the orphan-blob sweep and its deadline; Send back past the deadline is refused and keeps it (S5)", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"], { deadlineMs: HOUR });
    expect((await turn(t, taskId, "muse", { result: { content: "RESULT-SENTINEL: fly on the 3rd." } })).ok).toBe(true);
    vi.advanceTimersByTime(25 * HOUR);
    await t.finishInProgressScheduledFunctions();
    await t.mutation(internal.storageReconcile.sweepOrphanBlobs, { apply: true });
    const got = (await t.query(api.tasks.get, { sessionToken: s, taskId }))!;
    expect(got.task.status).toBe("review"); // the deadline does not end a task in review
    expect(got.task.result!.content).toBe("RESULT-SENTINEL: fly on the 3rd.");
    // Past the deadline Send back is refused, and the result is not touched.
    await expect(act(t, s, api.tasks.sendBack, { taskId, note: "One more pass." })).rejects.toThrow(/deadline has passed\. Give it more time first/);
    expect(await t.run(async (ctx) => await ctx.db.query("taskResults").collect())).toHaveLength(1);
    expect(await taskDoc(t, taskId)).toMatchObject({ status: "review" });
    // Give it more time (allowed in review), then Send back works and the task is not expired.
    await act(t, s, api.tasks.extend, { taskId, kind: "deadline" });
    await act(t, s, api.tasks.extend, { taskId, kind: "deadline" });
    expect(await taskDoc(t, taskId)).toMatchObject({ status: "review" });
    await act(t, s, api.tasks.sendBack, { taskId, note: "One more pass." });
    await t.finishInProgressScheduledFunctions();
    expect(await t.run(async (ctx) => await ctx.db.query("taskResults").collect())).toHaveLength(0);
    expect(await taskDoc(t, taskId)).toMatchObject({ status: "running" });
    expect((await tickets(t, taskId)).map((x) => x.participant)).toEqual(["muse"]);
  });

  it("N9. a thread row can carry a member handle that is not a room handle (a runner), and the task page names it", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"]);
    await t.run(async (ctx) => {
      const task = (await ctx.db.get("tasks", taskId))!;
      await insertThreadRow(ctx, task, { author: "claude-runner", authorType: "agent", text: "from a runner", via: "runner" }, Date.now());
    });
    const got = (await t.query(api.tasks.get, { sessionToken: s, taskId }))!;
    expect(got.thread.map((m) => [m.author, m.text])).toEqual([["claude-runner", "from a runner"]]);
  });

  it("N4. the card's live line uses the owner's display names", async () => {
    const t = newT();
    const { s } = await setup(t);
    await t.run(async (ctx) => {
      const p = await ctx.db.query("participants").withIndex("by_handle", (q) => q.eq("handle", "muse")).unique();
      await ctx.db.patch("participants", p!._id, { displayName: "Emmy" });
    });
    const taskId = await begin(t, s, ["muse", "duet"]);
    await t.run(async (ctx) => {
      await ctx.db.patch("tasks", taskId, { status: "waiting_owner", waitReason: "pair", held: { participant: "duet", from: "muse", reason: "handoff" } });
    });
    const live = await t.query(api.tasks.card, { sessionToken: s, messageId: (await taskDoc(t, taskId)).cardMessageId! });
    expect(live!.line).toContain("Emmy");
    expect(live!.line).not.toContain("Muse");
  });

  it("N5. list by status without a room returns every task of that status, not just those among the newest", async () => {
    const t = newT();
    const { s } = await setup(t);
    const stopped = await begin(t, s, ["muse", "duet"]);
    await act(t, s, api.tasks.stop, { taskId: stopped });
    wait();
    for (let i = 0; i < 3; i += 1) await newTask(t, s, ["muse", "duet"]); // three newer drafts
    const rows = await t.query(api.tasks.list, { sessionToken: s, status: "stopped", limit: 2 });
    expect(rows.map((r) => r.id)).toEqual([stopped]);
  });

  it("N2. a deadline job that already ran is not cancelled; a pending one is", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"], { deadlineMs: HOUR });
    const pendingId = (await taskDoc(t, taskId)).deadlineJobId!;
    const cancels: string[] = [];
    const probe = async (id: Id<"_scheduled_functions">) =>
      await t.run(async (ctx) => {
        await cancelDeadlineJob({ db: ctx.db, scheduler: { cancel: async (x: string) => void cancels.push(x) } } as never, id);
      });
    await probe(pendingId);
    expect(cancels).toEqual([pendingId]);
    vi.advanceTimersByTime(2 * HOUR);
    await t.finishInProgressScheduledFunctions();
    cancels.length = 0;
    await probe(pendingId);
    expect(cancels).toEqual([]);
  });

  it("the 30-day sweep drops tickets, jobs, act and refusal rows of a task ended 30 days ago, and the log and result of a stopped task", async () => {
    const t = newT();
    const { s, mainId } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"]);
    await turn(t, taskId, "duet", { message: "no ticket" });
    await t.run(async (ctx) => {
      await ctx.db.insert("runnerJobs", { kind: "task_turn", taskId, roomId: mainId, participant: "muse", engine: "local", status: "done", attempts: 1, createdAt: Date.now() });
    });
    await act(t, s, api.tasks.stop, { taskId });
    expect((await logRows(t, taskId)).length).toBeGreaterThan(0);
    vi.advanceTimersByTime(29 * DAY);
    expect(await t.mutation(internal.tasks.sweepEnded, {})).toMatchObject({ tasks: 0 });
    vi.advanceTimersByTime(2 * DAY);
    expect(await t.mutation(internal.tasks.sweepEnded, {})).toMatchObject({ tasks: 1 });
    expect(await allTickets(t, taskId)).toHaveLength(0);
    expect(await t.run(async (ctx) => await ctx.db.query("runnerJobs").collect())).toHaveLength(0);
    expect(await t.run(async (ctx) => await ctx.db.query("taskOwnerActs").withIndex("by_taskId", (q) => q.eq("taskId", taskId)).collect())).toHaveLength(0);
    expect(await t.run(async (ctx) => await ctx.db.query("taskCallerRefusals").collect())).toHaveLength(0);
    // TB4: a stopped task folds a card, then its log goes at 30 days like the rest.
    expect(await logRows(t, taskId)).toHaveLength(0);
    expect((await taskDoc(t, taskId)).sweptAt).toBeDefined();
    expect(await t.mutation(internal.tasks.sweepEnded, {})).toMatchObject({ tasks: 0 });
  });

  it("the sweep drops the log of an accepted task (the card holds the folded copy) and keeps the card (TB4)", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"]);
    expect((await turn(t, taskId, "muse", { message: "done", result: { content: "# Plan" } })).ok).toBe(true);
    const hash = (await t.query(api.tasks.get, { sessionToken: s, taskId }))!.task.result!.contentHash;
    await act(t, s, api.tasks.acceptResult, { taskId, contentHash: hash });
    expect((await logRows(t, taskId)).length).toBeGreaterThan(0);
    const card = (await taskDoc(t, taskId)).resultArtifactId!;
    vi.advanceTimersByTime(31 * DAY);
    await t.mutation(internal.tasks.sweepEnded, {});
    expect(await logRows(t, taskId)).toHaveLength(0);
    expect(await t.run(async (ctx) => await ctx.db.query("taskResults").collect())).toHaveLength(0);
    expect(await t.run(async (ctx) => await ctx.db.get("artifacts", card))).not.toBeNull();
  });

  it("S4. the sweep marks a task swept only once every delete ran dry: a big log takes more than one pass", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"]);
    await act(t, s, api.tasks.stop, { taskId });
    await t.run(async (ctx) => {
      for (let i = 0; i < 700; i += 1) await ctx.db.insert("taskTurns", { taskId, n: 1000 + i, actor: "muse", kind: "message", createdAt: Date.now() });
    });
    vi.advanceTimersByTime(31 * DAY);
    await t.mutation(internal.tasks.sweepEnded, {});
    expect((await taskDoc(t, taskId)).sweptAt).toBeUndefined();
    expect((await logRows(t, taskId)).length).toBeGreaterThan(0);
    await t.mutation(internal.tasks.sweepEnded, {});
    expect(await logRows(t, taskId)).toHaveLength(0);
    expect((await taskDoc(t, taskId)).sweptAt).toBeDefined();
  });

  it("S4. a task stopped while its result waits loses the 50 KB result row at 30 days", async () => {
    const t = newT();
    const { s } = await setup(t);
    const taskId = await begin(t, s, ["muse", "duet"]);
    expect((await turn(t, taskId, "muse", { result: { content: "RESULT-TO-DROP" } })).ok).toBe(true);
    await act(t, s, api.tasks.stop, { taskId });
    expect(await t.run(async (ctx) => await ctx.db.query("taskResults").collect())).toHaveLength(1);
    vi.advanceTimersByTime(31 * DAY);
    await t.mutation(internal.tasks.sweepEnded, {});
    expect(await t.run(async (ctx) => await ctx.db.query("taskResults").collect())).toHaveLength(0);
  });

  it("budget-report counts the task tables and active tasks", async () => {
    const t = newT();
    const { s } = await setup(t);
    await begin(t, s, ["muse", "duet"]);
    const facts = await t.query(internal.budget.facts, {});
    expect(facts.activeTasks).toBe(1);
    const tables = new Map([
      ["tasks", { count: 1, approxBytes: 4096 }],
      ["taskTurns", { count: 3, approxBytes: 1024 }],
    ]);
    const lines = budgetLines({ tables, storageBytes: 0, accountCounterBytes: 0, deskPosts: [], activeTasks: facts.activeTasks }) as string[];
    expect(lines.find((l) => l.startsWith("task tables"))).toMatch(/0\.00 MB \/ 16\.00 MB\s+ok/);
    expect(lines.find((l) => l.startsWith("active tasks"))).toMatch(/1 \/ 3\s+ok/);
  });
});
