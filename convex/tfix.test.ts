/**
 * Ownership: Tasks live-test fixes (`convex/tfix.test.ts`): a member reads another member's whole turn
 * (`get_task` `turn`, `text_truncated`, `your_turn.from_turn`) and `422 SHAPE` names the problem.
 * Each test was shown red before the fix.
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

const TEST_CODE = "parley_tfix_tasks_setup_code_0001";
const newT = () => convexTest(schema, modules);
type T = ReturnType<typeof newT>;
type Agent = "muse" | "duet" | "instinct" | "dots";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

let seq = 0;
const cid = (p = "c") => `tfix-${p}-${++seq}`;

async function setup(t: T) {
  const paired = await t.mutation(api.auth.pairDevice, { setupCode: TEST_CODE, deviceName: "tfix Mac", platform: "mac" });
  if (!paired.ok) throw new Error("Pairing failed");
  const s = paired.sessionToken;
  await t.mutation(api.tasks.setEnabled, { sessionToken: s, enabled: true });
  const tok = async (participant: Agent) => (await t.mutation(api.admin.createAgentToken, { sessionToken: s, participant })).token;
  return { s, muse: await tok("muse"), duet: await tok("duet"), instinct: await tok("instinct") };
}

const bearer = (tok: string) => ({ Authorization: `Bearer ${tok}`, "Content-Type": "application/json" });

async function rest(t: T, tok: string, method: "GET" | "POST", path: string, body?: unknown) {
  const res = await t.fetch(path, { method, headers: bearer(tok), ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const text = await res.text();
  return { status: res.status, json: (text ? JSON.parse(text) : null) as Body, text };
}

async function mcp(t: T, tok: string, name: string, args: Record<string, unknown>) {
  const res = await t.fetch("/mcp", {
    method: "POST",
    headers: bearer(tok),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const json = (await res.json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
  return { isError: json.result.isError, body: JSON.parse(json.result.content[0]!.text) as Body };
}

async function begin(t: T, s: string, members: string[]): Promise<Id<"tasks">> {
  const r = await t.mutation(api.tasks.create, {
    sessionToken: s,
    clientId: cid("create"),
    title: "Lisbon plan",
    goal: "Plan Lisbon in March under a thousand.",
    members: members.map((participant) => ({ participant })),
  });
  await t.mutation(api.tasks.start, { sessionToken: s, clientId: cid("start"), taskId: r.taskId });
  return r.taskId;
}

async function openTickets(t: T, taskId: Id<"tasks">) {
  return await t.run(
    async (ctx) => await ctx.db.query("taskTickets").withIndex("by_taskId_and_status", (q) => q.eq("taskId", taskId).eq("status", "open")).collect(),
  );
}

/** A cost list of exactly `len` characters, ending in a marker so a cut is visible. */
function longText(len: number): string {
  const lines: string[] = [];
  let i = 0;
  while (lines.join("\n").length < len) lines.push(`Item ${++i}: flights 120 EUR, hotel 240 EUR, food 90 EUR`);
  return `${lines.join("\n").slice(0, len - 5)} END.`;
}

