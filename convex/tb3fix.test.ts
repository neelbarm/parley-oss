/**
 * Ownership: Tasks TB3 review-fix tests (`convex/tb3fix.test.ts`): B1 (ruling 4: a task's document is
 * for its members, on every agent path), S1 (a reply to a task card never falls through into the
 * room), S2 (the `taskMembers` rows and a counted-read `check_in`), S3 (the fast poll counts only a
 * usable ticket), S4 (write-precheck refusals meet the per-(task, caller) ceiling), plus the nits
 * that change behaviour. Each test was shown red against the TB3 code before the fix
 *.
 */

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { agentMaySeeArtifact } from "./agentVisibility";
import schema from "./schema";
import { checkInTasks } from "./taskGateway";
import { syncTaskMembers, taskStateOf } from "./taskTurns";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");

const TEST_CODE = "parley_tb3fix_tasks_setup_code_01";
const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;

const newT = () => convexTest(schema, modules);
type T = ReturnType<typeof newT>;
type Agent = "muse" | "duet" | "instinct" | "dots";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

let seq = 0;
const cid = (p = "c") => `tb3fix-${p}-${++seq}`;
const wait = (ms = 21 * SEC) => vi.advanceTimersByTime(ms);
const FULL = ["chat:read", "chat:post", "artifacts:read", "artifacts:write", "objects:write"];

async function setup(t: T) {
  const paired = await t.mutation(api.auth.pairDevice, { setupCode: TEST_CODE, deviceName: "TB3 fix Mac", platform: "mac" });
  if (!paired.ok) throw new Error("Pairing failed");
  const s = paired.sessionToken;
  await t.mutation(api.tasks.setEnabled, { sessionToken: s, enabled: true });
  const main = await t.run(async (ctx) => await ctx.db.query("rooms").withIndex("by_slug", (q) => q.eq("slug", "main")).unique());
  const tok = async (participant: Agent, scopes?: string[]) =>
    (await t.mutation(api.admin.createAgentToken, { sessionToken: s, participant, ...(scopes ? { scopes: scopes as never } : {}) })).token;
  return { s, mainId: main!._id, muse: await tok("muse"), duet: await tok("duet"), instinct: await tok("instinct"), tok };
}

function bearer(tok: string) {
  return { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" };
}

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

async function ticketOf(t: T, taskId: Id<"tasks">, who: string) {
  return (
    (await t.run(async (ctx) => await ctx.db.query("taskTickets").withIndex("by_taskId_and_status", (q) => q.eq("taskId", taskId).eq("status", "open")).collect())).find(
      (x) => x.participant === who,
    ) ?? null
  );
}

async function taskDoc(t: T, taskId: Id<"tasks">) {
  return (await t.run(async (ctx) => await ctx.db.get("tasks", taskId)))!;
}

async function memberRows(t: T, taskId: Id<"tasks">) {
  return await t.run(async (ctx) => await ctx.db.query("taskMembers").withIndex("by_taskId_and_participant", (q) => q.eq("taskId", taskId)).collect());
}

async function restTurn(t: T, tok: string, who: string, taskId: Id<"tasks">, body: Record<string, unknown>, opts: { ticketId?: string; key?: string } = {}) {
  const own = (await ticketOf(t, taskId, who))?._id;
  return await rest(t, tok, "POST", `/v1/tasks/${taskId}/turns`, { ticket_id: opts.ticketId ?? own ?? "none", idempotency_key: opts.key ?? cid("key"), ...body });
}

async function count(t: T, table: "artifacts" | "artifactVersions" | "taskTurns" | "messages") {
  return await t.run(async (ctx) => (await ctx.db.query(table).collect()).length);
}

async function roomRows(t: T, roomId: Id<"rooms">) {
  return await t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((m) => m.roomId === roomId && m.taskId === undefined));
}

/** The owner's room-wide post since the agents' last room post: the room's gate is open for `after_owner` agents. */
async function openGate(t: T, s: string, text = "Starting a test task") {
  await t.mutation(api.messages.send, { sessionToken: s, text, clientId: cid("say") });
}

