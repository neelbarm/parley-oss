/**
 * Ownership: FINISH acceptance tests (`convex/finish.test.ts`): the owner's finish line on `tasks.create` (stored once, trimmed, survives
 * turns and Send back), `tasks.get` and `tasks.card` (`finish: {total, met, unchecked}`), the agent's `result.checks` through the
 * gateway (strict `422 SHAPE` that names the field, a missing `checks` accepted), `get_task`'s `done_when`, `check_in`'s 600-byte
 * entries carrying none of it, the MCP tool shapes, and the runner (the finish line in its prompt, its checks read leniently).
 */

import { convexTest } from "convex-test";
import { TASK_LIMITS } from "@parley/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");

const TEST_CODE = "parley_finish_setup_code_0001";
const SEC = 1000;

const newT = () => convexTest(schema, modules);
type T = ReturnType<typeof newT>;
type Agent = "muse" | "duet" | "instinct" | "dots";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

let seq = 0;
const cid = (p = "c") => `finish-${p}-${++seq}`;
const LINE = ["Under 1,000 in all", "Flights both ways", "A hotel near Alfama"];

async function setup(t: T) {
  const paired = await t.mutation(api.auth.pairDevice, { setupCode: TEST_CODE, deviceName: "FINISH Mac", platform: "mac" });
  if (!paired.ok) throw new Error("Pairing failed");
  const s = paired.sessionToken;
  await t.mutation(api.tasks.setEnabled, { sessionToken: s, enabled: true });
  const tok = async (participant: Agent) => (await t.mutation(api.admin.createAgentToken, { sessionToken: s, participant })).token;
  return { s, muse: await tok("muse"), duet: await tok("duet") };
}