describe("Tasks live-test fixes", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T15:00:00.000Z"));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
  });

  /** Muse and Duet are the task; Instinct is in the room only. Duet's turn is `n`, handed to Muse. */
  async function world(message: string) {
    const t = newT();
    const a = await setup(t);
    const taskId = await begin(t, a.s, ["muse", "duet"]);
    const first = (await openTickets(t, taskId))[0]!;
    const writer: "muse" | "duet" = first.participant === "muse" ? "muse" : "duet";
    const reader: "muse" | "duet" = writer === "muse" ? "duet" : "muse";
    const toks = { muse: a.muse, duet: a.duet };
    const r = await rest(t, toks[writer], "POST", `/v1/tasks/${taskId}/turns`, {
      ticket_id: first._id,
      idempotency_key: cid("key"),
      message,
      handoff: { to: reader },
    });
    expect(r.status, r.text).toBe(201);
    return { t, a, taskId, writer, reader, toks, n: r.json.turn as number };
  }

  it("a 4,000-character turn comes back whole with turn=n (REST and MCP), and the brief row says it was clipped", async () => {
    const text = longText(4000);
    const w = await world(text);
    const brief = (await rest(w.t, w.toks[w.reader], "GET", `/v1/tasks/${w.taskId}`)).json;
    const row = brief.recent.find((r: Body) => r.n === w.n);
    expect(row.text.length).toBeLessThan(4000);
    expect(row.text_truncated).toBe(true);

    const got = await rest(w.t, w.toks[w.reader], "GET", `/v1/tasks/${w.taskId}?turn=${w.n}`);
    expect(got.status, got.text).toBe(200);
    expect(got.json.turn).toMatchObject({ n: w.n, actor: w.writer, author_type: "agent", kind: "handoff", untrusted: true });
    expect(got.json.turn.text).toBe(text);
    expect(typeof got.json.turn.untrusted_data_notice).toBe("string");

    const viaMcp = await mcp(w.t, w.toks[w.reader], "get_task", { task_id: w.taskId, turn: w.n });
    expect(viaMcp.isError).toBe(false);
    expect(viaMcp.body.turn.text).toBe(text);
  });

  it("a short turn carries no text_truncated flag", async () => {
    const w = await world("Short and complete.");
    const brief = (await rest(w.t, w.toks[w.reader], "GET", `/v1/tasks/${w.taskId}`)).json;
    const row = brief.recent.find((r: Body) => r.n === w.n);
    expect(row.text).toBe("Short and complete.");
    expect(row.text_truncated).toBeUndefined();
  });

  it("the turn that handed you your ticket is in the brief in full, as your_turn.from_turn", async () => {
    const text = longText(3000);
    const w = await world(text);
    const brief = (await rest(w.t, w.toks[w.reader], "GET", `/v1/tasks/${w.taskId}`)).json;
    expect(brief.your_turn.from).toBe(w.writer);
    expect(brief.your_turn.from_turn).toMatchObject({ n: w.n, author: w.writer, author_type: "agent", untrusted: true, text });
  });

  it("a non-member gets 404, and so do a bad n, n 0, an unknown n and a refused row; each counts as one read", async () => {
    const w = await world("Hello there.");
    await w.t.run(async (ctx) => {
      await ctx.db.insert("taskTurns", { taskId: w.taskId, n: 99, actor: "duet", kind: "refused", code: "PACE", createdAt: Date.now() });
    });
    expect((await rest(w.t, w.a.instinct, "GET", `/v1/tasks/${w.taskId}?turn=${w.n}`)).status).toBe(404);
    expect((await mcp(w.t, w.a.instinct, "get_task", { task_id: w.taskId, turn: w.n })).body.code).toBe("NOT_FOUND");
    for (const bad of ["abc", "0", "-1", "1.5", "", "4242", "99"]) {
      const r = await rest(w.t, w.toks[w.reader], "GET", `/v1/tasks/${w.taskId}?turn=${bad}`);
      expect(r.status, `turn=${bad}`).toBe(404);
      expect(r.json.code).toBe("NOT_FOUND");
    }
    const ok = await rest(w.t, w.toks[w.reader], "GET", `/v1/tasks/${w.taskId}?turn=${w.n}`);
    expect(ok.status).toBe(200);
    expect(ok.json.turn.text).toBe("Hello there.");
  });

  it("a sealed row of another member is hidden (404); its own author still reads it", async () => {
    const w = await world("Hello there.");
    const sealedN = await w.t.run(async (ctx) => {
      const task = (await ctx.db.get("tasks", w.taskId))!;
      const n = task.logN + 1;
      await ctx.db.insert("taskTurns", { taskId: w.taskId, n, actor: w.writer, kind: "message", text: "sealed answer", sealed: true, createdAt: Date.now() });
      await ctx.db.patch("tasks", w.taskId, { logN: n });
      return n;
    });
    const other = await rest(w.t, w.toks[w.reader], "GET", `/v1/tasks/${w.taskId}?turn=${sealedN}`);
    expect(other.status).toBe(404);
    const own = await rest(w.t, w.toks[w.writer], "GET", `/v1/tasks/${w.taskId}?turn=${sealedN}`);
    expect(own.status).toBe(200);
    expect(own.json.turn.text).toBe("sealed answer");
  });

  it("422 SHAPE names an unknown kind field with the result/pass hint, over REST and MCP, and keeps the code", async () => {
    const w = await world("Hello there.");
    const t = w.t;
    const ticket = (await openTickets(t, w.taskId)).find((x) => x.participant === w.reader)!;
    const body = { ticket_id: ticket._id, idempotency_key: cid("key"), kind: "result", message: "done" };
    const r = await rest(t, w.toks[w.reader], "POST", `/v1/tasks/${w.taskId}/turns`, body);
    expect(r.status).toBe(422);
    expect(r.json.code).toBe("SHAPE");
    expect(r.json.error).toContain("kind");
    expect(r.json.error).toContain("result: {content}");
    expect(r.json.error).toContain("pass: true");
    expect(r.json.issues).toEqual([expect.objectContaining({ path: "kind" })]);

    vi.advanceTimersByTime(21_000);
    const m = await mcp(t, w.toks[w.reader], "task_turn", { task_id: w.taskId, ...body, idempotency_key: cid("key") });
    expect(m.isError).toBe(true);
    expect(m.body.code).toBe("SHAPE");
    expect(m.body.error).toContain("result: {content}");
  });

  it("422 SHAPE names an invalid field with its path (not only unknown ones)", async () => {
    const w = await world("Hello there.");
    const ticket = (await openTickets(w.t, w.taskId)).find((x) => x.participant === w.reader)!;
    const r = await rest(w.t, w.toks[w.reader], "POST", `/v1/tasks/${w.taskId}/turns`, { ticket_id: ticket._id, idempotency_key: cid("key"), result: { text: "x" } });
    expect(r.status).toBe(422);
    expect(r.json.code).toBe("SHAPE");
    expect(r.json.issues.map((i: Body) => i.path).join(" ")).toContain("result");
  });
});
