/**
 * Ownership: Lane-B polish tests, live objects (`convex/lanebLive.test.ts`), 2026-12-09: `live.get` says
 * what changed since the rings began (per author, where a card moved from), `requests.listForArtifact`
 * carries the agent's usual gap, and Playground rows carry a change count.
 */

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");

const TEST_CODE = "parley_lanebliveui_setup_code_001";
const MIN = 60_000;
const FULL = ["chat:read", "chat:post", "artifacts:write", "artifacts:read", "objects:write"] as const;

const newT = () => convexTest(schema, modules);
type T = ReturnType<typeof newT>;
type Agent = "muse" | "duet" | "instinct" | "dots";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

async function setup(t: T, opts: { runner?: boolean } = {}) {
  const paired = await t.mutation(api.auth.pairDevice, { setupCode: TEST_CODE, deviceName: "LBP Mac", platform: "mac" });
  if (!paired.ok) throw new Error("Pairing failed");
  const s = paired.sessionToken;
  await t.mutation(api.live.setKindsEnabled, { sessionToken: s, enabled: true });
  await t.mutation(api.artifacts.setAgentReadsEnabled, { sessionToken: s, enabled: true });
  if (opts.runner === true) {
    await t.mutation(api.runner.markThisDevice, { sessionToken: s });
    await t.mutation(api.runner.setEnabled, { sessionToken: s, enabled: true });
  }
  const main = await t.run(async (ctx) => await ctx.db.query("rooms").withIndex("by_slug", (q) => q.eq("slug", "main")).unique());
  const tok = async (participant: Agent) =>
    (await t.mutation(api.admin.createAgentToken, { sessionToken: s, participant, scopes: [...FULL] })).token;
  return { s, mainId: main!._id, tok };
}