function bearer(tok: string) {
  return { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" };
}

async function rest(t: T, tok: string, method: "GET" | "POST", path: string, body?: unknown) {
  const res = await t.fetch(path, { method, headers: bearer(tok), ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const text = await res.text();
  return { status: res.status, json: (text ? JSON.parse(text) : null) as Body, text };
}

async function rpc(t: T, tok: string, method: string, params: Record<string, unknown>) {
  const res = await t.fetch("/mcp", { method: "POST", headers: bearer(tok), body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  return (await res.json()) as Body;
}

async function create(t: T, s: string, extra: Record<string, unknown> = {}) {
  return await t.mutation(api.tasks.create, {
    sessionToken: s,
    clientId: cid("create"),
    title: "Lisbon plan",
    goal: "Plan Lisbon in March under a thousand.",
    members: [{ participant: "muse" }, { participant: "duet" }],
    ...extra,
  });
}

async function begin(t: T, s: string, extra: Record<string, unknown> = {}): Promise<Id<"tasks">> {
  const r = await create(t, s, extra);
  await t.mutation(api.tasks.start, { sessionToken: s, clientId: cid("start"), taskId: r.taskId });
  return r.taskId;
}

async function taskDoc(t: T, taskId: Id<"tasks">) {
  return (await t.run(async (ctx) => await ctx.db.get("tasks", taskId)))!;
}

async function ticketOf(t: T, taskId: Id<"tasks">, who: string) {
  const open = await t.run(
    async (ctx) => await ctx.db.query("taskTickets").withIndex("by_taskId_and_status", (q) => q.eq("taskId", taskId).eq("status", "open")).collect(),
  );
  return open.find((x) => x.participant === who) ?? null;
}

async function restTurn(t: T, tok: string, who: string, taskId: Id<"tasks">, body: Record<string, unknown>) {
  const own = (await ticketOf(t, taskId, who))?._id;
  return await rest(t, tok, "POST", `/v1/tasks/${taskId}/turns`, { ticket_id: own ?? "none", idempotency_key: cid("key"), ...body });
}

async function cardOf(t: T, s: string, taskId: Id<"tasks">) {
  const doc = await taskDoc(t, taskId);
  return await t.query(api.tasks.card, { sessionToken: s, messageId: doc.cardMessageId! });
}

describe("FINISH: a finish line on tasks", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T15:00:00.000Z"));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
  });

  it("tasks.create stores the owner's lines trimmed; none stores nothing; six or a blank one is refused", async () => {
    const t = newT();
    const a = await setup(t);
    const made = await create(t, a.s, { doneWhen: ["  Under 1,000 in all ", "Flights both ways"] });
    expect((await taskDoc(t, made.taskId)).doneWhen).toEqual(["Under 1,000 in all", "Flights both ways"]);
    const plain = await create(t, a.s);
    expect("doneWhen" in (await taskDoc(t, plain.taskId))).toBe(false);
    const empty = await create(t, a.s, { doneWhen: [] });
    expect("doneWhen" in (await taskDoc(t, empty.taskId))).toBe(false);
    await expect(create(t, a.s, { doneWhen: ["a", "b", "c", "d", "e", "f"] })).rejects.toThrow(/VALIDATION_ERROR/);
    await expect(create(t, a.s, { doneWhen: ["  "] })).rejects.toThrow(/VALIDATION_ERROR/);
    await expect(create(t, a.s, { doneWhen: ["x".repeat(141)] })).rejects.toThrow(/VALIDATION_ERROR/);
  });

  it("tasks.get returns doneWhen; tasks.card returns finish counts, and null with no finish line", async () => {
    const t = newT();
    const a = await setup(t);
    const taskId = await begin(t, a.s, { doneWhen: LINE });
    const page = (await t.query(api.tasks.get, { sessionToken: a.s, taskId }))!;
    expect(page.task.doneWhen).toEqual(LINE);
    expect(page.task.result).toBeNull();
    expect((await cardOf(t, a.s, taskId))!.finish).toEqual({ total: 3, met: 0, unchecked: 3 });
    const other = await begin(t, a.s);
    expect((await t.query(api.tasks.get, { sessionToken: a.s, taskId: other }))!.task.doneWhen).toEqual([]);
    expect((await cardOf(t, a.s, other))!.finish).toBeNull();
  });

  it("the lead's checks are stored with the result: get serves them, the card counts them; Send back clears them and keeps the line", async () => {
    const t = newT();
    const a = await setup(t);
    const taskId = await begin(t, a.s, { doneWhen: LINE });
    const filed = await restTurn(t, a.muse, "muse", taskId, {
      message: "Filing.",
      result: { content: "# Lisbon\n\nThe plan.", checks: [{ n: 1, met: true, note: "Total is 940." }, { n: 2, met: false, note: "Return is not booked." }] },
    });
    expect(filed.status, filed.text).toBe(201);
    const page = (await t.query(api.tasks.get, { sessionToken: a.s, taskId }))!;
    expect(page.task.status).toBe("review");
    expect(page.task.result!.checks).toEqual([
      { n: 1, met: true, note: "Total is 940." },
      { n: 2, met: false, note: "Return is not booked." },
    ]);
    expect((await cardOf(t, a.s, taskId))!.finish).toEqual({ total: 3, met: 1, unchecked: 1 });

    await t.mutation(api.tasks.sendBack, { sessionToken: a.s, clientId: cid("back"), taskId, note: "Not met: 2. Flights both ways. Not checked: 3. A hotel near Alfama." });
    const doc = await taskDoc(t, taskId);
    expect(doc.doneWhen).toEqual(LINE);
    expect(doc.resultProposal).toBeUndefined();
    expect((await cardOf(t, a.s, taskId))!.finish).toEqual({ total: 3, met: 0, unchecked: 3 });
    // The revise ticket carries the owner's prefilled words to the lead.
    expect((await ticketOf(t, taskId, "muse"))!.note).toContain("Flights both ways");
  });

  it("a missing checks is accepted: every item reads as not checked", async () => {
    const t = newT();
    const a = await setup(t);
    const taskId = await begin(t, a.s, { doneWhen: LINE });
    const filed = await restTurn(t, a.muse, "muse", taskId, { result: { content: "# Lisbon\n\nThe plan." } });
    expect(filed.status, filed.text).toBe(201);
    const page = (await t.query(api.tasks.get, { sessionToken: a.s, taskId }))!;
    expect(page.task.result!.checks).toEqual([]);
    expect((await cardOf(t, a.s, taskId))!.finish).toEqual({ total: 3, met: 0, unchecked: 3 });
  });

  it("malformed checks are 422 SHAPE that names the field, write nothing, and keep the ticket", async () => {
    const t = newT();
    const a = await setup(t);
    const taskId = await begin(t, a.s, { doneWhen: LINE });
    const cases: Array<[unknown, string]> = [
      [[{ n: 1, met: "yes" }], "result.checks.0.met"],
      [[{ n: 0, met: true }], "result.checks.0.n"],
      [[{ n: 1, met: true }, { n: 1, met: false }], "result.checks.1.n"],
      [[{ n: 4, met: true }], "result.checks.0.n"],
      [[{ n: 1, met: true, why: "x" }], "result.checks.0.why"],
      [[1, 2, 3, 4, 5, 6].map((n) => ({ n, met: true })), "result.checks"],
    ];
    for (const [checks, path] of cases) {
      const r = await restTurn(t, a.muse, "muse", taskId, { result: { content: "# Plan", checks } });
      expect(r.status, `${path}: ${r.text}`).toBe(422);
      expect(r.json.code).toBe("SHAPE");
      expect(r.json.issues.map((i: { path: string }) => i.path), r.text).toContain(path);
      expect(r.json.error).toContain(path);
    }
    const doc = await taskDoc(t, taskId);
    expect(doc.status).toBe("running");
    expect(doc.resultProposal).toBeUndefined();
    expect(await ticketOf(t, taskId, "muse")).not.toBeNull();
    // The dry run reads the same rule.
    const dry = await restTurn(t, a.muse, "muse", taskId, { check: true, result: { content: "# Plan", checks: [{ n: 9, met: true }] } });
    expect([dry.status, dry.json.code]).toEqual([422, "SHAPE"]);
  });

  it("forgives what an agent cannot get wrong on purpose: an empty list, a null note, a long note (clamped to one line of 200)", async () => {
    const t = newT();
    const a = await setup(t);
    const plain = await begin(t, a.s);
    const empty = await restTurn(t, a.muse, "muse", plain, { result: { content: "# Plan", checks: [] } });
    expect(empty.status, empty.text).toBe(201);
    expect((await taskDoc(t, plain)).resultProposal!.checks).toBeUndefined();
    const taskId = await begin(t, a.s, { doneWhen: LINE });
    const r = await restTurn(t, a.muse, "muse", taskId, { result: { content: "# Plan", checks: [{ n: 1, met: true, note: null }, { n: 2, met: false, note: `${"x".repeat(250)}\nmore` }] } });
    expect(r.status, r.text).toBe(201);
    const checks = (await taskDoc(t, taskId)).resultProposal!.checks!;
    expect(checks[0]).toEqual({ n: 1, met: true });
    expect(checks[1]!.note!.length).toBe(TASK_LIMITS.checkNoteChars);
    expect(checks[1]!.note).not.toContain("\n");
  });

  it("an old Mac runner's result with no checks key files fine on a task with a finish line: every item reads as not checked", async () => {
    const t = newT();
    const a = await setup(t);
    await t.mutation(api.runner.markThisDevice, { sessionToken: a.s });
    await t.mutation(api.runner.setEnabled, { sessionToken: a.s, enabled: true });
    const taskId = await begin(t, a.s, { lead: "duet", doneWhen: LINE });
    const job = (await t.run(async (ctx) => await ctx.db.query("runnerJobs").collect())).find((j) => j.taskId === taskId && j.status === "queued")!;
    const claimed = await t.mutation(api.runner.claim, { sessionToken: a.s, jobId: job._id });
    if (!claimed.ok) throw new Error(claimed.code);
    const output = JSON.stringify({ kind: "result", text: "Filed.", handoff_to: null, result: "# Lisbon\n\nThe plan." });
    const fin = await t.mutation(api.runner.finish, { sessionToken: a.s, jobId: job._id, attempt: claimed.job.attempt, output });
    expect(fin).toMatchObject({ ok: true, jobStatus: "done" });
    expect((await taskDoc(t, taskId)).status).toBe("review");
    expect((await cardOf(t, a.s, taskId))!.finish).toEqual({ total: 3, met: 0, unchecked: 3 });
  });

  it("checks on a task with no finish line are 422 SHAPE", async () => {
    const t = newT();
    const a = await setup(t);
    const taskId = await begin(t, a.s);
    const r = await restTurn(t, a.muse, "muse", taskId, { result: { content: "# Plan", checks: [{ n: 1, met: true }] } });
    expect([r.status, r.json.code]).toEqual([422, "SHAPE"]);
    expect(r.json.issues[0].path).toBe("result.checks");
    expect(r.json.error).toContain("done_when");
  });

  it("get_task gives done_when in the owner's words, marked the owner's, with the rule; check_in carries none of it and stays within 600 bytes", async () => {
    const t = newT();
    const a = await setup(t);
    const long = Array.from({ length: 5 }, (_, i) => `${"線".repeat(130)} ${i}`);
    const taskId = await begin(t, a.s, { doneWhen: long, title: "界".repeat(80) });
    const brief = await rest(t, a.muse, "GET", `/v1/tasks/${taskId}`);
    expect(brief.status).toBe(200);
    expect(brief.json.task.done_when.map((d: Body) => [d.n, d.text, d.author, d.author_type])).toEqual(long.map((text, i) => [i + 1, text, "owner", "owner"]));
    expect(brief.json.task.rules_in_words.join(" ")).toContain("result.checks");
    const ci = await rest(t, a.muse, "GET", "/v1/check-in");
    const entry = ci.json.tasks.find((x: Body) => x.task_id === taskId);
    expect(entry).toBeDefined();
    expect(new TextEncoder().encode(JSON.stringify(entry)).length).toBeLessThanOrEqual(600);
    expect(JSON.stringify(entry)).not.toContain("done_when");
    expect(JSON.stringify(entry)).not.toContain(long[0]!.slice(0, 20));
  });

  it("MCP: task_turn's result takes checks; get_task and task_turn say how to read done_when and report checks", async () => {
    const t = newT();
    const a = await setup(t);
    const list = await rpc(t, a.muse, "tools/list", {});
    const tools = list.result.tools as Body[];
    const turnTool = tools.find((x) => x.name === "task_turn")!;
    const result = turnTool.inputSchema.properties.result;
    expect(result.properties.checks.type).toBe("array");
    expect(result.properties.checks.items.required).toEqual(["n", "met"]);
    // An MCP client's own validation must not refuse what the server forgives.
    expect(result.properties.checks.minItems).toBeUndefined();
    expect(result.properties.checks.items.properties.note.type).toEqual(["string", "null"]);
    expect(result.properties.checks.items.properties.note.maxLength).toBeUndefined();
    expect(turnTool.description).toContain("checks");
    expect(tools.find((x) => x.name === "get_task")!.description).toContain("done_when");
    // And over MCP the same strict rule.
    const taskId = await begin(t, a.s, { doneWhen: LINE });
    const own = (await ticketOf(t, taskId, "muse"))!._id;
    const res = await rpc(t, a.muse, "tools/call", {
      name: "task_turn",
      arguments: { task_id: taskId, ticket_id: own, idempotency_key: cid("k"), result: { content: "# Plan", checks: [{ n: 1, met: true }, { n: 3, met: false, note: "Not yet." }] } },
    });
    expect(res.result.isError, JSON.stringify(res)).toBe(false);
    expect((await taskDoc(t, taskId)).resultProposal!.checks).toEqual([{ n: 1, met: true }, { n: 3, met: false, note: "Not yet." }]);
  });

  it("the runner's prompt carries the finish line and asks for checks; its checks are read leniently", async () => {
    const t = newT();
    const a = await setup(t);
    await t.mutation(api.runner.markThisDevice, { sessionToken: a.s });
    await t.mutation(api.runner.setEnabled, { sessionToken: a.s, enabled: true });
    const taskId = await begin(t, a.s, { lead: "duet", doneWhen: LINE });
    const job = (await t.run(async (ctx) => await ctx.db.query("runnerJobs").collect())).find((j) => j.taskId === taskId && j.status === "queued")!;
    const claimed = await t.mutation(api.runner.claim, { sessionToken: a.s, jobId: job._id });
    if (!claimed.ok) throw new Error(claimed.code);
    expect(claimed.job.prompt).toContain("done_when");
    expect(claimed.job.prompt).toContain("checks");
    expect(claimed.job.prompt).toContain("Flights both ways");
    const output = JSON.stringify({
      kind: "result",
      text: "Filed.",
      handoff_to: null,
      result: "# Lisbon\n\nThe plan.",
      checks: [{ n: 1, met: true, note: "940 in all." }, { n: 1, met: false, note: null }, { n: 7, met: true, note: null }, { n: 3, met: false, note: null }],
    });
    const fin = await t.mutation(api.runner.finish, { sessionToken: a.s, jobId: job._id, attempt: claimed.job.attempt, output });
    expect(fin).toMatchObject({ ok: true, jobStatus: "done" });
    const doc = await taskDoc(t, taskId);
    expect(doc.status).toBe("review");
    expect(doc.resultProposal!.checks).toEqual([{ n: 1, met: true, note: "940 in all." }, { n: 3, met: false }]);
  });

  it("Accept keeps the checks on the row, so the ended card still counts them", async () => {
    const t = newT();
    const a = await setup(t);
    const taskId = await begin(t, a.s, { doneWhen: LINE.slice(0, 2) });
    await restTurn(t, a.muse, "muse", taskId, { result: { content: "# Plan\n\nDone.", checks: [{ n: 1, met: true }, { n: 2, met: true }] } });
    const page = (await t.query(api.tasks.get, { sessionToken: a.s, taskId }))!;
    await t.mutation(api.tasks.acceptResult, { sessionToken: a.s, clientId: cid("accept"), taskId, contentHash: page.task.result!.contentHash, releaseHash: page.releaseHash });
    vi.advanceTimersByTime(SEC);
    expect((await cardOf(t, a.s, taskId))!.finish).toEqual({ total: 2, met: 2, unchecked: 0 });
    expect(TASK_LIMITS.doneWhenMax).toBe(5);
    const row: Doc<"tasks"> = await taskDoc(t, taskId);
    expect(row.status).toBe("done");
    void internal;
  });
});
