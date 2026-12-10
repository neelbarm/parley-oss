/**
 * Ownership: B9 prerequisites C2, C3, C5 and C7 before agent reads are switched on
 * (`convex/b9prereq.test.ts`): the excerpt backfill and the unknown-size rule, the daily byte cap,
 * `edit_artifact` behind the switch, and the (updated_at, id) paging cursor. C1 is in core
 * (`live.authorship.test.ts`). Each test was shown red against the code before.
 */

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { AGENT_CONTENT_BYTES_PER_DAY } from "./gateway";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");

const TEST_CODE = "parley_b9prereq_setup_code_00001";
const newT = () => convexTest(schema, modules);
type T = ReturnType<typeof newT>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;
const FULL = ["chat:read", "chat:post", "artifacts:read", "artifacts:write", "objects:write"];

async function setup(t: T, reads = true) {
  const paired = await t.mutation(api.auth.pairDevice, { setupCode: TEST_CODE, deviceName: "B9 prereq", platform: "mac" });
  if (!paired.ok) throw new Error("Pairing failed");
  const s = paired.sessionToken;
  await t.mutation(api.live.setKindsEnabled, { sessionToken: s, enabled: true });
  if (reads) await t.mutation(api.artifacts.setAgentReadsEnabled, { sessionToken: s, enabled: true });
  const main = await t.run(async (ctx) => (await ctx.db.query("rooms").collect()).find((r) => r.slug === "main"));
  const muse = (await t.mutation(api.admin.createAgentToken, { sessionToken: s, participant: "muse", scopes: FULL as never })).token;
  return { s, mainId: main!._id, muse };
}

async function rest(t: T, tok: string, method: "GET" | "POST", path: string, body?: unknown) {
  const res = await t.fetch(path, {
    method,
    headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  return { status: res.status, json: (text ? JSON.parse(text) : null) as Body };
}

async function taskTurn(t: T, taskId: Id<"tasks">, actor: string, body: Record<string, unknown>) {
  const ticket = (await t.run(async (ctx) => await ctx.db.query("taskTickets").withIndex("by_taskId_and_status", (q) => q.eq("taskId", taskId).eq("status", "open")).collect())).find((x) => x.participant === actor);
  return await t.mutation(internal.tasks.applyTurn, {
    taskId,
    actor,
    via: "rest",
    input: { task_id: taskId, ticket_id: ticket?._id ?? "no-ticket", idempotency_key: `b9p-${Math.random()}`, ...body },
  });
}

const dailyRow = async (t: T, who: string) =>
  (await t.run(async (ctx) => (await ctx.db.query("agentDailyReads").collect()).filter((x) => x.participant === who)))[0]!;

/** A markdown version with the given fields, no excerpt row (as written before the excerpt table). */
async function legacyDoc(t: T, mainId: Id<"rooms">, over: { content?: string; blob?: string; size?: number | null; title?: string }) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const artifactId = await ctx.db.insert("artifacts", { roomId: mainId, author: "owner", title: over.title ?? "Legacy", kind: "markdown", currentVersion: 1, createdAt: now, updatedAt: now });
    const storageId = over.blob !== undefined ? await ctx.storage.store(new Blob([over.blob], { type: "text/markdown" })) : undefined;
    const versionId = await ctx.db.insert("artifactVersions", {
      artifactId,
      n: 1,
      kind: "markdown",
      title: over.title ?? "Legacy",
      ...(over.content !== undefined ? { content: over.content } : {}),
      ...(storageId ? { storageId } : {}),
      ...(over.size !== null && over.size !== undefined ? { size: over.size } : {}),
      sha256: "x",
      madeBy: "owner",
      createdAt: now,
    });
    return { artifactId, versionId };
  });
}