async function rest(t: T, tok: string, method: "GET" | "POST", path: string, body?: unknown) {
  const res = await t.fetch(path, {
    method,
    headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  return { status: res.status, json: (text ? JSON.parse(text) : null) as Body, text };
}

const add = (temp_id: string, parent_id: string | null, text: string) => ({ op: "add", temp_id, parent_id, text }) as const;
let key = 0;
const nextKey = () => `lbp-key-${++key}`;

async function agentEdit(t: T, tok: string, artifactId: string, baseVersion: number, ops: unknown[]) {
  return await rest(t, tok, "POST", `/v1/artifacts/${artifactId}/edits`, { base_version: baseVersion, ops, idempotency_key: nextKey() });
}


describe("Lane-B polish: live objects", () => {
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
  // Live objects: live.get since the rings began
  // -------------------------------------------------------------------------------------------

  async function boardWithAgents(t: T) {
    const a = await setup(t);
    const made = await t.mutation(api.live.create, {
      sessionToken: a.s,
      kind: "board",
      title: "Flat move",
      ops: [add("todo", null, "To do"), add("doing", null, "Doing"), add("c1", "todo", "Call the landlord")],
    });
    const ids = Object.fromEntries(made.idMap.map((m) => [m.tempId, m.id])) as Record<string, string>;
    const muse = await a.tok("muse");
    const instinct = await a.tok("instinct");
    vi.advanceTimersByTime(MIN);
    const r1 = await agentEdit(t, muse, made.artifactId, made.version, [
      { op: "move", id: ids.c1!, parent_id: ids.doing! },
      add("c2", ids.doing!, "Book the van"),
    ]);
    expect(r1.status, r1.text).toBe(201);
    vi.advanceTimersByTime(MIN);
    const r2 = await agentEdit(t, instinct, made.artifactId, r1.json.version, [add("c3", ids.todo!, "Sort the boxes")]);
    expect(r2.status, r2.text).toBe(201);
    return { a, id: made.artifactId, ids, muse, instinct };
  }

  it("live.get serves what changed since the rings began, per author, with where a card moved from, and it survives opening the object", async () => {
    const t = newT();
    const { a, id, ids } = await boardWithAgents(t);
    const read = async () => (await t.query(api.live.get, { sessionToken: a.s, artifactId: id }))!;
    const before = await read();
    expect(before.doc.unseen.length).toBeGreaterThan(0);
    expect(before.sinceSeen).toMatchObject({ complete: true });
    const byAuthor = Object.fromEntries(before.sinceSeen!.byAuthor.map((e) => [e.author, e]));
    expect(byAuthor.muse).toMatchObject({ versions: 1, added: 1, moved: 1, reworded: 0, removed: 0 });
    expect(byAuthor.instinct).toMatchObject({ versions: 1, added: 1, moved: 0 });
    expect(before.sinceSeen!.movedFrom).toEqual([{ nodeId: ids.c1, fromParentId: ids.todo, fromText: "To do", by: "muse" }]);
    expect(typeof before.sinceSeen!.since).toBe("number");

    // Opening it (the apps do this on every head change) clears the table's tally, not the rings or this.
    vi.advanceTimersByTime(MIN);
    await t.mutation(api.playground.markOpened, { sessionToken: a.s, artifactId: id });
    expect((await read()).sinceSeen).toEqual(before.sinceSeen);

    // Mark seen clears the rings, so there is nothing to say.
    await t.mutation(api.live.markSeen, { sessionToken: a.s, artifactId: id });
    expect((await read()).sinceSeen).toBeNull();
  });

  it("live.get says it is incomplete, with the versions per author, when a change's ops are no longer kept", async () => {
    const t = newT();
    const { a, id } = await boardWithAgents(t);
    await t.run(async (ctx) => {
      const rows = await ctx.db.query("liveChanges").withIndex("by_artifactId_and_version", (q) => q.eq("artifactId", id)).collect();
      const row = rows.find((r) => r.author === "muse")!;
      await ctx.db.patch("liveChanges", row._id, { hasOps: false });
      const kept = await ctx.db
        .query("liveChangeOps")
        .withIndex("by_artifactId_and_version", (q) => q.eq("artifactId", id).eq("version", row.version))
        .unique();
      if (kept) await ctx.db.delete("liveChangeOps", kept._id);
    });
    const got = (await t.query(api.live.get, { sessionToken: a.s, artifactId: id }))!;
    expect(got.sinceSeen!.complete).toBe(false);
    expect(got.sinceSeen!.byAuthor.map((e) => [e.author, e.versions]).sort()).toEqual([["instinct", 1], ["muse", 1]]);
    expect(got.sinceSeen!.movedFrom).toEqual([]);
  });

  // -------------------------------------------------------------------------------------------
  // requests, playground
  // -------------------------------------------------------------------------------------------

  it("requests.listForArtifact carries the target's usual check-in gap from presence facts, or null", async () => {
    const t = newT();
    const a = await setup(t);
    const map = await t.mutation(api.live.create, { sessionToken: a.s, kind: "map", title: "Trip", ops: [add("f", null, "Food")] });
    await a.tok("muse");
    await t.mutation(api.requests.create, { sessionToken: a.s, artifactId: map.artifactId, target: "muse", kind: "expand" });
    const none = await t.query(api.requests.listForArtifact, { sessionToken: a.s, artifactId: map.artifactId });
    expect(none).toHaveLength(1);
    expect(none[0]!.usualGapMs).toBeNull();
    await t.run(async (ctx) => {
      const row = await ctx.db.query("agentState").withIndex("by_participant", (q) => q.eq("participant", "muse")).first();
      const gaps = [10 * MIN, 30 * MIN, 20 * MIN];
      if (row) await ctx.db.patch("agentState", row._id, { readGapsMs: gaps });
      else await ctx.db.insert("agentState", { participant: "muse", refusalStreak: 0, readGapsMs: gaps, updatedAt: Date.now() });
    });
    const some = await t.query(api.requests.listForArtifact, { sessionToken: a.s, artifactId: map.artifactId });
    expect(some[0]!.usualGapMs).toBe(20 * MIN);
  });

  it("playground.list rows carry changesSinceSeen: others' changes since the owner looked (a live batch counts its ops, a document its versions), never the owner's own", async () => {
    const t = newT();
    const { a, id } = await boardWithAgents(t);
    const doc = await t.run(async (ctx) => {
      const now = Date.now();
      return await ctx.db.insert("artifacts", {
        roomId: a.mainId,
        author: "duet",
        title: "Notes",
        kind: "markdown",
        currentVersion: 3,
        createdAt: now,
        updatedAt: now,
        sinceSeen: [
          { author: "duet", added: 0, moved: 0, changed: 0, removed: 0, versions: 2 },
          { author: "owner", added: 4, moved: 0, changed: 0, removed: 0, versions: 4 },
        ],
      });
    });
    const list = await t.query(api.playground.list, { sessionToken: a.s });
    const rows = [...list.table, ...list.page];
    expect(rows.find((r) => r.id === id)!.changesSinceSeen).toBe(3);
    expect(rows.find((r) => r.id === doc)!.changesSinceSeen).toBe(2);
  });

});
