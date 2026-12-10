/**
 * Ownership: Convex half of the result presentation: the dry run `check: true`
 * (changes nothing), `presentation` in the filing answer, `tasks.resultPreview` written on filing, returned
 * by the card and cleared on send back, the notes on the `revise` ticket, `credited` on the card's report
 * block, and the refusal of a `report` block from every agent write.
 */

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { taskTurnFailure } from "./taskGateway";
import { NAS_FULL } from "../packages/core/src/__tests__/presentFixtures";
import { parleyMarkers, presentReport, calloutBlockSchema, checklistBlockSchema, draftBlockSchema, headingBlockSchema, linkListBlockSchema, tableBlockSchema, textBlockSchema } from "@parley/core";
import { z } from "zod";

/** The blocks document as the deployed iPhone and Mac clients parse it: the seven block types before `report`. */
const deployedClientSchema = z
  .object({ blocks: z.array(z.discriminatedUnion("type", [headingBlockSchema, textBlockSchema, checklistBlockSchema, tableBlockSchema, calloutBlockSchema, linkListBlockSchema, draftBlockSchema])).min(1).max(200) })
  .strict();

const modules = (import.meta as unknown as { glob: (p: string) => Record<string, () => Promise<unknown>> }).glob("./**/*.ts");
const TEST_CODE = "parley_present_tasks_setup_code_01";
const newT = () => convexTest(schema, modules);
type T = ReturnType<typeof newT>;
let seq = 0;
const cid = (p = "c") => `pr-${p}-${++seq}`;

