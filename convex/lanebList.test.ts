/**
 * Ownership: Lane-B polish tests, `list_artifacts` (`convex/lanebList.test.ts`), 2026-12-09: paging past a
 * long run of rows the agent may not see, with a sealed cursor that serves none of them.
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

const TEST_CODE = "parley_lanebliststu_setup_code_01";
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

async function mcp(t: T, tok: string, name: string, args: Record<string, unknown>) {
  const res = await t.fetch("/mcp", {
    method: "POST",
    headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const json = (await res.json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
  return { isError: json.result.isError, body: JSON.parse(json.result.content[0]!.text) as Body };
}


describe("Lane-B polish: list_artifacts", () => {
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
  // list_artifacts past a long run of hidden rows
  // -------------------------------------------------------------------------------------------

  async function hiddenRun(t: T, count: number) {
    const a = await setup(t);
    const duet = await a.tok("duet");
    const room = a.mainId;
    const hidden = await t.run(async (ctx) => {
      const ids: string[] = [];
      for (const [i, title] of ["Old doc one", "Old doc two"].entries()) {
        await ctx.db.insert("artifacts", { roomId: room, author: "duet", title, kind: "markdown", currentVersion: 1, createdAt: 1000 + i, updatedAt: 1000 + i });
      }
      for (let i = 0; i < count; i += 1) {
        const at = 10_000 + i;
        ids.push(
          await ctx.db.insert("artifacts", { roomId: room, author: "owner", title: `Private ${i}`, kind: "markdown", currentVersion: 1, ownerOnly: true, createdAt: at, updatedAt: at }),
        );
      }
      return ids;
    });
    return { a, duet, hidden };
  }

  it("list_artifacts pages past more than 200 hidden rows with an opaque cursor; no hidden row's id, title or time is ever served", async () => {
    const t = newT();
    const { duet, hidden } = await hiddenRun(t, 450);
    const titles: string[] = [];
    let cursor: string | null = null;
    const bodies: string[] = [];
    let calls = 0;
    for (; calls < 10; calls += 1) {
      const r = await rest(t, duet, "GET", `/v1/artifacts?limit=5${cursor !== null ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      expect(r.status, r.text).toBe(200);
      bodies.push(r.text);
      titles.push(...(r.json.artifacts as Body[]).map((x) => x.title as string));
      if (r.json.has_more !== true) break;
      expect(typeof r.json.next_cursor).toBe("string");
      cursor = r.json.next_cursor as string;
    }
    expect(titles).toEqual(["Old doc two", "Old doc one"]);
    expect(calls).toBeGreaterThanOrEqual(2);
    const joined = bodies.join("\n");
    for (const id of hidden) expect(joined).not.toContain(id);
    expect(joined).not.toContain("Private");
    expect(joined).not.toMatch(/\b1[0-9]{4}\b/);
  });

  it("a list cursor is bound to its agent, room and filters, and a damaged one is refused, over REST and MCP", async () => {
    const t = newT();
    const { a, duet } = await hiddenRun(t, 250);
    const first = await rest(t, duet, "GET", "/v1/artifacts?limit=5");
    expect(first.json.has_more).toBe(true);
    const cursor = first.json.next_cursor as string;
    const other = await a.tok("muse");
    expect((await rest(t, other, "GET", `/v1/artifacts?limit=5&cursor=${encodeURIComponent(cursor)}`)).status).toBe(422);
    expect((await rest(t, duet, "GET", `/v1/artifacts?limit=5&kind=markdown&cursor=${encodeURIComponent(cursor)}`)).status).toBe(422);
    const flipped = cursor.slice(0, -2) + (cursor.endsWith("AA") ? "BB" : "AA");
    expect((await rest(t, duet, "GET", `/v1/artifacts?limit=5&cursor=${encodeURIComponent(flipped)}`)).status).toBe(422);
    const viaMcp = await mcp(t, duet, "list_artifacts", { limit: 5, cursor });
    expect(viaMcp.isError).toBe(false);
    expect(viaMcp.body.artifacts).toBeInstanceOf(Array);
    const both = await mcp(t, duet, "list_artifacts", { limit: 5, cursor, before: 5 });
    expect(both.isError).toBe(true);
  });

  it("with fewer than 200 hidden rows the old paging still works and no next_cursor is served", async () => {
    const t = newT();
    const { duet } = await hiddenRun(t, 20);
    const r = await rest(t, duet, "GET", "/v1/artifacts?limit=5");
    expect((r.json.artifacts as Body[]).map((x) => x.title)).toEqual(["Old doc two", "Old doc one"]);
    expect(r.json.has_more).toBe(false);
    expect(r.json.next_cursor ?? null).toBeNull();
  });
});