describe("B9 prerequisites", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T15:00:00.000Z"));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
  });

  it("C2 a version with no recorded size is metadata-only, never read whole", async () => {
    const t = newT();
    const a = await setup(t);
    const { artifactId } = await legacyDoc(t, a.mainId, { blob: "SECRET-WHOLE-FILE ".repeat(100), size: null });
    const r = await rest(t, a.muse, "GET", `/v1/artifacts/${artifactId}`);
    expect(r.status).toBe(200);
    expect(r.json.content).toBeNull();
    expect(JSON.stringify(r.json)).not.toContain("SECRET-WHOLE-FILE");
    expect(r.json.content_note).toMatch(/no recorded size/);
  });

  it("C2 the backfill writes the 50 KB excerpt for legacy inline and stored versions, skips non-text and existing, and is idempotent", async () => {
    const t = newT();
    const a = await setup(t);
    // 20,000 euro signs = 60,000 bytes (3 bytes each). The 50 KB cut (51,200 bytes) falls inside the
    // 17,067th sign, so the cut must step back over its continuation bytes (a 2-byte letter never would).
    const big = "€".repeat(20_000);
    const inline = await legacyDoc(t, a.mainId, { content: "inline legacy text", title: "I" });
    const stored = await legacyDoc(t, a.mainId, { blob: big, size: 60_000, title: "S" });
    const missing = await legacyDoc(t, a.mainId, { blob: "x", size: 1, title: "M" });
    await t.run(async (ctx) => {
      const v = (await ctx.db.get("artifactVersions", missing.versionId))!;
      await ctx.storage.delete(v.storageId!);
    });
    const has = await legacyDoc(t, a.mainId, { content: "already", title: "H" });
    await t.run(async (ctx) => await ctx.db.insert("agentExcerpts", { versionId: has.versionId, text: "KEEP", truncated: false }));
    const first = await t.action(internal.excerptBackfill.run, {});
    expect(first).toMatchObject({ wroteInline: 1, wroteBlob: 1, missingBlob: 1, alreadyHad: 1, next: null });
    const ex = async (id: Id<"artifactVersions">) => await t.run(async (ctx) => await ctx.db.query("agentExcerpts").withIndex("by_versionId", (q) => q.eq("versionId", id)).collect());
    expect((await ex(inline.versionId))[0]).toMatchObject({ text: "inline legacy text", truncated: false });
    const s = (await ex(stored.versionId))[0]!;
    expect(new TextEncoder().encode(s.text).byteLength).toBeLessThanOrEqual(50 * 1024);
    expect(s.truncated).toBe(true);
    // Whole signs only: no replacement character, and exactly the 17,066 that fit (51,198 bytes).
    expect(s.text).not.toContain("\uFFFD");
    expect(s.text).toBe("€".repeat(17_066));
    expect((await ex(has.versionId))[0]!.text).toBe("KEEP");
    expect(await ex(missing.versionId)).toHaveLength(0);
    const second = await t.action(internal.excerptBackfill.run, {});
    expect(second).toMatchObject({ wroteInline: 0, wroteBlob: 0 });
    expect(await ex(inline.versionId)).toHaveLength(1);
    // The agent now reads the excerpt, not the file.
    const r = await rest(t, a.muse, "GET", `/v1/artifacts/${stored.artifactId}`);
    expect(r.json.truncated).toBe(true);
    expect(new TextEncoder().encode(r.json.content).byteLength).toBeLessThanOrEqual(50 * 1024);
  });

  it("C3 content reads stop at 5 MB a day (checked before a read), and the count is kept", async () => {
    const t = newT();
    const a = await setup(t);
    const { artifactId, versionId } = await legacyDoc(t, a.mainId, { content: "hello" });
    await t.run(async (ctx) => await ctx.db.insert("agentExcerpts", { versionId, text: "hello", truncated: false }));
    const first = await rest(t, a.muse, "GET", `/v1/artifacts/${artifactId}`);
    expect(first.status).toBe(200);
    const row = await t.run(async (ctx) => (await ctx.db.query("agentDailyReads").collect())[0]!);
    expect(row.contentBytes).toBe(5);
    await t.run(async (ctx) => await ctx.db.patch("agentDailyReads", row._id, { contentBytes: AGENT_CONTENT_BYTES_PER_DAY - 1 }));
    expect((await rest(t, a.muse, "GET", `/v1/artifacts/${artifactId}`)).status).toBe(200);
    const over = await rest(t, a.muse, "GET", `/v1/artifacts/${artifactId}`);
    expect([over.status, over.json.code]).toEqual([429, "RATE_LIMIT_CONTENT_BYTES_DAY"]);
  });

  it("C3 a task brief's excerpt bytes count toward the daily cap, and over the cap the brief is served without excerpts", async () => {
    const t = newT();
    const a = await setup(t);
    await t.mutation(api.tasks.setEnabled, { sessionToken: a.s, enabled: true });
    const duet = (await t.mutation(api.admin.createAgentToken, { sessionToken: a.s, participant: "duet", scopes: FULL as never })).token;
    const made = await t.mutation(api.tasks.create, { sessionToken: a.s, clientId: "c-create", title: "Brief", goal: "A goal.", members: [{ participant: "muse" }, { participant: "duet" }] });
    await t.mutation(api.tasks.start, { sessionToken: a.s, clientId: "c-start", taskId: made.taskId });
    const r = await taskTurn(t, made.taskId, "muse", { message: "Notes.", artifact: { title: "Notes", kind: "markdown", content: `MARKER-${"x".repeat(3000)}` }, handoff: { to: "duet" } });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const served = await rest(t, duet, "GET", `/v1/tasks/${made.taskId}`);
    expect(served.status).toBe(200);
    expect(JSON.stringify(served.json)).toContain("MARKER-");
    // The excerpt (3,007 bytes) is counted as content read.
    expect((await dailyRow(t, "duet")).contentBytes).toBe(3007);
    // At the cap: the brief is still served (the task is not blocked) but without the excerpt.
    const row = await dailyRow(t, "duet");
    await t.run(async (ctx) => await ctx.db.patch("agentDailyReads", row._id, { contentBytes: AGENT_CONTENT_BYTES_PER_DAY }));
    const capped = await rest(t, duet, "GET", `/v1/tasks/${made.taskId}`);
    expect(capped.status).toBe(200);
    expect(JSON.stringify(capped.json)).not.toContain("MARKER-");
    expect((await dailyRow(t, "duet")).contentBytes).toBe(AGENT_CONTENT_BYTES_PER_DAY);
  });

  it("C3 an outline read counts its served bytes, and a read over the cap is refused 429", async () => {
    const t = newT();
    const a = await setup(t);
    const map = await t.mutation(api.live.create, { sessionToken: a.s, kind: "map", title: "M", ops: [{ op: "add", temp_id: "f", parent_id: null, text: "Food" }] });
    const first = await rest(t, a.muse, "GET", `/v1/artifacts/${map.artifactId}`);
    expect(first.status).toBe(200);
    const served = new TextEncoder().encode(JSON.stringify(first.json.view)).byteLength;
    const row = await dailyRow(t, "muse");
    expect(row.contentBytes).toBeGreaterThan(0);
    expect(row.contentBytes).toBeLessThanOrEqual(served + 1024);
    await t.run(async (ctx) => await ctx.db.patch("agentDailyReads", row._id, { contentBytes: AGENT_CONTENT_BYTES_PER_DAY }));
    const over = await rest(t, a.muse, "GET", `/v1/artifacts/${map.artifactId}`);
    expect([over.status, over.json.code]).toEqual([429, "RATE_LIMIT_CONTENT_BYTES_DAY"]);
  });

  it("C1 at the gateway: the owner's note edit after the owner accepted Muse's rewording keeps the text labelled agent, and the reverse", async () => {
    const t = newT();
    const a = await setup(t);
    const map = await t.mutation(api.live.create, { sessionToken: a.s, kind: "map", title: "M", ops: [{ op: "add", temp_id: "f", parent_id: null, text: "Food" }, { op: "add", temp_id: "g", parent_id: null, text: "Gear" }] });
    const mapId = map.artifactId as Id<"artifacts">;
    const outline = async () => {
      const got = await rest(t, a.muse, "GET", `/v1/artifacts/${mapId}`);
      const walk = (ns: Body[]): Body[] => ns.flatMap((n) => [n, ...walk((n.children as Body[] | undefined) ?? [])]);
      return walk(got.json.view.outline as Body[]);
    };
    const find = async (text: string) => (await outline()).find((n) => n.text === text)!;
    const food = (await outline()).find((n) => n.text === "Food")!.id as string;
    const gear = (await outline()).find((n) => n.text === "Gear")!.id as string;
    const head = async () => (await t.query(api.live.get, { sessionToken: a.s, artifactId: mapId }))!.doc.version;

    // 1. Muse rewords the owner's node; the owner accepts it; then the owner edits only the note.
    const p = await rest(t, a.muse, "POST", `/v1/artifacts/${mapId}/edits`, { base_version: await head(), ops: [{ op: "edit", id: food, text: "Muse's food" }], idempotency_key: "c1-a" });
    expect(p.status, JSON.stringify(p.json)).toBeLessThan(300);
    vi.advanceTimersByTime(5_000);
    await t.mutation(api.proposals.resolve, { sessionToken: a.s, proposalId: p.json.proposed.proposal_id, contentHash: p.json.proposed.content_hash, decision: "accept" });
    vi.advanceTimersByTime(5_000);
    await t.mutation(api.live.edit, { sessionToken: a.s, artifactId: mapId, baseVersion: await head(), ops: [{ op: "edit", id: food, note: "my own note" }] });
    expect(await find("Muse's food")).toMatchObject({ author_type: "agent", text_by: "muse", text_by_type: "agent", note_by: "owner", note_by_type: "human" });

    // 2. The reverse: Muse's note on the owner's node (accepted), then the owner rewrites the text.
    vi.advanceTimersByTime(60_000);
    const p2 = await rest(t, a.muse, "POST", `/v1/artifacts/${mapId}/edits`, { base_version: await head(), ops: [{ op: "edit", id: gear, note: "from Muse" }], idempotency_key: "c1-b" });
    expect(p2.status, JSON.stringify(p2.json)).toBeLessThan(300);
    vi.advanceTimersByTime(5_000);
    await t.mutation(api.proposals.resolve, { sessionToken: a.s, proposalId: p2.json.proposed.proposal_id, contentHash: p2.json.proposed.content_hash, decision: "accept" });
    await t.mutation(api.live.edit, { sessionToken: a.s, artifactId: mapId, baseVersion: await head(), ops: [{ op: "edit", id: gear, text: "Gear B" }] });
    expect(await find("Gear B")).toMatchObject({ author_type: "agent", text_by: "owner", text_by_type: "human", note_by: "muse", note_by_type: "agent" });
  });

  it("C5 edit_artifact is refused 403 ARTIFACT_READS_OFF while the switch is off, whatever the artifact id", async () => {
    const t = newT();
    const a = await setup(t, false);
    const made = await t.mutation(api.live.create, { sessionToken: a.s, kind: "map", title: "M", ops: [{ op: "add", temp_id: "f", parent_id: null, text: "Food" }] });
    const body = { base_version: made.version, ops: [{ op: "add", temp_id: "x", parent_id: null, text: "Y" }], idempotency_key: "k1" };
    const real = await rest(t, a.muse, "POST", `/v1/artifacts/${made.artifactId}/edits`, body);
    const fake = await rest(t, a.muse, "POST", `/v1/artifacts/${"a".repeat(32)}/edits`, body);
    expect([real.status, real.json.code]).toEqual([403, "ARTIFACT_READS_OFF"]);
    expect(fake).toEqual(real);
    await t.mutation(api.artifacts.setAgentReadsEnabled, { sessionToken: a.s, enabled: true });
    expect((await rest(t, a.muse, "POST", `/v1/artifacts/${made.artifactId}/edits`, { ...body, idempotency_key: "k2" })).status).toBe(201);
  });

  it("C7 paging by (updated_at, id) loses and repeats nothing across rows with one updated_at", async () => {
    const t = newT();
    const a = await setup(t);
    const ids: string[] = [];
    await t.run(async (ctx) => {
      for (let i = 0; i < 7; i += 1) {
        ids.push(await ctx.db.insert("artifacts", { roomId: a.mainId, author: "owner", title: `T${i}`, kind: "markdown", currentVersion: 1, createdAt: 1, updatedAt: i < 5 ? 5000 : 4000 }));
      }
    });
    const seen: string[] = [];
    let q = "/v1/artifacts?limit=2";
    for (let guard = 0; guard < 10; guard += 1) {
      const r = await rest(t, a.muse, "GET", q);
      expect(r.status).toBe(200);
      seen.push(...r.json.artifacts.map((x: Body) => x.artifact_id));
      if (!r.json.has_more) break;
      q = `/v1/artifacts?limit=2&before=${r.json.next_before}&before_id=${r.json.next_before_id}`;
    }
    expect([...seen].sort()).toEqual([...ids].sort());
    expect(new Set(seen).size).toBe(7);
  });

  it("C7 the cursor honours the kind filter across a tie, and skips rows the agent cannot see without naming them", async () => {
    const t = newT();
    const a = await setup(t);
    const mk = async (title: string, kind: "markdown" | "code", updatedAt: number, kept = false) =>
      await t.run(async (ctx) => (await ctx.db.insert("artifacts", { roomId: a.mainId, author: "owner", title, kind, currentVersion: 1, ...(kept ? { ownerOnly: true as const } : {}), createdAt: 1, updatedAt })) as string);
    const md = [await mk("M0", "markdown", 5000), await mk("M1", "markdown", 5000), await mk("M2", "markdown", 5000), await mk("M3", "markdown", 5000)];
    await mk("C0", "code", 5000);
    await mk("C1", "code", 5000);
    const keptMd = await mk("Kept", "markdown", 5000, true);
    const seen: string[] = [];
    let q = "/v1/artifacts?limit=1&kind=markdown";
    for (let guard = 0; guard < 10; guard += 1) {
      const r = await rest(t, a.muse, "GET", q);
      expect(r.status).toBe(200);
      expect(JSON.stringify(r.json)).not.toContain(keptMd);
      for (const x of r.json.artifacts as Body[]) expect(x.kind).toBe("markdown");
      seen.push(...(r.json.artifacts as Body[]).map((x) => x.artifact_id));
      if (!r.json.has_more) break;
      q = `/v1/artifacts?limit=1&kind=markdown&before=${r.json.next_before}&before_id=${r.json.next_before_id}`;
    }
    expect([...seen].sort()).toEqual([...md].sort());
    expect(new Set(seen).size).toBe(4);
  });
});
