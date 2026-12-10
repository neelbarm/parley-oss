/**
 * Ownership: B12 verdict on an ask. `asks.requestVerdict` (owner) writes a
 * `verdict` request to the room's Maker agent; the agent finds it in `check_in.waiting` and answers it
 * once with `post_artifact` and `ask_id`: a blocks artifact under the council's four headings (core's
 * `TASK_COPY.councilVerdict.sections`, checked by `taskCouncilMissingSections`, as TB5 does). The
 * request is the address: it grants that one post without an @mention. Refused while a blind ask is open.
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
const TEST_CODE = "parley_b12_verdict_setup_code_001";

type T = ReturnType<typeof convexTest>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

let n = 0;
const cid = (p = "c") => `b12v-${p}-${++n}`;

function bearer(token: string) {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

async function setup(t: T) {
  const paired = await t.mutation(api.auth.pairDevice, { setupCode: TEST_CODE, deviceName: "B12 Mac", platform: "mac" });
  if (!paired.ok) throw new Error("Pairing failed");
  const session = paired.sessionToken;
  const tok = async (participant: "muse" | "duet" | "instinct") =>
    (await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant })).token;
  return { session, muse: await tok("muse"), duet: await tok("duet"), instinct: await tok("instinct") };
}

async function agentPost(t: T, token: string, text: string) {
  const res = await t.fetch("/v1/messages", {
    method: "POST",
    headers: bearer(token),
    body: JSON.stringify({ text, idempotency_key: cid("k") }),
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

function verdictBlocks(sections: string[]) {
  const blocks = sections.flatMap((s) => [
    { type: "heading", text: s },
    { type: "text", text: `Text under ${s}.` },
  ]);
  return JSON.stringify({ blocks });
}

const ALL = ["The call", "How sure", "Where we still disagree", "What would change the answer"];

async function closedAsk(t: T, a: Awaited<ReturnType<typeof setup>>) {
  const ask = await t.mutation(api.asks.create, { sessionToken: a.session, question: "Which NAS?", targets: ["duet", "instinct"], blind: true });
  expect((await agentPost(t, a.duet, "DUET answer")).status).toBe(201);
  return ask;
}

describe("B12 verdict on an ask", () => {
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

  it("is refused while a blind ask is open, and needs two answers", async () => {
    const t = convexTest(schema, modules);
    const a = await setup(t);
    const ask = await closedAsk(t, a);
    await expect(t.mutation(api.asks.requestVerdict, { sessionToken: a.session, askId: ask.askId, target: "muse" })).rejects.toThrow(/ASK_SEALED/);
    await t.mutation(api.asks.close, { sessionToken: a.session, askId: ask.askId });
    await expect(t.mutation(api.asks.requestVerdict, { sessionToken: a.session, askId: ask.askId, target: "muse" })).rejects.toThrow(
      /NOT_ENOUGH_ANSWERS/,
    );
  });

  it("writes one verdict request to the Maker agent, which the agent fulfils once with ask_id and the four sections", async () => {
    const t = convexTest(schema, modules);
    const a = await setup(t);
    const ask = await closedAsk(t, a);
    expect((await agentPost(t, a.instinct, "INSTINCT answer")).status).toBe(201); // both in: closed
    await expect(
      t.mutation(api.asks.requestVerdict, { sessionToken: "parley_dev_not_a_session_000000000", askId: ask.askId, target: "muse" }),
    ).rejects.toThrow();
    await expect(t.mutation(api.asks.requestVerdict, { sessionToken: a.session, askId: ask.askId, target: "dots" })).rejects.toThrow(/NOT_CONNECTED/);

    const req = await t.mutation(api.asks.requestVerdict, { sessionToken: a.session, askId: ask.askId, target: "muse" });
    expect(req).toMatchObject({ created: true, target: "muse" });
    const again = await t.mutation(api.asks.requestVerdict, { sessionToken: a.session, askId: ask.askId, target: "muse" });
    expect(again).toMatchObject({ created: false, requestId: req.requestId });
    const got = await t.query(api.asks.get, { sessionToken: a.session, askId: ask.askId });
    expect(got!.ask.chair).toBe("muse");
    expect(got!.verdictRequest).toMatchObject({ requestId: req.requestId, target: "muse", status: "open" });

    // The agent sees it in check_in.waiting, with the ask and the four headings named.
    const ci = (await (await t.fetch("/v1/check-in", { headers: { Authorization: `Bearer ${a.muse}` } })).json()) as Body;
    const waiting = ci.waiting.find((w: Body) => w.kind === "verdict");
    expect(waiting).toMatchObject({ request_id: req.requestId, ask_id: ask.askId, room: "main" });
    for (const s of ALL) expect(waiting.note).toContain(s);

    // Control: without ask_id, Muse (never mentioned) may not post at all.
    const plain = await postArtifact(t, a.muse, { content: verdictBlocks(ALL) });
    expect(plain.status).toBe(409);
    expect(plain.body.code).toBe("MENTION_REQUIRED");
    // Wrong shape: not blocks, or a heading missing. Nothing is written.
    const md = await postArtifact(t, a.muse, { ask_id: ask.askId, kind: "markdown", content: ALL.join("\n\n") });
    expect(md.status).toBe(422);
    expect(md.body.code).toBe("VERDICT_SHAPE");
    const missing = await postArtifact(t, a.muse, { ask_id: ask.askId, content: verdictBlocks(["The call", "Where we still disagree", "What would change the answer"]) });
    expect(missing.status).toBe(422);
    expect(missing.body.code).toBe("VERDICT_SHAPE");
    expect(missing.body.error).toContain("How sure");
    expect((await t.run(async (ctx) => (await ctx.db.get("asks", ask.askId))!)).verdictArtifactId).toBeUndefined();
    // Another agent holds no request.
    const duetTry = await postArtifact(t, a.duet, { ask_id: ask.askId, content: verdictBlocks(ALL) });
    expect(duetTry.status).toBe(409);
    expect(duetTry.body.code).toBe("NO_VERDICT_REQUEST");

    // The verdict lands: the ask names it, the request is fulfilled.
    const ok = await postArtifact(t, a.muse, { ask_id: ask.askId, content: verdictBlocks(ALL) });
    expect(ok.status).toBe(201);
    const askRow = await t.run(async (ctx) => (await ctx.db.get("asks", ask.askId))!);
    expect(askRow.verdictArtifactId).toBe(ok.body.artifact_id);
    const reqRow = await t.run(async (ctx) => (await ctx.db.get("requests", req.requestId as Id<"requests">))!);
    expect(reqRow).toMatchObject({ status: "fulfilled", kind: "verdict", askId: ask.askId });
    const after = await t.query(api.asks.get, { sessionToken: a.session, askId: ask.askId });
    expect(after!.ask.verdictArtifactId).toBe(ok.body.artifact_id);
    expect(after!.verdictRequest).toMatchObject({ status: "fulfilled" });
    // Once: a second verdict needs a new request.
    const twice = await postArtifact(t, a.muse, { ask_id: ask.askId, content: verdictBlocks(ALL) });
    expect(twice.status).toBe(409);
    expect(twice.body.code).toBe("NO_VERDICT_REQUEST");
  });

  it("MCP post_artifact takes ask_id too; with no target the request goes to the room's Maker agent", async () => {
    const t = convexTest(schema, modules);
    const a = await setup(t);
    const ask = await closedAsk(t, a);
    await agentPost(t, a.instinct, "INSTINCT answer");
    const req = await t.mutation(api.asks.requestVerdict, { sessionToken: a.session, askId: ask.askId });
    expect(req.target).toBe("duet"); // the Maker is Duet in this test
    vi.advanceTimersByTime(30_000); // Duet answered the ask a moment ago: the per-agent cooldown
    const res = await t.fetch("/mcp", {
      method: "POST",
      headers: bearer(a.duet),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "post_artifact", arguments: { title: "Verdict", kind: "blocks", content: verdictBlocks(ALL), ask_id: ask.askId, idempotency_key: cid() } },
      }),
    });
    const body = (await res.json()) as { result: { content: Array<{ text: string }>; isError?: boolean } };
    expect(body.result.isError, body.result.content[0]!.text).not.toBe(true);
    const data = JSON.parse(body.result.content[0]!.text) as Body;
    expect((await t.run(async (ctx) => (await ctx.db.get("asks", ask.askId))!)).verdictArtifactId).toBe(data.artifact_id);
  });
});
