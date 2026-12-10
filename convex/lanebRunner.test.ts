/**
 * Ownership: Lane-B polish tests, runner (`convex/lanebRunner.test.ts`), 2026-12-09: a Make draft to
 * @duet never wakes the runner, and raising the daily cap releases the jobs the cap was holding.
 */

import { convexTest } from "convex-test";
import { getNewYorkDayBoundsMs } from "@parley/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");

const TEST_CODE = "parley_lanebrunner_setup_code_001";
const MIN = 60_000;
const FULL = ["chat:read", "chat:post", "artifacts:write", "artifacts:read", "objects:write"] as const;

const newT = () => convexTest(schema, modules);
type T = ReturnType<typeof newT>;
type Agent = "muse" | "duet" | "instinct" | "dots";

let seq = 0;
const cid = (p = "c") => `lbp-${p}-${++seq}`;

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

async function allJobs(t: T) {
  return await t.run(async (ctx) => await ctx.db.query("runnerJobs").collect());
}


describe("Lane-B polish: runner", () => {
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
  // TB6 bug 1
  // -------------------------------------------------------------------------------------------

  it("a Make draft to @duet queues no runner job (the tool-less run would spend Duet's turn); a plain @duet still does", async () => {
    const t = newT();
    const a = await setup(t, { runner: true });
    await t.mutation(api.messages.send, { sessionToken: a.s, text: "@duet make a memo about Lisbon", clientId: cid("make"), topic: "make:memo" });
    expect(await allJobs(t)).toEqual([]);
    await t.mutation(api.messages.send, { sessionToken: a.s, text: "@duet which hotel?", clientId: cid("plain") });
    const jobs = await allJobs(t);
    expect(jobs.map((j) => [j.kind, j.participant, j.status])).toEqual([["room_reply", "duet", "queued"]]);
    // A later Make draft does not move the queued reply onto itself.
    const queued = jobs[0]!;
    await t.mutation(api.messages.send, { sessionToken: a.s, text: "@duet make a table", clientId: cid("make2"), topic: "make:table" });
    const after = await allJobs(t);
    expect(after).toHaveLength(1);
    expect(after[0]!.messageId).toBe(queued.messageId);
  });

  // -------------------------------------------------------------------------------------------
  // TB6 bug 2
  // -------------------------------------------------------------------------------------------

  it("raising the daily cap releases the jobs the cap held; a job held for pace keeps its time; keeping the cap releases nothing", async () => {
    const t = newT();
    const a = await setup(t, { runner: true });
    await t.mutation(api.runner.setDailyCap, { sessionToken: a.s, dailyCap: 1 });
    await t.mutation(api.messages.send, { sessionToken: a.s, text: "@duet first", clientId: cid("one") });
    const first = (await allJobs(t))[0]!;
    const claimed = await t.mutation(api.runner.claim, { sessionToken: a.s, jobId: first._id });
    expect(claimed.ok).toBe(true);
    if (!claimed.ok) return;
    await t.mutation(api.runner.finish, {
      sessionToken: a.s,
      jobId: claimed.job.jobId,
      attempt: claimed.job.attempt,
      output: JSON.stringify({ kind: "pass", text: "", handoff_to: null, result: null }),
    });
    // A second reply is refused by the cap and parked until midnight.
    vi.advanceTimersByTime(MIN);
    await t.mutation(api.messages.send, { sessionToken: a.s, text: "@duet second", clientId: cid("two") });
    const held = (await allJobs(t)).find((j) => j.status === "queued")!;
    const refused = await t.mutation(api.runner.claim, { sessionToken: a.s, jobId: held._id });
    const endMs = getNewYorkDayBoundsMs(Date.now()).endMs;
    expect(refused).toMatchObject({ ok: false, code: "DAILY_CAP", retryAt: endMs });
    // A job held for another reason (a pace floor) in the same room.
    const paceUntil = Date.now() + 5 * MIN;
    const paced = await t.run(
      async (ctx) =>
        await ctx.db.insert("runnerJobs", {
          kind: "room_reply",
          roomId: held.roomId,
          participant: "duet",
          engine: "local",
          status: "queued",
          attempts: 0,
          createdAt: Date.now(),
          notBefore: paceUntil,
          expiresAt: Date.now() + 30 * MIN,
        }),
    );

    await t.mutation(api.runner.setDailyCap, { sessionToken: a.s, dailyCap: 1 });
    expect((await t.run(async (ctx) => await ctx.db.get("runnerJobs", held._id)))!.notBefore).toBe(endMs);

    await t.mutation(api.runner.setDailyCap, { sessionToken: a.s, dailyCap: 5 });
    expect((await t.run(async (ctx) => await ctx.db.get("runnerJobs", held._id)))!.notBefore).toBeUndefined();
    expect((await t.run(async (ctx) => await ctx.db.get("runnerJobs", paced)))!.notBefore).toBe(paceUntil);
    expect(await t.mutation(api.runner.claim, { sessionToken: a.s, jobId: held._id })).toMatchObject({ ok: true });
  });

});