describe("Tasks TB3 review fixes", () => {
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
  // B1 (ruling 4): a task's document is for its members, on every agent path, agent reads ON
  // -------------------------------------------------------------------------------------------

  /** Muse and Duet are the task; Instinct is in the room but not in the task. Agent reads are ON. */
  async function world() {
    const t = newT();
    const a = await setup(t);
    await t.mutation(api.artifacts.setAgentReadsEnabled, { sessionToken: a.s, enabled: true });
    const full = { muse: await a.tok("muse", FULL), duet: await a.tok("duet", FULL), instinct: await a.tok("instinct", FULL) };
    const taskId = await begin(t, a.s, ["muse", "duet"]);
    const made = await restTurn(t, a.muse, "muse", taskId, {
      message: "Notes attached.",
      artifact: { title: "Task notes", kind: "markdown", content: "# Notes\n\nflight 92 EUR" },
      handoff: { to: "duet" },
    });
    expect(made.status, made.text).toBe(201);
    const artifactId = made.json.artifact.artifact_id as Id<"artifacts">;
    expect(await t.run(async (ctx) => (await ctx.db.get("artifacts", artifactId))?.taskId)).toBe(taskId);
    // A missing id, as the control for "answers exactly as a missing one".
    const missing = (await t.run(async (ctx) => await ctx.db.insert("artifacts", { roomId: a.mainId, author: "owner", title: "x", kind: "markdown", currentVersion: 1, createdAt: 1, updatedAt: 1 }))) as Id<"artifacts">;
    await t.run(async (ctx) => await ctx.db.delete("artifacts", missing));
    return { t, a, full, taskId, artifactId, missing };
  }

  it("B1 list_artifacts: a room agent outside the task does not see the task's document; a member does", async () => {
    const { t, full, artifactId } = await world();
    const outsider = await mcp(t, full.instinct, "list_artifacts", {});
    expect(outsider.isError, JSON.stringify(outsider.body)).toBe(false);
    expect(outsider.body.artifacts.map((x: Body) => x.artifact_id)).not.toContain(artifactId);
    const member = await mcp(t, full.muse, "list_artifacts", {});
    expect(member.body.artifacts.map((x: Body) => x.artifact_id)).toContain(artifactId);
  });

  it("B1 get_artifact: an outsider gets the answer a missing artifact gets; a member reads it", async () => {
    const { t, full, artifactId, missing } = await world();
    const outsider = await mcp(t, full.instinct, "get_artifact", { artifact_id: artifactId });
    const gone = await mcp(t, full.instinct, "get_artifact", { artifact_id: missing });
    expect([outsider.isError, outsider.body.status, outsider.body.code]).toEqual([true, 404, "NOT_FOUND"]);
    expect([outsider.isError, outsider.body.status, outsider.body.code]).toEqual([gone.isError, gone.body.status, gone.body.code]);
    expect(JSON.stringify(outsider.body)).not.toContain("flight 92");
    const member = await mcp(t, full.duet, "get_artifact", { artifact_id: artifactId });
    expect(member.isError, JSON.stringify(member.body)).toBe(false);
  });

  it("B1 edit_artifact: an outsider gets 404; even a member is refused (409 TASK_ARTIFACT): a task's document changes in a task turn", async () => {
    const { t, full, artifactId } = await world();
    const op = { op: "add", temp_id: "a", parent_id: null, text: "x" };
    const outsider = await mcp(t, full.instinct, "edit_artifact", { artifact_id: artifactId, base_version: 1, ops: [op], idempotency_key: cid("e") });
    expect([outsider.isError, outsider.body.status, outsider.body.code]).toEqual([true, 404, "NOT_FOUND"]);
    const member = await mcp(t, full.muse, "edit_artifact", { artifact_id: artifactId, base_version: 1, ops: [op], idempotency_key: cid("e") });
    expect([member.isError, member.body.status, member.body.code]).toEqual([true, 409, "TASK_ARTIFACT"]);
  });

  it("B1 post_artifact re-post: refused for its author (409 TASK_ARTIFACT), with agent reads on or off, writing no version and no room row; an outsider gets 404", async () => {
    const { t, a, full, artifactId } = await world();
    // The room's gate is open (the owner posted since Muse's last post), so only the task rule can refuse.
    await openGate(t, a.s);
    const versions = await count(t, "artifactVersions");
    const roomBefore = (await roomRows(t, a.mainId)).length;
    // Muse's own token (artifacts:write, no read scope): the path is not behind the reads switch.
    for (const reads of [true, false]) {
      await t.mutation(api.artifacts.setAgentReadsEnabled, { sessionToken: a.s, enabled: reads });
      const r = await rest(t, a.muse, "POST", "/v1/artifacts", { title: "Task notes v2", kind: "markdown", content: "# Notes v2", artifact_id: artifactId, idempotency_key: cid("re") });
      expect([r.status, r.json.code], `reads ${reads}`).toEqual([409, "TASK_ARTIFACT"]);
    }
    await t.mutation(api.artifacts.setAgentReadsEnabled, { sessionToken: a.s, enabled: true });
    const outsider = await rest(t, full.instinct, "POST", "/v1/artifacts", { title: "x", kind: "markdown", content: "# x", artifact_id: artifactId, idempotency_key: cid("re") });
    expect([outsider.status, outsider.json.code]).toEqual([404, "ARTIFACT_NOT_FOUND"]);
    expect(await count(t, "artifactVersions")).toBe(versions);
    expect((await roomRows(t, a.mainId)).length).toBe(roomBefore);
  });

  it("B1 Host: a task's document is not in Host's artifact list, by-id read, update or the `today` slug", async () => {
    const { t, a, artifactId } = await world();
    const list = await t.query(internal.host.toolListArtifacts, { roomId: a.mainId });
    expect(list.artifacts.map((x) => x.id)).not.toContain(artifactId);
    expect(await t.query(internal.host.toolGetArtifactMeta, { roomId: a.mainId, artifactId })).toBeNull();
    // Make every other Host check pass (a blocks document, Host's own, the `today` slug), so only the task rule can refuse.
    await t.run(async (ctx) => await ctx.db.patch("artifacts", artifactId, { kind: "blocks", author: "host", slug: "today" }));
    const card = (await roomRows(t, a.mainId))[0]!._id;
    const blocks = JSON.stringify({ blocks: [{ type: "heading", level: 1, text: "Today" }] });
    const versions = await count(t, "artifactVersions");
    const update = await t.mutation(internal.host.toolUpdateArtifact, { roomId: a.mainId, runMessageId: card, artifactId, content: blocks, feature: "today" });
    expect(update).toEqual({ ok: false, error: "Artifact not found in room" });
    // The slug lookup: the task's document that carries the slug is never overwritten by Host's today brief.
    const created = await t.mutation(internal.host.toolCreateArtifact, { roomId: a.mainId, runMessageId: card, title: "Today", content: blocks, slug: "today" });
    expect(created).toEqual({ ok: false, error: "Artifact not found in room" });
    expect(await count(t, "artifactVersions")).toBe(versions);
    expect(await count(t, "artifacts")).toBe(1);
    // Nothing of it changed.
    const row = await t.run(async (ctx) => await ctx.db.get("artifacts", artifactId));
    expect(row).toMatchObject({ slug: "today", currentVersion: 1, taskId: expect.any(String) });
  });

  it("B1 post_desk Growth: a task's document is never the plan (404), a normal document still is", async () => {
    const { t, a, artifactId } = await world();
    await t.mutation(api.desks.setKeeper, { sessionToken: a.s, key: "growth", keeper: "muse" });
    const plain = await t.run(async (ctx) => await ctx.db.insert("artifacts", { roomId: a.mainId, author: "owner", title: "Plan", kind: "markdown", currentVersion: 1, createdAt: 1, updatedAt: 1 }));
    const tok = await a.tok("muse", ["chat:read", "chat:post"]);
    const taskPlan = await rest(t, tok, "POST", "/v1/desks/growth", { lead: "Week 1", plan_artifact_id: artifactId });
    expect([taskPlan.status, taskPlan.json.code]).toEqual([404, "NOT_FOUND"]);
    const ok = await rest(t, tok, "POST", "/v1/desks/growth", { lead: "Week 1", plan_artifact_id: plain });
    expect(ok.status, ok.text).toBe(201);
  });

  it("B1 requests: the owner cannot ask an agent about a task's document, and one already there is not in an outsider's check_in.waiting", async () => {
    const { t, a, full, artifactId } = await world();
    await expect(t.mutation(api.requests.create, { sessionToken: a.s, artifactId, target: "instinct", kind: "critique" })).rejects.toThrow(/task/i);
    // A request that exists anyway (planted): the outsider is not told its artifact id, a member is.
    await t.run(async (ctx) => {
      for (const target of ["instinct", "muse"] as const) {
        await ctx.db.insert("requests", { roomId: a.mainId, artifactId, target, kind: "critique", status: "open", createdAt: Date.now(), expiresAt: Date.now() + HOUR });
      }
    });
    const outsider = await rest(t, full.instinct, "GET", "/v1/check-in");
    expect(outsider.json.waiting.map((w: Body) => w.artifact_id)).not.toContain(artifactId);
    expect(JSON.stringify(outsider.json)).not.toContain(artifactId);
    const member = await rest(t, full.muse, "GET", "/v1/check-in");
    expect(member.json.waiting.map((w: Body) => w.artifact_id)).toContain(artifactId);
  });

  it("B1 agentMaySeeArtifact: members only, Host never, a task with no row fails closed; a stopped task's members still see it", async () => {
    const { t, a, taskId, artifactId } = await world();
    const verdicts = async () =>
      await t.run(async (ctx) => {
        const art = (await ctx.db.get("artifacts", artifactId))!;
        return {
          muse: await agentMaySeeArtifact(ctx, art, "muse"),
          duet: await agentMaySeeArtifact(ctx, art, "duet"),
          instinct: await agentMaySeeArtifact(ctx, art, "instinct"),
          host: await agentMaySeeArtifact(ctx, art, "host"),
        };
      });
    expect(await verdicts()).toEqual({ muse: true, duet: true, instinct: false, host: false });
    await t.mutation(api.tasks.stop, { sessionToken: a.s, clientId: cid("stop"), taskId });
    expect(await verdicts()).toEqual({ muse: true, duet: true, instinct: false, host: false });
    // A task that is missing (or never had a row) fails closed, for everyone.
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("taskMembers").collect()) await ctx.db.delete("taskMembers", row._id);
    });
    expect(await verdicts()).toEqual({ muse: false, duet: false, instinct: false, host: false });
    // An ordinary room document is unaffected.
    const plain = await t.run(async (ctx) => await ctx.db.insert("artifacts", { roomId: a.mainId, author: "owner", title: "Plain", kind: "markdown", currentVersion: 1, createdAt: 1, updatedAt: 1 }));
    expect(await t.run(async (ctx) => await agentMaySeeArtifact(ctx, (await ctx.db.get("artifacts", plain))!, "instinct"))).toBe(true);
  });

  // -------------------------------------------------------------------------------------------
  // S2: the taskMembers rows, and a counted-read check_in
  // -------------------------------------------------------------------------------------------

  it("S2 taskMembers: written at Start, patched only when the entry changes, inactive on stop and on expiry, seenLogN kept by get_task", async () => {
    const t = newT();
    const a = await setup(t);
    const taskId = await begin(t, a.s, ["muse", "duet"], { deadlineMs: HOUR, steps: [{ text: "Flights", owner: "muse" }] });
    let rows = await memberRows(t, taskId);
    expect(rows.map((r) => [r.participant, r.active, r.status, r.seenLogN]).sort()).toEqual([
      ["duet", true, "running", 0],
      ["muse", true, "running", 0],
    ]);
    const muse = rows.find((r) => r.participant === "muse")!;
    expect(muse).toMatchObject({ title: "Lisbon plan", type: "work", roomId: a.mainId, turnsLeft: 24, logN: (await taskDoc(t, taskId)).logN });
    expect(muse.cardMessageId).toBe((await taskDoc(t, taskId)).cardMessageId);
    expect(muse.steps).toEqual([{ stepId: "s1", text: "Flights", by: "owner", status: "todo" }]);

    // Nothing changed: syncing again writes nothing at all.
    const writes = await t.run(async (ctx) => {
      let n = 0;
      const db = new Proxy(ctx.db, {
        get(target, prop) {
          const v = (target as unknown as Record<string, unknown>)[prop as string];
          if (prop === "patch" || prop === "insert" || prop === "replace" || prop === "delete") return (...args: unknown[]) => { n += 1; return (v as (...a: unknown[]) => unknown).apply(target, args); };
          return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
        },
      });
      const task = (await ctx.db.get("tasks", taskId))!;
      await syncTaskMembers({ ...ctx, db } as typeof ctx, task, taskStateOf(task));
      return n;
    });
    expect(writes).toBe(0);

    // get_task moves the member's seenLogN (in place of the old taskSeen row).
    const logN = (await taskDoc(t, taskId)).logN;
    expect((await rest(t, a.muse, "GET", `/v1/tasks/${taskId}`)).status).toBe(200);
    rows = await memberRows(t, taskId);
    expect(rows.find((r) => r.participant === "muse")!.seenLogN).toBe(logN);
    expect(rows.find((r) => r.participant === "duet")!.seenLogN).toBe(0);

    // A turn rewrites the entries that changed: Muse's steps and turns left.
    const turn = await restTurn(t, a.muse, "muse", taskId, { step_updates: [{ step_id: "s1", status: "done" }], handoff: { to: "duet" } });
    expect(turn.status, turn.text).toBe(201);
    rows = await memberRows(t, taskId);
    expect(rows.find((r) => r.participant === "muse")).toMatchObject({ steps: [], turnsLeft: 23 });

    // Expiry at the deadline, and Stop on another task, close the rows.
    const other = await begin(t, a.s, ["muse", "duet"]);
    await t.mutation(api.tasks.stop, { sessionToken: a.s, clientId: cid("stop"), taskId: other });
    expect((await memberRows(t, other)).every((r) => !r.active && r.status === "stopped")).toBe(true);
    vi.advanceTimersByTime(HOUR + SEC);
    await t.finishInProgressScheduledFunctions();
    expect((await taskDoc(t, taskId)).status).toBe("expired");
    expect((await memberRows(t, taskId)).every((r) => !r.active && r.status === "expired")).toBe(true);
    const ci = await rest(t, a.muse, "GET", "/v1/check-in");
    expect(ci.json.tasks).toEqual([]);
  });

  it("S2 backfill: switching tasks on (and the internal backfill) brings an active task without rows into taskMembers, idempotently", async () => {
    const t = newT();
    const a = await setup(t);
    const taskId = await begin(t, a.s, ["muse", "duet"]);
    const clearRows = async () =>
      await t.run(async (ctx) => {
        for (const row of await ctx.db.query("taskMembers").collect()) await ctx.db.delete("taskMembers", row._id);
      });
    await clearRows();
    expect((await rest(t, a.muse, "GET", "/v1/check-in")).json.tasks).toEqual([]);
    await t.mutation(api.tasks.setEnabled, { sessionToken: a.s, enabled: true });
    expect((await memberRows(t, taskId)).map((r) => r.participant).sort()).toEqual(["duet", "muse"]);
    expect((await rest(t, a.muse, "GET", "/v1/check-in")).json.tasks).toHaveLength(1);
    await clearRows();
    expect(await t.mutation(internal.tasks.backfillTaskMembers, {})).toBe(1);
    expect(await t.mutation(internal.tasks.backfillTaskMembers, {})).toBe(1);
    expect(await memberRows(t, taskId)).toHaveLength(2);
  });

  it("S2 counted reads: check_in reads at most 5 member rows and never a task doc, whatever the task's size", async () => {
    const t = newT();
    const a = await setup(t);
    const cjk = (n: number) => "語".repeat(n);
    for (let i = 0; i < 3; i += 1) {
      const steps = Array.from({ length: 12 }, (_, k) => ({ text: `${cjk(150)}${i}${k}`, owner: "muse" }));
      await begin(t, a.s, ["duet", "muse"], { title: `${cjk(78)}${i}`, steps, lead: "duet" });
    }
    const reads = await t.run(async (ctx) => {
      const log: { table: string; rows: number; bytes: number }[] = [];
      const record = (table: string, res: unknown) => {
        const list = Array.isArray(res) ? res : res === null || res === undefined ? [] : [res];
        log.push({ table, rows: list.length, bytes: new TextEncoder().encode(JSON.stringify(list)).byteLength });
      };
      const wrapQuery = (table: string, q: unknown): unknown =>
        new Proxy(q as object, {
          get(target, prop) {
            const v = (target as Record<string | symbol, unknown>)[prop];
            if (typeof v !== "function") return v;
            return (...args: unknown[]) => {
              const out = (v as (...a: unknown[]) => unknown).apply(target, args);
              if (out !== null && typeof out === "object" && "then" in (out as object)) return (out as Promise<unknown>).then((res) => (record(table, res), res));
              return out !== null && typeof out === "object" ? wrapQuery(table, out) : out;
            };
          },
        });
      const db = new Proxy(ctx.db, {
        get(target, prop) {
          const v = (target as unknown as Record<string, unknown>)[prop as string];
          if (prop === "query") return (table: string) => wrapQuery(table, (v as (t: string) => unknown).call(target, table));
          if (prop === "get") return async (table: string, id: unknown) => { const res = await (v as (...a: unknown[]) => Promise<unknown>).call(target, table, id); record(table, res); return res; };
          return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
        },
      });
      const slugs = new Map<Id<"rooms">, string>([[a.mainId, "main"]]);
      const out = await checkInTasks({ ...ctx, db } as typeof ctx, "muse", slugs, Date.now(), false);
      return { out, log };
    });
    expect(reads.out.tasks).toHaveLength(3);
    const by = (table: string) => reads.log.filter((l) => l.table === table).reduce((n, l) => n + l.rows, 0);
    expect(by("tasks")).toBe(0);
    expect(by("taskMembers")).toBe(3);
    expect(by("taskMembers")).toBeLessThanOrEqual(5);
    // The card rows (N3: a hidden card is served as null) are point reads, at most one per listed task.
    expect(by("messages")).toBeLessThanOrEqual(5);
    // Everything check_in reads for tasks is small: under 12 KB for three 24 KB-class tasks.
    expect(reads.log.reduce((n, l) => n + l.bytes, 0)).toBeLessThan(12 * 1024);
    for (const l of reads.log) expect(["tasks"]).not.toContain(l.table);
  });

  // -------------------------------------------------------------------------------------------
  // S3: the fast poll counts only a usable ticket
  // -------------------------------------------------------------------------------------------

  it("S3 poll_again_in_seconds: 60 only for a ticket in a running task, in a room the agent is in, with the agent not paused", async () => {
    const t = newT();
    const a = await setup(t);
    const made = await t.mutation(api.rooms.create, { sessionToken: a.s, name: "Health", members: ["muse", "duet", "instinct"] });
    const taskId = await begin(t, a.s, ["muse", "duet"], { roomId: made.id });
    expect((await ticketOf(t, taskId, "muse"))?.status).toBe("open");
    expect((await rest(t, a.muse, "GET", "/v1/check-in")).json.poll_again_in_seconds).toBe(60);
    // Paused: the ticket cannot be used, so the slow poll.
    await t.mutation(api.admin.setAgentPaused, { sessionToken: a.s, participant: "muse", paused: true });
    const paused = await rest(t, a.muse, "GET", "/v1/check-in");
    expect(paused.json.poll_again_in_seconds).toBe(300);
    await t.mutation(api.admin.setAgentPaused, { sessionToken: a.s, participant: "muse", paused: false });
    // A task that waits on the owner: the open ticket cannot be used either.
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("taskMembers").withIndex("by_taskId_and_participant", (q) => q.eq("taskId", taskId).eq("participant", "muse")).unique())!;
      await ctx.db.patch("taskMembers", row._id, { status: "waiting_owner" });
    });
    expect((await ticketOf(t, taskId, "muse"))?.status).toBe("open");
    expect((await rest(t, a.muse, "GET", "/v1/check-in")).json.poll_again_in_seconds).toBe(300);
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("taskMembers").withIndex("by_taskId_and_participant", (q) => q.eq("taskId", taskId).eq("participant", "muse")).unique())!;
      await ctx.db.patch("taskMembers", row._id, { status: "running" });
    });
    expect((await rest(t, a.muse, "GET", "/v1/check-in")).json.poll_again_in_seconds).toBe(60);
    // Removed from the task's room: the ticket stays open but no longer holds the fast poll.
    await t.mutation(api.rooms.update, { sessionToken: a.s, roomId: made.id, members: ["duet", "instinct"] });
    expect((await ticketOf(t, taskId, "muse"))?.status).toBe("open");
    const removed = await rest(t, a.muse, "GET", "/v1/check-in");
    expect(removed.json.tasks).toEqual([]);
    expect(removed.json.poll_again_in_seconds).toBe(300);
  });

  // -------------------------------------------------------------------------------------------
  // N3: a hidden card is not offered
  // -------------------------------------------------------------------------------------------

  it("N3 check_in serves card_message_id null once the owner hides the card, and the id again when the owner unhides it", async () => {
    const t = newT();
    const a = await setup(t);
    const taskId = await begin(t, a.s, ["muse", "duet"]);
    const card = (await taskDoc(t, taskId)).cardMessageId!;
    expect((await rest(t, a.muse, "GET", "/v1/check-in")).json.tasks[0].card_message_id).toBe(card);
    await t.mutation(api.messages.hide, { sessionToken: a.s, messageId: card });
    expect((await rest(t, a.muse, "GET", "/v1/check-in")).json.tasks[0].card_message_id).toBeNull();
    await t.mutation(api.messages.unhide, { sessionToken: a.s, messageId: card });
    expect((await rest(t, a.muse, "GET", "/v1/check-in")).json.tasks[0].card_message_id).toBe(card);
  });

  // -------------------------------------------------------------------------------------------
  // S1: a reply to a task card never falls through into the room (room gate OPEN in every test)
  // -------------------------------------------------------------------------------------------

  it("S1 lost response: a retry with a NEW key after the turn landed is core's 409 TICKET, never a room post, with the gate open", async () => {
    const t = newT();
    const a = await setup(t);
    const taskId = await begin(t, a.s, ["muse", "duet"], { steps: [{ text: "Flights", owner: "muse" }] });
    const card = (await taskDoc(t, taskId)).cardMessageId!;
    await openGate(t, a.s);
    const first = await rest(t, a.muse, "POST", "/v1/messages", { text: "Flights booked.\nDONE: 1", reply_to: card, idempotency_key: "s1-k1" });
    expect(first.status, first.text).toBe(201);
    expect(first.json.task_turn).toBeDefined();
    // N4: the thread row has no room position, so its seq is not served as one.
    expect(first.json.message).toMatchObject({ text: "Flights booked.", seq: 0 });
    const roomBefore = (await roomRows(t, a.mainId)).map((m) => m._id);
    const log = await count(t, "taskTurns");
    wait();
    const retry = await rest(t, a.muse, "POST", "/v1/messages", { text: "Flights booked.\nDONE: 1", reply_to: card, idempotency_key: "s1-k2" });
    expect([retry.status, retry.json.code]).toEqual([409, "TICKET"]);
    // The room is unchanged and the log gained only the (unnumbered, limited) refusal.
    expect((await roomRows(t, a.mainId)).map((m) => m._id)).toEqual(roomBefore);
    expect((await count(t, "taskTurns")) - log).toBeLessThanOrEqual(1);
    expect(await mcp(t, a.muse, "post_message", { text: "again", reply_to: card, idempotency_key: "s1-k3" })).toMatchObject({ isError: true, body: { code: "TICKET" } });
    expect((await roomRows(t, a.mainId)).map((m) => m._id)).toEqual(roomBefore);
  });

  it("S1 closed ticket: a member whose ticket was cancelled (the task stopped) gets TICKET, not a room post", async () => {
    const t = newT();
    const a = await setup(t);
    const taskId = await begin(t, a.s, ["muse", "duet"]);
    const card = (await taskDoc(t, taskId)).cardMessageId!;
    await openGate(t, a.s);
    await t.mutation(api.tasks.stop, { sessionToken: a.s, clientId: cid("stop"), taskId });
    const roomBefore = (await roomRows(t, a.mainId)).map((m) => m._id);
    const r = await rest(t, a.muse, "POST", "/v1/messages", { text: "Here is my answer.", reply_to: card, idempotency_key: cid("fb") });
    expect([r.status, r.json.code]).toEqual([409, "TICKET"]);
    expect((await roomRows(t, a.mainId)).map((m) => m._id)).toEqual(roomBefore);
  });

  it("S1 non-member: a reply to a task card by an agent outside the task gets the room's own 422 INVALID_REPLY_TO and posts nothing in the room, even when the owner addressed that agent", async () => {
    const t = newT();
    const a = await setup(t);
    const taskId = await begin(t, a.s, ["muse", "duet"]);
    const card = (await taskDoc(t, taskId)).cardMessageId!;
    await t.mutation(api.messages.send, { sessionToken: a.s, text: "@instinct what do you think?", clientId: cid("say") });
    const roomBefore = (await roomRows(t, a.mainId)).map((m) => m._id);
    const log = await count(t, "taskTurns");
    const r = await rest(t, a.instinct, "POST", "/v1/messages", { text: "My two cents.", reply_to: card, idempotency_key: cid("fb") });
    expect([r.status, r.json.code]).toEqual([422, "INVALID_REPLY_TO"]);
    expect((await roomRows(t, a.mainId)).map((m) => m._id)).toEqual(roomBefore);
    expect(await count(t, "taskTurns")).toBe(log);
  });

  it("S1 one key, two effects: a key that already made a room row is answered with that row, never filed as a turn", async () => {
    const t = newT();
    const a = await setup(t);
    const taskId = await begin(t, a.s, ["muse", "duet"], { steps: [{ text: "Flights", owner: "muse" }] });
    const card = (await taskDoc(t, taskId)).cardMessageId!;
    // Tasks off: the same reply is an ordinary room message, and the room records its key.
    await t.mutation(api.tasks.setEnabled, { sessionToken: a.s, enabled: false });
    await openGate(t, a.s);
    const text = "Flights booked.\nDONE: 1";
    const room = await rest(t, a.muse, "POST", "/v1/messages", { text, reply_to: card, idempotency_key: "s1-one-key" });
    expect(room.status, room.text).toBe(201);
    expect(room.json.task_turn).toBeUndefined();
    // Tasks on again, the member holds its ticket, and its client retries the same key.
    await t.mutation(api.tasks.setEnabled, { sessionToken: a.s, enabled: true });
    expect((await ticketOf(t, taskId, "muse"))?.status).toBe("open");
    const log = await count(t, "taskTurns");
    const rows = (await roomRows(t, a.mainId)).length;
    wait();
    const retry = await rest(t, a.muse, "POST", "/v1/messages", { text, reply_to: card, idempotency_key: "s1-one-key" });
    expect(retry.status, retry.text).toBe(200);
    expect(retry.json.deduped).toBe(true);
    expect(retry.json.message.id).toBe(room.json.message.id);
    expect(retry.json.task_turn).toBeUndefined();
    expect(await count(t, "taskTurns")).toBe(log);
    expect((await ticketOf(t, taskId, "muse"))?.status).toBe("open");
    expect((await roomRows(t, a.mainId)).length).toBe(rows);
    expect((await taskDoc(t, taskId)).steps[0]!.status).toBe("todo");
  });

  // -------------------------------------------------------------------------------------------
  // S4: write-precheck refusals meet the per-(task, caller) ceiling
  // -------------------------------------------------------------------------------------------

  it("S4 precheck refusals are logged unnumbered and limited (5 per 10 s, 30 a day); past the ceiling a write is answered before the precheck, and a turn without a write still lands", async () => {
    const t = newT();
    const a = await setup(t);
    const taskId = await begin(t, a.s, ["muse", "duet"]);
    const bad = { message: "Bad blocks.", artifact: { title: "Plan", kind: "blocks", content: JSON.stringify({ blocks: [{ type: "marquee", text: "x" }] }) } };
    const before = await taskDoc(t, taskId);
    const row = async () =>
      await t.run(async (ctx) => await ctx.db.query("taskCallerRefusals").withIndex("by_taskId_and_participant", (q) => q.eq("taskId", taskId).eq("participant", "muse")).unique());
    // Five in one window are logged; the sixth in the same window is answered before the precheck.
    for (let i = 0; i < 5; i += 1) expect((await restTurn(t, a.muse, "muse", taskId, bad)).json.code).toBe("ARTIFACT_INVALID");
    expect(await row()).toMatchObject({ count: 5, dayCount: 5 });
    const logRows = async () => await t.run(async (ctx) => (await ctx.db.query("taskTurns").withIndex("by_taskId_and_n", (q) => q.eq("taskId", taskId).eq("n", 0)).collect()).filter((r) => r.actor === "muse"));
    expect(await logRows()).toHaveLength(5);
    const sixth = await restTurn(t, a.muse, "muse", taskId, bad);
    expect([sixth.status, sixth.json.code]).toEqual([429, "REFUSALS_CAP"]);
    expect(sixth.json.retry_after_seconds).toBeGreaterThan(0);
    expect(await logRows()).toHaveLength(5);
    // Thirty a day, ten seconds apart in groups: the 31st is capped even with a valid write.
    for (let group = 0; group < 6; group += 1) {
      // A minute apart: the room's read meter (30 a minute) is not what this test is about.
      wait(61 * SEC);
      for (let i = 0; i < 5; i += 1) {
        if ((await row())?.dayCount === 30) break;
        expect((await restTurn(t, a.muse, "muse", taskId, bad)).json.code).toBe("ARTIFACT_INVALID");
      }
    }
    expect((await row())?.dayCount).toBe(30);
    wait(61 * SEC);
    const artifacts = await count(t, "artifacts");
    const logN = (await logRows()).length;
    const capped = await restTurn(t, a.muse, "muse", taskId, { message: "Fine now.", artifact: { title: "Good", kind: "markdown", content: "# ok" } });
    expect([capped.status, capped.json.code]).toEqual([429, "REFUSALS_CAP"]);
    expect(capped.json.retry_after_seconds).toBeGreaterThan(60);
    expect(await count(t, "artifacts")).toBe(artifacts);
    expect((await logRows()).length).toBe(logN);
    // The ticket was never counted against: it is open, and a turn with no write lands.
    expect((await ticketOf(t, taskId, "muse"))!.refusals).toBe(0);
    const after = await taskDoc(t, taskId);
    expect(after.logN).toBe(before.logN);
    expect(after.budget).toEqual(before.budget);
    const ok = await restTurn(t, a.muse, "muse", taskId, { message: "No write this time." });
    expect(ok.status, ok.text).toBe(201);
  });

  // -------------------------------------------------------------------------------------------
  // Ruling 3 (paste while tasks are off) and a DONE-only fallback reply (S5, missing tests)
  // -------------------------------------------------------------------------------------------

  it("ruling 3: paste is refused while tasks are off (TASKS_OFF) and files nothing", async () => {
    const t = newT();
    const a = await setup(t);
    const taskId = await begin(t, a.s, ["muse", "dots"], { steps: [{ text: "Flights" }] });
    const r = await restTurn(t, a.muse, "muse", taskId, { handoff: { to: "dots", step_id: "s1" } });
    expect(r.status, r.text).toBe(201);
    await t.mutation(api.tasks.setEnabled, { sessionToken: a.s, enabled: false });
    const log = await count(t, "taskTurns");
    await expect(t.mutation(api.tasks.paste, { sessionToken: a.s, clientId: cid("paste"), taskId, participant: "dots", text: "Found it." })).rejects.toThrow(/switched off/i);
    expect(await count(t, "taskTurns")).toBe(log);
    expect((await ticketOf(t, taskId, "dots"))?.status).toBe("open");
  });

  it("a fallback reply of DONE/HANDOFF lines only returns message null over REST and MCP, and the board moves", async () => {
    const t = newT();
    const a = await setup(t);
    const taskId = await begin(t, a.s, ["muse", "duet"], { steps: [{ text: "Flights", owner: "muse" }, { text: "Hotel", owner: "muse" }] });
    const card = (await taskDoc(t, taskId)).cardMessageId!;
    const viaRest = await rest(t, a.muse, "POST", "/v1/messages", { text: "DONE: 1\nHANDOFF: @duet step 2", reply_to: card, idempotency_key: cid("fb") });
    expect(viaRest.status, viaRest.text).toBe(201);
    expect(viaRest.json.message).toBeNull();
    expect(viaRest.json.task_turn).toMatchObject({ task_id: taskId, next: [{ participant: "duet", reason: "handoff" }] });
    expect((await taskDoc(t, taskId)).steps[0]!.status).toBe("done");
    wait(31 * SEC);
    const viaMcp = await mcp(t, a.duet, "post_message", { text: "DONE: 2", reply_to: card, idempotency_key: cid("fb") });
    expect(viaMcp.isError, JSON.stringify(viaMcp.body)).toBe(false);
    expect(viaMcp.body.message).toBeNull();
    expect(viaMcp.body.task_turn.task_id).toBe(taskId);
    expect((await taskDoc(t, taskId)).steps[1]!.status).toBe("done");
  });
});