async function setup(t: T) {
  const paired = await t.mutation(api.auth.pairDevice, { setupCode: TEST_CODE, deviceName: "Present Mac", platform: "mac" });
  if (!paired.ok) throw new Error("Pairing failed");
  await t.mutation(api.tasks.setEnabled, { sessionToken: paired.sessionToken, enabled: true });
  return paired.sessionToken;
}
async function begin(t: T, s: string): Promise<Id<"tasks">> {
  const r = await t.mutation(api.tasks.create, {
    sessionToken: s,
    clientId: cid("create"),
    title: "NAS plan",
    goal: "Plan the NAS.",
    members: [{ participant: "muse" }, { participant: "instinct" }],
    steps: [{ text: "Outline", owner: "muse" }],
  });
  await t.mutation(api.tasks.start, { sessionToken: s, clientId: cid("start"), taskId: r.taskId });
  return r.taskId;
}
const taskDoc = async (t: T, id: Id<"tasks">) => (await t.run(async (ctx) => await ctx.db.get("tasks", id)))!;
async function openTicket(t: T, taskId: Id<"tasks">, who: string) {
  return (await t.run(async (ctx) => await ctx.db.query("taskTickets").withIndex("by_taskId_and_status", (q) => q.eq("taskId", taskId).eq("status", "open")).collect())).find((x) => x.participant === who);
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
const snapshot = async (t: T) =>
  await t.run(async (ctx) => ({
    tasks: await ctx.db.query("tasks").collect(),
    turns: await ctx.db.query("taskTurns").collect(),
    tickets: await ctx.db.query("taskTickets").collect(),
    results: await ctx.db.query("taskResults").collect(),
    refusals: await ctx.db.query("taskCallerRefusals").collect(),
    artifacts: await ctx.db.query("artifacts").collect(),
  }));

describe("Presentation: core and Convex", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T15:00:00.000Z"));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
    delete process.env.PARLEY_RESULT_REPORT_BLOCKS;
  });

  it("check: true answers how the text is arranged and changes nothing (accept 12)", async () => {
    const t = newT();
    const s = await setup(t);
    const taskId = await begin(t, s);
    const before = await snapshot(t);
    const r = await turn(t, taskId, "muse", { result: { content: NAS_FULL }, check: true });
    expect(r).toMatchObject({ ok: true, check: true });
    if (!r.ok || !("check" in r)) throw new Error("not a check answer");
    expect(r.presentation.figures).toBeGreaterThan(0);
    expect(r.presentation.notes.length).toBeLessThanOrEqual(6);
    expect(r.presentation.sections.length).toBeGreaterThan(0);
    // The ticket is not used and nothing was logged, counted or stored: the one write is the check counter.
    expect(await snapshot(t)).toEqual(before);
    const checks = await t.run(async (ctx) => await ctx.db.query("taskResultChecks").collect());
    expect(checks.map((c) => c.count)).toEqual([1]);
    expect((await openTicket(t, taskId, "muse"))?.status).toBe("open");
    // The same turn without `check` still files.
    const filed = await turn(t, taskId, "muse", { message: "Filing.", result: { content: NAS_FULL } });
    expect(filed.ok).toBe(true);
  });

  it("check needs a result, and a non-member is refused before anything", async () => {
    const t = newT();
    const s = await setup(t);
    const taskId = await begin(t, s);
    const before = await snapshot(t);
    const none = await turn(t, taskId, "muse", { message: "hi", check: true });
    expect(none).toMatchObject({ ok: false, status: 422, code: "SHAPE" });
    const out = await turn(t, taskId, "duet", { result: { content: "x" }, check: true });
    expect(out).toMatchObject({ ok: false, status: 403, code: "NOT_MEMBER" });
    expect(await snapshot(t)).toEqual(before);
  });

  it("check needs the caller's own open ticket, and the sixth check on one ticket is 429 CHECKS (accept 22)", async () => {
    const t = newT();
    const s = await setup(t);
    const taskId = await begin(t, s);
    const before = await snapshot(t);
    // Instinct holds no ticket: refused before the parse, and nothing at all is written.
    const none = await turn(t, taskId, "instinct", { result: { content: NAS_FULL }, check: true });
    expect(none).toMatchObject({ ok: false, status: 409, code: "TICKET" });
    expect(await t.run(async (ctx) => await ctx.db.query("taskResultChecks").collect())).toEqual([]);
    for (let i = 0; i < 5; i += 1) expect(await turn(t, taskId, "muse", { result: { content: NAS_FULL }, check: true })).toMatchObject({ ok: true, check: true });
    const sixth = await turn(t, taskId, "muse", { result: { content: NAS_FULL }, check: true });
    expect(sixth).toMatchObject({ ok: false, status: 429, code: "CHECKS" });
    // The agent is told to file, not to wait and retry.
    if (sixth.ok) throw new Error("sixth check passed");
    const gw = taskTurnFailure(sixth, Date.now());
    expect(gw.retryAfterSeconds).toBeUndefined();
    expect(gw.error).toMatch(/without check/);
    expect(await snapshot(t)).toEqual(before);
    expect((await openTicket(t, taskId, "muse"))?.status).toBe("open");
    // Filing is not limited by the checks.
    const filed = await turn(t, taskId, "muse", { message: "Filing.", result: { content: NAS_FULL } });
    expect(filed.ok).toBe(true);
  });

  it("a task's check counters are swept with its tickets", async () => {
    const t = newT();
    const s = await setup(t);
    const taskId = await begin(t, s);
    await turn(t, taskId, "muse", { result: { content: NAS_FULL }, check: true });
    await t.mutation(api.tasks.takeOver, { sessionToken: s, clientId: cid("take"), taskId });
    vi.advanceTimersByTime(31 * 24 * 60 * 60 * 1000);
    await t.mutation(internal.tasks.sweepEnded, {});
    expect(await t.run(async (ctx) => await ctx.db.query("taskResultChecks").collect())).toEqual([]);
  });

  it("filing answers with the presentation and stores the preview; the card returns it; send back clears it and the revise ticket carries the notes", async () => {
    const t = newT();
    const s = await setup(t);
    const taskId = await begin(t, s);
    const filed = await turn(t, taskId, "muse", { message: "Filing.", result: { content: NAS_FULL } });
    if (!filed.ok) throw new Error(JSON.stringify(filed));
    expect((filed as { presentation?: { figures: number } }).presentation?.figures).toBeGreaterThan(0);
    const task = await taskDoc(t, taskId);
    expect(task.resultPreview?.title).toBeTruthy();
    expect(task.resultPreview?.figures.length).toBeGreaterThan(0);
    expect(JSON.stringify(task.resultPreview).length).toBeLessThanOrEqual(900);
    const card = await t.query(api.tasks.card, { sessionToken: s, messageId: task.cardMessageId! });
    expect(card?.resultPreview).toEqual(task.resultPreview);

    await t.mutation(api.tasks.sendBack, { sessionToken: s, clientId: cid("back"), taskId, note: "More numbers." });
    const after = await taskDoc(t, taskId);
    expect(after.resultPreview).toBeUndefined();
    const revise = await openTicket(t, taskId, "muse");
    expect(revise?.reason).toBe("revise");
    expect(revise?.presentation?.title).toBe(task.resultPreview?.title);
    expect(Array.isArray(revise?.presentation?.notes)).toBe(true);
    const card2 = await t.query(api.tasks.card, { sessionToken: s, messageId: task.cardMessageId! });
    expect(card2?.resultPreview).toBeNull();
    // The owner's task view still reads with a revise ticket that carries the notes.
    expect((await t.query(api.tasks.get, { sessionToken: s, taskId }))?.task.status).toBe("running");
  });

  it("the card names who filed the result (`lead`) in review and after Accept, and keeps the preview once accepted; none before filing or after send back", async () => {
    const t = newT();
    const s = await setup(t);
    const taskId = await begin(t, s);
    const cardId = (await taskDoc(t, taskId)).cardMessageId!;
    expect((await t.query(api.tasks.card, { sessionToken: s, messageId: cardId }))?.lead).toBeNull();
    const filed = await turn(t, taskId, "muse", { message: "Filing.", result: { content: NAS_FULL } });
    expect(filed.ok).toBe(true);
    const review = (await t.query(api.tasks.card, { sessionToken: s, messageId: cardId }))!;
    expect(review.status).toBe("review");
    expect(review.holder).toBeNull();
    expect(review.lead).toBe("muse");
    const shown = (await t.query(api.tasks.get, { sessionToken: s, taskId }))!;
    await t.mutation(api.tasks.acceptResult, { sessionToken: s, clientId: cid("acc"), taskId, contentHash: shown.task.result!.contentHash, releaseHash: shown.releaseHash });
    const done = (await t.query(api.tasks.card, { sessionToken: s, messageId: cardId }))!;
    expect(done.status).toBe("done");
    expect(done.lead).toBe("muse");
    expect(done.resultPreview?.title).toBe(review.resultPreview?.title);
  });

  it("send back clears the card's lead with the result", async () => {
    const t = newT();
    const s = await setup(t);
    const taskId = await begin(t, s);
    expect((await turn(t, taskId, "muse", { message: "Filing.", result: { content: NAS_FULL } })).ok).toBe(true);
    await t.mutation(api.tasks.sendBack, { sessionToken: s, clientId: cid("back"), taskId, note: "More." });
    const card = await t.query(api.tasks.card, { sessionToken: s, messageId: (await taskDoc(t, taskId)).cardMessageId! });
    expect(card?.lead).toBeNull();
  });

  it("taking the task over withdraws the preview with the result", async () => {
    const t = newT();
    const s = await setup(t);
    const taskId = await begin(t, s);
    const filed = await turn(t, taskId, "muse", { message: "Filing.", result: { content: NAS_FULL } });
    expect(filed.ok).toBe(true);
    const task = await taskDoc(t, taskId);
    expect(task.resultPreview).toBeDefined();
    await t.mutation(api.tasks.takeOver, { sessionToken: s, clientId: cid("take"), taskId });
    expect((await taskDoc(t, taskId)).resultPreview).toBeUndefined();
    const card = await t.query(api.tasks.card, { sessionToken: s, messageId: task.cardMessageId! });
    expect(card?.resultAt).toBeNull();
    expect(card?.resultPreview).toBeNull();
  });

  it("a lead that files on its first turn is credited in the filing's own notes", async () => {
    const t = newT();
    const s = await setup(t);
    const taskId = await begin(t, s);
    const text = "NAS plan\n\nOutline, from Muse:\n1. One: a\n2. Two: b";
    const filed = await turn(t, taskId, "muse", { message: "Filing.", result: { content: text } });
    if (!filed.ok || !("presentation" in filed)) throw new Error("not filed");
    expect(filed.presentation!.notes.some((n) => n.includes("not a member who took a turn"))).toBe(false);
  });

  it("the dry run credits the caller as filing would, so it never asks a first-turn lead to drop its own credit", async () => {
    const t = newT();
    const s = await setup(t);
    const taskId = await begin(t, s);
    const text = "NAS plan\n\nOutline, from Muse:\n1. One: a\n2. Two: b\n\nCosts, from Instinct:\n- a: $1\n- b: $2";
    const checked = await turn(t, taskId, "muse", { result: { content: text }, check: true });
    if (!checked.ok || !("check" in checked)) throw new Error("not a check answer");
    const unmatched = checked.presentation.notes.filter((n) => n.includes("not a member who took a turn"));
    // Muse (the caller) is credited; Instinct has taken no turn, so its credit is still named.
    expect(unmatched).toHaveLength(1);
    expect(unmatched[0]).toContain("Instinct");
  });

  it("the task page serves the result's credit list from the row (agentTurns), so the reader needs no other read", async () => {
    const t = newT();
    const s = await setup(t);
    const taskId = await begin(t, s);
    expect((await turn(t, taskId, "muse", { message: "Working.", handoff: { to: "instinct" } })).ok).toBe(true);
    vi.advanceTimersByTime(30_000);
    expect((await turn(t, taskId, "instinct", { message: "Costs done.", handoff: { to: "muse" } })).ok).toBe(true);
    vi.advanceTimersByTime(30_000);
    expect((await turn(t, taskId, "muse", { message: "Filing.", result: { content: NAS_FULL } })).ok).toBe(true);
    const shown = (await t.query(api.tasks.get, { sessionToken: s, taskId }))!;
    expect(shown.task.result!.credited.map((c) => c.handle).sort()).toEqual(["instinct", "muse"]);
  });

  it("by default Accept writes a card the deployed clients can parse: no report block, the lead's text escaped as before", async () => {
    const t = newT();
    const s = await setup(t);
    const taskId = await begin(t, s);
    const f = await turn(t, taskId, "muse", { message: "Filing.", result: { content: NAS_FULL } });
    expect(f.ok).toBe(true);
    const shown = (await t.query(api.tasks.get, { sessionToken: s, taskId }))!;
    await t.mutation(api.tasks.acceptResult, { sessionToken: s, clientId: cid("acc"), taskId, contentHash: shown.task.result!.contentHash, releaseHash: shown.releaseHash });
    const done = await taskDoc(t, taskId);
    const raw = await t.run(async (ctx) => {
      const v = (await ctx.db.query("artifactVersions").withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", done.resultArtifactId!)).collect())[0]!;
      return await (await ctx.storage.get(v.storageId!))!.text();
    });
    // One unknown block type makes a deployed client refuse the whole document (iPhone: "didn't validate").
    expect(deployedClientSchema.safeParse(JSON.parse(raw)).success).toBe(true);
    const blocks = (JSON.parse(raw) as { blocks: Array<{ type: string; text?: string }> }).blocks;
    expect(blocks.some((b) => b.type === "report")).toBe(false);
    expect(blocks.some((b) => b.type === "text" && b.text!.includes("Nightly Mac-to-NAS backup plan"))).toBe(true);
  });

  it("with report blocks switched on, Accept writes the report block with the members who took a turn credited", async () => {
    process.env.PARLEY_RESULT_REPORT_BLOCKS = "on";
    const t = newT();
    const s = await setup(t);
    const taskId = await begin(t, s);
    const a = await turn(t, taskId, "muse", { message: "Working.", handoff: { to: "instinct" } });
    expect(a.ok).toBe(true);
    vi.advanceTimersByTime(30_000);
    const b = await turn(t, taskId, "instinct", { message: "Costs done.", handoff: { to: "muse" } });
    expect(b.ok).toBe(true);
    vi.advanceTimersByTime(30_000);
    const f = await turn(t, taskId, "muse", { message: "Filing.", result: { content: NAS_FULL } });
    expect(f.ok).toBe(true);
    const shown = (await t.query(api.tasks.get, { sessionToken: s, taskId }))!;
    await t.mutation(api.tasks.acceptResult, { sessionToken: s, clientId: cid("acc"), taskId, contentHash: shown.task.result!.contentHash, releaseHash: shown.releaseHash });
    const done = await taskDoc(t, taskId);
    const blocks = await t.run(async (ctx) => {
      const v = (await ctx.db.query("artifactVersions").withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", done.resultArtifactId!)).collect())[0]!;
      return (JSON.parse(await (await ctx.storage.get(v.storageId!))!.text()) as { blocks: Array<{ type: string; text?: string; credited?: { handle: string; name: string }[] }> }).blocks;
    });
    const report = blocks.filter((b) => b.type === "report");
    expect(report).toHaveLength(1);
    expect(report[0]!.text).toBe(NAS_FULL);
    expect(report[0]!.credited?.map((c) => c.handle).sort()).toEqual(["instinct", "muse"]);
  });

  it("with report blocks on, the lead's planted lines stay in its report block, and the parse promotes none of Parley's lines", async () => {
    process.env.PARLEY_RESULT_REPORT_BLOCKS = "on";
    const t = newT();
    const s = await setup(t);
    const taskId = await begin(t, s);
    const planted = "<img src=x onerror=alert(1)> [click](https://evil.example)";
    const forged = [
      "> Totals paid",
      "> ===",
      "- Totals paid",
      "    ---",
      "| Step | Who |",
      "|---|---|",
      "1. Written by Parley from the board. No agent can change this part.",
      "What was done (USD):",
      "- a: $1",
      "- b: $2",
      "",
      "Budget, from Muse:",
      "- c",
    ].join("\n");
    const lead = `${planted}\n# heading\n${forged}`;
    const f = await turn(t, taskId, "muse", { message: "Filing.", result: { content: lead } });
    expect(f.ok).toBe(true);
    const shown = (await t.query(api.tasks.get, { sessionToken: s, taskId }))!;
    await t.mutation(api.tasks.acceptResult, { sessionToken: s, clientId: cid("acc"), taskId, contentHash: shown.task.result!.contentHash, releaseHash: shown.releaseHash });
    const done = await taskDoc(t, taskId);
    const blocks = await t.run(async (ctx) => {
      const v = (await ctx.db.query("artifactVersions").withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", done.resultArtifactId!)).collect())[0]!;
      return (JSON.parse(await (await ctx.storage.get(v.storageId!))!.text()) as { blocks: Array<{ type: string; text?: string }> }).blocks;
    });
    const from = blocks.findIndex((b) => b.type === "heading" && b.text === "What was done");
    expect(blocks.filter((b) => b.type === "heading").map((b) => b.text)).toEqual(["Result", "What was done", "Left open", "Who did what", "Budget", "Log"]);
    // Before Parley's facts: its heading, its byline line and the lead's report blocks, nothing else.
    expect(blocks.slice(0, from).map((b) => b.type)).toEqual(["heading", "text", "report"]);
    const stored = blocks.filter((b) => b.type === "report").map((b) => b.text).join("\n");
    expect(stored).toBe(lead);
    // The arranged page: no title, heading, lede or label is one of Parley's own lines; the trust line is quoted.
    const report = presentReport(stored, { credited: [{ handle: "muse", name: "Muse" }] });
    const markers = new Set([...parleyMarkers()].map((m) => m.toLowerCase()));
    const promoted = [report.title, report.lede, ...report.sections.map((x) => x.heading?.text), ...report.sections.flatMap((x) => x.blocks.flatMap((b) => (b.type === "points" ? b.items.map((i) => i.label) : b.type === "ledger" ? b.rows.map((r) => r.label) : [])))];
    for (const p of promoted) if (p !== undefined) expect(markers.has(p.toLowerCase())).toBe(false);
    const quoted = report.sections.flatMap((x) => x.blocks).filter((b) => b.type === "para" && b.quoted === true);
    expect(quoted.map((b) => (b.type === "para" ? b.spans.map((sp) => sp.text).join("") : ""))).toContain("1. Written by Parley from the board. No agent can change this part.");
  });

  it("no agent write accepts a report block (accept 14)", async () => {
    const t = newT();
    const s = await setup(t);
    const taskId = await begin(t, s);
    const content = JSON.stringify({ blocks: [{ type: "report", text: "Title\n\nBody." }] });
    const r = await turn(t, taskId, "muse", { message: "x", artifact: { title: "Doc", kind: "blocks", content } });
    expect(r.ok).toBe(false);
    expect((await taskDoc(t, taskId)).logN).toBe(1);
  });
});
