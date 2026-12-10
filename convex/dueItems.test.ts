/**
 * Ownership: B5 acceptance tests (`convex/dueItems.test.ts`): the owner's add / tick / dismiss /
 * accept, agent `file_items` over REST and MCP (keeper files directly, others suggest, scope, caps,
 * same-key updates, metering, reply modes, membership, hidden rules), the rundown grammar wired to
 * the keeper's `topic: "rundown"` post, roll-over at the New York day boundary across daylight
 * saving, the recorded 15-minute alert plan (nothing is sent), `today.get`, and the old brief cron
 * flag.
 */

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");
const TEST_CODE = "parley_b5_due_items_setup_code_1";
const MIN = 60_000;
const HOUR = 3_600_000;
// Wednesday 9 December 2026, 10:00 in New York (EST).
const WED_10AM = "2026-12-09T15:00:00.000Z";

type T = ReturnType<typeof convexTest>;
type Body = { code?: string; error?: string; [k: string]: unknown };
type Entry = { index: number; id: string; key?: string; action: string; status: string };
type FileBody = { mode: string; filed: Entry[]; suggested: Entry[]; refused: Array<{ index: number; code: string; reason: string }> };

function bearer(token: string) {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

async function rest(t: T, token: string, path: string, body: unknown) {
  const res = await t.fetch(path, { method: "POST", headers: bearer(token), body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as Body };
}

async function fileItems(t: T, token: string, items: unknown[], extra: Record<string, unknown> = {}) {
  const res = await rest(t, token, "/v1/today/items", { items, ...extra });
  return { status: res.status, body: res.body as unknown as FileBody & Body };
}

async function mcpCall(t: T, token: string, name: string, args: Record<string, unknown>) {
  const res = await t.fetch("/mcp", {
    method: "POST",
    headers: bearer(token),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const json = (await res.json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
  return { isError: json.result.isError, body: JSON.parse(json.result.content[0]!.text) as Body };
}

let seq = 0;
async function ownerSay(t: T, session: string, text: string, roomId?: Id<"rooms">) {
  seq += 1;
  return await t.mutation(api.messages.send, {
    sessionToken: session,
    ...(roomId ? { roomId } : {}),
    text,
    clientId: `b5-owner-${seq}`,
  });
}

async function agentPost(t: T, token: string, text: string, extra: Record<string, unknown> = {}) {
  seq += 1;
  return await rest(t, token, "/v1/messages", { text, idempotency_key: `b5-post-${seq}`, ...extra });
}

async function setup(t: T) {
  const paired = await t.mutation(api.auth.pairDevice, { setupCode: TEST_CODE, deviceName: "B5 Mac", platform: "mac" });
  if (!paired.ok) throw new Error("Pairing failed");
  const session = paired.sessionToken;
  // Default scopes: the keeper (instinct) relies on the implied scope; muse has none for today.
  const instinct = await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant: "instinct" });
  const muse = await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant: "muse" });
  const museToday = await t.mutation(api.admin.createAgentToken, {
    sessionToken: session,
    participant: "dots",
    scopes: ["chat:read", "chat:post", "today:write"],
  });
  const duet = await t.mutation(api.admin.createAgentToken, {
    sessionToken: session,
    participant: "duet",
    scopes: ["chat:read", "chat:post", "today:write"],
  });
  const main = await t.run(async (ctx) => (await ctx.db.query("rooms").collect()).find((r) => r.slug === "main"));
  return {
    session,
    instinct: instinct.token,
    muse: muse.token,
    dots: museToday.token,
    duet: duet.token,
    mainId: main?._id as Id<"rooms"> | undefined,
  };
}

/** convex-test keeps its transaction clock from going backwards: set the start time before pairing, then only move forward. */
async function startAt(t: T, at: string) {
  vi.setSystemTime(new Date(at));
  return await setup(t);
}

async function rows(t: T) {
  return await t.run(async (ctx) => await ctx.db.query("dueItems").collect());
}

async function today(t: T, session: string, dayKey?: string) {
  return await t.query(api.today.get, { sessionToken: session, ...(dayKey ? { dayKey } : {}) });
}

async function counts(t: T) {
  return await t.run(async (ctx) => ({
    messages: (await ctx.db.query("messages").collect()).length,
    mentions: (await ctx.db.query("messageMentions").collect()).length,
    actions: (await ctx.db.query("actions").collect()).length,
    scheduled: (await ctx.db.system.query("_scheduled_functions").collect()).length,
    postEvents: (await ctx.db.query("rateEvents").collect()).filter((e) => e.bucket === "post").length,
    readEvents: (await ctx.db.query("rateEvents").collect()).filter((e) => e.bucket === "read").length,
    dueItems: (await ctx.db.query("dueItems").collect()).length,
  }));
}

async function setKeeper(t: T, keeper: "instinct" | "muse" | "dots" | "duet") {
  await t.run(async (ctx) => {
    const settings = (await ctx.db.query("settings").collect())[0]!;
    await ctx.db.patch("settings", settings._id, { todayKeeper: keeper });
  });
}

/** convex-test stamps writes a millisecond or two after the faked clock. */
function near(actual: number | null | undefined, expected: number, slack = 10) {
  expect(actual).toBeGreaterThanOrEqual(expected);
  expect(actual).toBeLessThanOrEqual(expected + slack);
}

function item(n: number, extra: Record<string, unknown> = {}) {
  return { text: `Item ${n}`, key: `k${n}`, ...extra };
}

describe("B5 due items", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(WED_10AM));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
    delete process.env.ANTHROPIC_API_KEY;
    seq = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
  });

  describe("keeper files directly, others' items are suggested (scope rule)", () => {
    it("a keeper with default scopes files straight to open", async () => {
      const t = convexTest(schema, modules);
      const { instinct, session } = await setup(t);
      const res = await fileItems(t, instinct, [{ text: "Call the landlord", key: "landlord" }]);
      expect(res.status).toBe(201);
      expect(res.body.mode).toBe("keeper");
      expect(res.body.filed).toHaveLength(1);
      expect(res.body.suggested).toEqual([]);
      expect(res.body.filed[0]).toMatchObject({ index: 0, key: "landlord", action: "added", status: "open" });
      const stored = await rows(t);
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ status: "open", filedBy: "instinct", dayKey: "2026-12-09", kind: "todo", externalKey: "landlord" });
      const page = await today(t, session);
      expect(page.due.map((r) => r.text)).toEqual(["Call the landlord"]);
    });

    it("a non-keeper without the scope is refused 403 and stores nothing", async () => {
      const t = convexTest(schema, modules);
      const { muse } = await setup(t);
      const before = await counts(t);
      const res = await fileItems(t, muse, [{ text: "Sneaky" }]);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("FORBIDDEN");
      expect(String(res.body.error)).toMatch(/today:write/);
      expect((await rows(t)).length).toBe(0);
      expect((await counts(t)).dueItems).toBe(before.dueItems);
    });

    it("a non-keeper with today:write gets suggested rows that wait in Needs you", async () => {
      const t = convexTest(schema, modules);
      const { dots, session } = await setup(t);
      const res = await fileItems(t, dots, [{ text: "Book flights", key: "flights" }]);
      expect(res.status).toBe(201);
      expect(res.body.mode).toBe("suggest");
      expect(res.body.filed).toEqual([]);
      expect(res.body.suggested[0]).toMatchObject({ action: "added", status: "suggested" });
      const page = await today(t, session);
      expect(page.due).toEqual([]);
      expect(page.suggested.map((r) => r.text)).toEqual(["Book flights"]);
      expect(page.suggestedCount).toBe(1);
      expect(page.needs.count).toBe(1);
    });

    it("the keeper follows settings.todayKeeper, not a fixed name", async () => {
      const t = convexTest(schema, modules);
      const { instinct, duet } = await setup(t);
      await setKeeper(t, "duet");
      const asDuet = await fileItems(t, duet, [{ text: "Duet files" }]);
      expect(asDuet.body.mode).toBe("keeper");
      expect(asDuet.body.filed[0]!.status).toBe("open");
      // Instinct has default scopes and is no longer the keeper: no implied scope.
      const asInstinct = await fileItems(t, instinct, [{ text: "Instinct tries" }]);
      expect(asInstinct.status).toBe(403);
    });

    it("scope is checked before membership: no scope on a non-member is 403, not 404", async () => {
      const t = convexTest(schema, modules);
      const { muse } = await setup(t);
      const res = await fileItems(t, muse, [{ text: "x" }], { rundown_message_id: "k57abc" });
      expect(res.status).toBe(403);
    });

    it("an owner can accept or dismiss a suggestion; accepting opens it, dismissing hides it", async () => {
      const t = convexTest(schema, modules);
      const { dots, session } = await setup(t);
      const res = await fileItems(t, dots, [
        { text: "Accept me", key: "a" },
        { text: "Dismiss me", key: "b" },
      ]);
      const [a, b] = res.body.suggested.map((e) => e.id as Id<"dueItems">);
      const accepted = await t.mutation(api.dueItems.accept, { sessionToken: session, itemId: a! });
      expect(accepted.status).toBe("open");
      const dismissed = await t.mutation(api.dueItems.dismiss, { sessionToken: session, itemId: b! });
      expect(dismissed.status).toBe("dismissed");
      const page = await today(t, session);
      expect(page.due.map((r) => r.text)).toEqual(["Accept me"]);
      expect(page.suggested).toEqual([]);
      await expect(t.mutation(api.dueItems.accept, { sessionToken: session, itemId: b! })).rejects.toThrow(/suggestion/);
    });
  });

  describe("owner add, tick, dismiss", () => {
    it("adds a to-do filed by the owner, ticks it with doneAt, ticks back, and dismisses", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      const added = await t.mutation(api.dueItems.add, { sessionToken: session, text: "Buy stamps" });
      expect(added.status).toBe("open");
      const stored = (await rows(t))[0]!;
      expect(stored).toMatchObject({ filedBy: "owner", kind: "todo", dayKey: "2026-12-09", allDay: true });

      const ticked = await t.mutation(api.dueItems.tick, { sessionToken: session, itemId: added.id });
      expect(ticked.status).toBe("done");
      near(ticked.doneAt, Date.parse(WED_10AM));
      let page = await today(t, session);
      expect(page.due.map((r) => [r.text, r.status])).toEqual([["Buy stamps", "done"]]);
      expect(page.dueOpenCount).toBe(0);

      const back = await t.mutation(api.dueItems.tick, { sessionToken: session, itemId: added.id, done: false });
      expect(back.status).toBe("open");
      expect(back.doneAt).toBeNull();

      await t.mutation(api.dueItems.dismiss, { sessionToken: session, itemId: added.id });
      page = await today(t, session);
      expect(page.due).toEqual([]);
      await expect(t.mutation(api.dueItems.tick, { sessionToken: session, itemId: added.id })).rejects.toThrow(/dismissed/);
    });

    it("refuses bad owner input with a reason and needs a session", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      await expect(t.mutation(api.dueItems.add, { sessionToken: session, text: "   " })).rejects.toThrow(/empty/);
      await expect(t.mutation(api.dueItems.add, { sessionToken: session, text: "x", day: "2020-01-01" })).rejects.toThrow(/past/);
      await expect(t.mutation(api.dueItems.add, { sessionToken: "short", text: "x" })).rejects.toMatchObject({
        data: { code: "UNAUTHORIZED" },
      });
      await expect(t.query(api.today.get, { sessionToken: "short" })).rejects.toMatchObject({ data: { code: "UNAUTHORIZED" } });
      expect((await rows(t)).length).toBe(0);
    });

    it("owner adds are not held to the 30-open cap", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      for (let i = 0; i < 31; i += 1) {
        await t.mutation(api.dueItems.add, { sessionToken: session, text: `Mine ${i}` });
      }
      expect((await rows(t)).length).toBe(31);
    });
  });

  describe("caps", () => {
    it("refuses 13 items in one call with a readable 422 and stores nothing", async () => {
      const t = convexTest(schema, modules);
      const { instinct } = await setup(t);
      const res = await fileItems(t, instinct, Array.from({ length: 13 }, (_, i) => item(i)));
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("TOO_MANY_ITEMS");
      expect(String(res.body.error)).toMatch(/at most 12/i);
      expect((await rows(t)).length).toBe(0);
      const ok = await fileItems(t, instinct, Array.from({ length: 12 }, (_, i) => item(i)));
      expect(ok.status).toBe(201);
      expect(ok.body.filed).toHaveLength(12);
    });

    it("refuses an empty call and the MCP twin refuses 13 the same way", async () => {
      const t = convexTest(schema, modules);
      const { instinct } = await setup(t);
      expect((await fileItems(t, instinct, [])).status).toBe(422);
      const mcp = await mcpCall(t, instinct, "file_items", { items: Array.from({ length: 13 }, (_, i) => item(i)) });
      expect(mcp.isError).toBe(true);
      expect(mcp.body.code).toBe("TOO_MANY_ITEMS");
      expect((await rows(t)).length).toBe(0);
    });

    it("holds the keeper to 30 open items: past it a call is 409, a mixed call lists refusals", async () => {
      const t = convexTest(schema, modules);
      const { instinct, session } = await setup(t);
      // Fill to 28 open (the owner's own rows count too).
      for (let i = 0; i < 4; i += 1) await t.mutation(api.dueItems.add, { sessionToken: session, text: `Owner ${i}` });
      for (let batch = 0; batch < 2; batch += 1) {
        vi.advanceTimersByTime(2 * MIN);
        const res = await fileItems(t, instinct, Array.from({ length: 12 }, (_, i) => item(batch * 12 + i)));
        expect(res.status).toBe(201);
      }
      expect((await rows(t)).filter((r) => r.status === "open").length).toBe(28);
      vi.advanceTimersByTime(2 * MIN);
      const mixed = await fileItems(t, instinct, [item(100), item(101), item(102), { text: "x".repeat(200), key: "bad" }]);
      expect(mixed.status).toBe(201);
      expect(mixed.body.filed.map((e) => e.key)).toEqual(["k100", "k101"]);
      expect(mixed.body.refused.map((r) => [r.index, r.code])).toEqual([
        [2, "OPEN_CAP"],
        [3, "INVALID_ITEM"],
      ]);
      expect((await rows(t)).filter((r) => r.status === "open").length).toBe(30);
      vi.advanceTimersByTime(2 * MIN);
      const full = await fileItems(t, instinct, [item(200)]);
      expect(full.status).toBe(409);
      expect(full.body.code).toBe("OPEN_CAP");
      expect(String(full.body.error)).toMatch(/30 open/);
      expect((await rows(t)).length).toBe(30);
    });

    it("an update at 30 open still works and a tick frees room", async () => {
      const t = convexTest(schema, modules);
      const { instinct, session } = await setup(t);
      for (let batch = 0; batch < 3; batch += 1) {
        vi.advanceTimersByTime(2 * MIN);
        await fileItems(t, instinct, Array.from({ length: batch === 2 ? 6 : 12 }, (_, i) => item(batch * 12 + i)));
      }
      expect((await rows(t)).length).toBe(30);
      vi.advanceTimersByTime(2 * MIN);
      const update = await fileItems(t, instinct, [{ text: "Item 0, reworded", key: "k0" }]);
      expect(update.status).toBe(200);
      expect(update.body.filed[0]).toMatchObject({ action: "updated", status: "open" });
      expect((await rows(t)).length).toBe(30);
      vi.advanceTimersByTime(2 * MIN);
      expect((await fileItems(t, instinct, [item(500)])).status).toBe(409);
      const first = (await rows(t))[0]!;
      await t.mutation(api.dueItems.tick, { sessionToken: session, itemId: first._id });
      vi.advanceTimersByTime(2 * MIN);
      expect((await fileItems(t, instinct, [item(501)])).status).toBe(201);
    });

    it("a past deadline stops counting against the 30 open", async () => {
      const t = convexTest(schema, modules);
      const { instinct } = await setup(t);
      await t.run(async (ctx) => {
        for (let i = 0; i < 30; i += 1) {
          await ctx.db.insert("dueItems", {
            kind: "deadline",
            text: `Old ${i}`,
            dayKey: "2026-12-01",
            allDay: true,
            filedBy: "instinct",
            status: "open",
            createdAt: 1,
            updatedAt: 1,
          });
        }
      });
      const res = await fileItems(t, instinct, [item(1)]);
      expect(res.status).toBe(201);
    });

    it("stale deadlines and events never starve the cap count or hide today's rows", async () => {
      const t = convexTest(schema, modules);
      const { instinct, session } = await setup(t);
      await t.run(async (ctx) => {
        for (let i = 0; i < 310; i += 1) {
          await ctx.db.insert("dueItems", {
            kind: i % 2 === 0 ? "deadline" : "event",
            text: `Old ${i}`,
            dayKey: "2026-11-15",
            allDay: true,
            filedBy: "instinct",
            status: "open",
            createdAt: 1,
            updatedAt: 1,
          });
        }
      });
      // Today's page still shows today's row among 310 stale ones.
      await t.mutation(api.dueItems.add, { sessionToken: session, text: "Right now", kind: "deadline" });
      const page = await today(t, session);
      expect(page.due.map((r) => r.text)).toEqual(["Right now"]);
      // And the cap still counts live rows correctly: 29 more open to-dos make 30, the next is refused.
      await t.run(async (ctx) => {
        for (let i = 0; i < 29; i += 1) {
          await ctx.db.insert("dueItems", {
            kind: "todo",
            text: `Live ${i}`,
            dayKey: "2026-12-09",
            allDay: true,
            filedBy: "owner",
            status: "open",
            createdAt: 2,
            updatedAt: 2,
          });
        }
      });
      const res = await fileItems(t, instinct, [item(1)]);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("OPEN_CAP");
    });

    it("holds each non-keeper to 5 open suggestions; another agent is unaffected; whole-call refusal is 409", async () => {
      const t = convexTest(schema, modules);
      const { dots, duet, session } = await setup(t);
      const first = await fileItems(t, dots, Array.from({ length: 6 }, (_, i) => item(i)));
      expect(first.status).toBe(201);
      expect(first.body.suggested).toHaveLength(5);
      expect(first.body.refused).toEqual([expect.objectContaining({ index: 5, code: "SUGGESTION_CAP" })]);
      vi.advanceTimersByTime(2 * MIN);
      const again = await fileItems(t, dots, [item(50)]);
      expect(again.status).toBe(409);
      expect(again.body.code).toBe("SUGGESTION_CAP");
      const other = await fileItems(t, duet, [item(60)]);
      expect(other.status).toBe(201);
      // Dismissing one frees a slot.
      vi.advanceTimersByTime(2 * MIN);
      const mine = (await rows(t)).find((r) => r.filedBy === "dots")!;
      await t.mutation(api.dueItems.dismiss, { sessionToken: session, itemId: mine._id });
      expect((await fileItems(t, dots, [item(51)])).status).toBe(201);
    });
  });

  describe("the same key updates instead of adding", () => {
    it("re-filing a key changes the row (text, day, time) and keeps its id and creation time", async () => {
      const t = convexTest(schema, modules);
      const { instinct } = await setup(t);
      const a = await fileItems(t, instinct, [{ text: "Dentist", key: "dentist", day: "2026-12-11" }]);
      const id = a.body.filed[0]!.id;
      vi.advanceTimersByTime(2 * MIN);
      const b = await fileItems(t, instinct, [
        { text: "Dentist, moved", key: "dentist", day: "2026-12-12", due_at: "2026-12-12T09:00:00-05:00", note: "bring the card" },
      ]);
      expect(b.status).toBe(200);
      expect(b.body.filed[0]).toMatchObject({ id, action: "updated", status: "open" });
      const stored = await rows(t);
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ text: "Dentist, moved", dayKey: "2026-12-12", note: "bring the card", allDay: false });
      expect(stored[0]!.dueAt).toBe(Date.UTC(2026, 11, 12, 14, 0));
      expect(stored[0]!.createdAt).toBeLessThan(stored[0]!.updatedAt);
      // Clearing the note and time on a later update removes them.
      vi.advanceTimersByTime(2 * MIN);
      await fileItems(t, instinct, [{ text: "Dentist, moved", key: "dentist", day: "2026-12-12" }]);
      const cleared = (await rows(t))[0]!;
      expect(cleared.note).toBeUndefined();
      expect(cleared.dueAt).toBeUndefined();
      expect(cleared.allDay).toBe(true);
    });

    it("items with no key always add; keys are per agent; a duplicate key inside one call is one row", async () => {
      const t = convexTest(schema, modules);
      const { instinct, dots } = await setup(t);
      await fileItems(t, instinct, [{ text: "Keyless" }]);
      vi.advanceTimersByTime(2 * MIN);
      await fileItems(t, instinct, [{ text: "Keyless" }]);
      expect((await rows(t)).length).toBe(2);
      vi.advanceTimersByTime(2 * MIN);
      const dup = await fileItems(t, instinct, [
        { text: "First", key: "same" },
        { text: "Second", key: "same" },
      ]);
      expect(dup.body.filed.map((e) => e.action)).toEqual(["added", "updated"]);
      expect((await rows(t)).filter((r) => r.externalKey === "same").map((r) => r.text)).toEqual(["Second"]);
      // Another agent using the same key is its own row.
      vi.advanceTimersByTime(2 * MIN);
      await fileItems(t, dots, [{ text: "Dots has the same key", key: "same" }]);
      expect((await rows(t)).filter((r) => r.externalKey === "same")).toHaveLength(2);
    });

    it("never reopens or resurrects what the owner ticked or dismissed", async () => {
      const t = convexTest(schema, modules);
      const { instinct, session } = await setup(t);
      const res = await fileItems(t, instinct, [
        { text: "Ticked", key: "t" },
        { text: "Dismissed", key: "d" },
      ]);
      const [ticked, dismissed] = res.body.filed.map((e) => e.id as Id<"dueItems">);
      await t.mutation(api.dueItems.tick, { sessionToken: session, itemId: ticked! });
      await t.mutation(api.dueItems.dismiss, { sessionToken: session, itemId: dismissed! });
      vi.advanceTimersByTime(2 * MIN);
      const again = await fileItems(t, instinct, [
        { text: "Ticked, reworded", key: "t" },
        { text: "Dismissed, reworded", key: "d" },
      ]);
      expect(again.body.filed.map((e) => [e.action, e.status])).toEqual([
        ["kept", "done"],
        ["kept", "dismissed"],
      ]);
      const stored = await rows(t);
      expect(stored.map((r) => [r.text, r.status]).sort()).toEqual([
        ["Dismissed", "dismissed"],
        ["Ticked", "done"],
      ]);
    });

    it("a suggestion can be revised until the owner accepts it; after that the text the owner accepted stays", async () => {
      const t = convexTest(schema, modules);
      const { dots, session } = await setup(t);
      const a = await fileItems(t, dots, [{ text: "Draft", key: "s" }]);
      vi.advanceTimersByTime(2 * MIN);
      const b = await fileItems(t, dots, [{ text: "Draft v2", key: "s" }]);
      expect(b.body.suggested[0]).toMatchObject({ action: "updated", status: "suggested" });
      await t.mutation(api.dueItems.accept, { sessionToken: session, itemId: a.body.suggested[0]!.id as Id<"dueItems"> });
      vi.advanceTimersByTime(2 * MIN);
      const c = await fileItems(t, dots, [{ text: "Sneaky rewrite", key: "s" }]);
      expect(c.body.suggested[0]).toMatchObject({ action: "kept", status: "open" });
      expect((await rows(t))[0]!.text).toBe("Draft v2");
    });
  });

  describe("metering", () => {
    it("every call is one read, including an update and a refusal, and none is a post", async () => {
      const t = convexTest(schema, modules);
      const { instinct } = await setup(t);
      const before = await counts(t);
      await fileItems(t, instinct, [{ text: "A", key: "a" }]);
      await fileItems(t, instinct, [{ text: "A2", key: "a" }]); // update
      await fileItems(t, instinct, [{ text: "bad\nline" }]); // refused item (call still metered)
      await fileItems(t, instinct, Array.from({ length: 13 }, (_, i) => item(i))); // whole-call refusal
      const after = await counts(t);
      expect(after.readEvents - before.readEvents).toBe(4);
      expect(after.postEvents).toBe(before.postEvents);
      expect(after.messages).toBe(before.messages);
    });

    it("past the read limit the call is 429 and nothing is written", async () => {
      const t = convexTest(schema, modules);
      const { instinct } = await setup(t);
      for (let i = 0; i < 30; i += 1) await fileItems(t, instinct, [{ text: `n${i}`, key: `n${i % 3}` }]);
      const stored = (await rows(t)).length;
      const res = await fileItems(t, instinct, [{ text: "one too many", key: "extra" }]);
      expect(res.status).toBe(429);
      expect((await rows(t)).length).toBe(stored);
      vi.advanceTimersByTime(2 * MIN);
      expect((await fileItems(t, instinct, [{ text: "later", key: "later" }])).status).toBe(201);
    });
  });

  describe("reply modes, membership and hidden rules apply like other agent writes", () => {
    it("a muted keeper, a paused agent and a paused room are refused and write nothing", async () => {
      const t = convexTest(schema, modules);
      const { instinct, session, mainId } = await setup(t);
      await t.mutation(api.roomMembers.set, { sessionToken: session, participant: "instinct", replyMode: "muted" });
      const muted = await fileItems(t, instinct, [{ text: "x" }]);
      expect(muted.status).toBe(409);
      expect(muted.body.code).toBe("REPLY_MODE_MUTED");
      await t.mutation(api.roomMembers.set, { sessionToken: session, participant: "instinct", replyMode: "after_owner" });
      expect((await fileItems(t, instinct, [{ text: "ok now" }])).status).toBe(201);
      await t.mutation(api.admin.setAgentPaused, { sessionToken: session, participant: "instinct", paused: true });
      vi.advanceTimersByTime(2 * MIN);
      const paused = await fileItems(t, instinct, [{ text: "y" }]);
      expect(paused.body.code).toBe("PARTICIPANT_PAUSED");
      await t.mutation(api.admin.setAgentPaused, { sessionToken: session, participant: "instinct", paused: false });
      await t.mutation(api.admin.setRoomPaused, { sessionToken: session, roomId: mainId!, paused: true });
      vi.advanceTimersByTime(2 * MIN);
      const roomPaused = await fileItems(t, instinct, [{ text: "z" }]);
      expect(roomPaused.body.code).toBe("ROOM_PAUSED");
      expect((await rows(t)).length).toBe(1);
    });

    it("a keeper in `mentioned` or `after_owner` mode files: it is not a post and passes no mention gate", async () => {
      const t = convexTest(schema, modules);
      const { instinct, session } = await setup(t);
      for (const mode of ["mentioned", "after_owner"] as const) {
        await t.mutation(api.roomMembers.set, { sessionToken: session, participant: "instinct", replyMode: mode });
        vi.advanceTimersByTime(2 * MIN);
        const res = await fileItems(t, instinct, [{ text: `In ${mode}`, key: mode }]);
        expect(res.status).toBe(201);
      }
      const c = await counts(t);
      expect(c.messages).toBe(0);
      expect(c.postEvents).toBe(0);
      expect(c.mentions).toBe(0);
      expect(c.actions).toBe(0);
    });

    it("a keeper in `after_owner` mode posts a rundown after the owner spoke, then files against it", async () => {
      const t = convexTest(schema, modules);
      const { instinct, session } = await setup(t);
      await ownerSay(t, session, "Morning. Rundown please.");
      const posted = await agentPost(t, instinct, "Rundown for today. Busy one.", { topic: "rundown" });
      expect(posted.status).toBe(201);
      const message = (posted.body as unknown as { message: { id: string } }).message;
      const res = await fileItems(t, instinct, [{ text: "Call the landlord", key: "landlord", due_at: "2026-12-09T17:00:00-05:00" }], {
        rundown_message_id: message.id,
      });
      expect(res.status).toBe(201);
      const page = await today(t, session);
      expect(page.rundown?.messageId).toBe(message.id);
      expect(page.due.map((r) => r.text)).toEqual(["Call the landlord"]);
      expect((await rows(t))[0]!.sourceMessageId).toBe(message.id);
    });

    it("rundown_message_id: hidden, aside, foreign, other-room and unknown ids all read 404 and write nothing", async () => {
      const t = convexTest(schema, modules);
      const { instinct, muse, session } = await setup(t);
      await ownerSay(t, session, "Morning.");
      const mine = (await agentPost(t, instinct, "Rundown A", { topic: "rundown" })).body as unknown as { message: { id: string } };
      vi.advanceTimersByTime(HOUR);
      await ownerSay(t, session, "Again.");
      const mine2 = (await agentPost(t, instinct, "Rundown B")).body as unknown as { message: { id: string } };
      await ownerSay(t, session, "Muse next.");
      const theirs = (await agentPost(t, muse, "Muse note")).body as unknown as { message: { id: string } };
      // A room instinct is not in.
      const room = await t.mutation(api.rooms.create, { sessionToken: session, name: "Elsewhere", members: ["muse"] });
      await ownerSay(t, session, "Hello there", room.id);
      const elsewhere = await t.run(async (ctx) => (await ctx.db.query("messages").collect()).find((m) => m.roomId === room.id)!);

      await t.mutation(api.messages.hide, { sessionToken: session, messageId: mine.message.id as Id<"messages"> });
      await t.run(async (ctx) => ctx.db.patch("messages", mine2.message.id as Id<"messages">, { aside: true }));
      const probes = [mine.message.id, mine2.message.id, theirs.message.id, elsewhere._id, "not-an-id", "k57d1zzzzzzzzzzzzzzzzzzzzzzzzzzz"];
      for (const id of probes) {
        vi.advanceTimersByTime(MIN);
        const res = await fileItems(t, instinct, [{ text: "x", key: `p-${id.slice(0, 6)}` }], { rundown_message_id: id });
        expect(res.status, id).toBe(404);
        expect(res.body.code, id).toBe("NOT_FOUND");
      }
      expect((await rows(t)).length).toBe(0);
    });

    it("an agent removed from the rundown's room, or an archived room, is refused", async () => {
      const t = convexTest(schema, modules);
      const { instinct, session } = await setup(t);
      const room = await t.mutation(api.rooms.create, { sessionToken: session, name: "Plans", members: ["instinct", "muse"] });
      await ownerSay(t, session, "Go on", room.id);
      const posted = (await agentPost(t, instinct, "Rundown in plans", { room: room.slug })).body as unknown as { message: { id: string } };
      const ok = await fileItems(t, instinct, [{ text: "Fine", key: "f" }], { rundown_message_id: posted.message.id });
      expect(ok.status).toBe(201);
      await t.mutation(api.rooms.archive, { sessionToken: session, roomId: room.id });
      vi.advanceTimersByTime(MIN);
      const archived = await fileItems(t, instinct, [{ text: "Late", key: "l" }], { rundown_message_id: posted.message.id });
      expect(archived.status).toBe(409);
      expect(archived.body.code).toBe("ROOM_ARCHIVED");
    });

    it("a hidden rundown message is not what `today.get` shows", async () => {
      const t = convexTest(schema, modules);
      const { instinct, session } = await setup(t);
      await ownerSay(t, session, "Morning.");
      const posted = (await agentPost(t, instinct, "Hidden rundown", { topic: "rundown" })).body as unknown as { message: { id: string } };
      expect((await today(t, session)).rundown?.messageId).toBe(posted.message.id);
      await t.mutation(api.messages.hide, { sessionToken: session, messageId: posted.message.id as Id<"messages"> });
      expect((await today(t, session)).rundown).toBeNull();
    });
  });

  describe("rundown grammar wired to the keeper's rundown post", () => {
    const RUNDOWN = [
      "Good morning. Three things.",
      "- [ ] Call the landlord (by 17:00)",
      "- Fri: Dentist, leave by 8:05",
      "- Not a task, just a bullet",
      "- [x] Already done",
      "- [ ] Water the plants",
    ].join("\n");

    it("files only the lines that parse, as the keeper's open rows with a source message", async () => {
      const t = convexTest(schema, modules);
      const { instinct, session } = await setup(t);
      await ownerSay(t, session, "Rundown?");
      const posted = await agentPost(t, instinct, RUNDOWN, { topic: "rundown" });
      expect(posted.status).toBe(201);
      const stored = (await rows(t)).sort((a, b) => a.text.localeCompare(b.text));
      expect(stored.map((r) => [r.text, r.kind, r.dayKey, r.status, r.filedBy])).toEqual([
        ["Call the landlord", "todo", "2026-12-09", "open", "instinct"],
        ["Dentist", "event", "2026-12-11", "open", "instinct"],
        ["Water the plants", "todo", "2026-12-09", "open", "instinct"],
      ]);
      const landlord = stored.find((r) => r.text === "Call the landlord")!;
      expect(landlord.dueAt).toBe(Date.UTC(2026, 11, 9, 22, 0));
      expect(landlord.alertAt).toBe(Date.UTC(2026, 11, 9, 21, 45));
      expect(landlord.sourceMessageId).toBe((posted.body as unknown as { message: { id: string } }).message.id);
      expect(stored.find((r) => r.text === "Dentist")!.note).toBe("leave by 8:05");
      // The message itself is unchanged prose.
      const msg = await t.run(async (ctx) => (await ctx.db.query("messages").collect()).find((m) => m.author === "instinct")!);
      expect(msg.text).toBe(RUNDOWN);
    });

    it("re-posting the same rundown updates its rows instead of doubling them", async () => {
      const t = convexTest(schema, modules);
      const { instinct, session } = await setup(t);
      await ownerSay(t, session, "Rundown?");
      await agentPost(t, instinct, RUNDOWN, { topic: "rundown" });
      vi.advanceTimersByTime(HOUR);
      await ownerSay(t, session, "Again please");
      await agentPost(t, instinct, `${RUNDOWN}\n- [ ] One more`, { topic: "rundown" });
      expect((await rows(t)).length).toBe(4);
    });

    it("files nothing for a non-keeper's rundown, a keeper post with no rundown topic, or a rundown in another room", async () => {
      const t = convexTest(schema, modules);
      const { instinct, dots, session } = await setup(t);
      await ownerSay(t, session, "Hello");
      expect((await agentPost(t, dots, RUNDOWN, { topic: "rundown" })).status).toBe(201);
      vi.advanceTimersByTime(MIN);
      await ownerSay(t, session, "Again");
      expect((await agentPost(t, instinct, RUNDOWN)).status).toBe(201);
      vi.advanceTimersByTime(MIN);
      await ownerSay(t, session, "And again");
      expect((await agentPost(t, instinct, RUNDOWN, { topic: "weekly" })).status).toBe(201);
      const room = await t.mutation(api.rooms.create, { sessionToken: session, name: "Side", members: ["instinct"] });
      await ownerSay(t, session, "Side hello", room.id);
      vi.advanceTimersByTime(MIN);
      expect((await agentPost(t, instinct, RUNDOWN, { topic: "rundown", room: room.slug })).status).toBe(201);
      expect((await rows(t)).length).toBe(0);
    });

    it("a to-do the keeper restates tomorrow is the same item and keeps rolling over; a dated line still adds", async () => {
      const t = convexTest(schema, modules);
      const { instinct, session } = await setup(t);
      await ownerSay(t, session, "Rundown?");
      await agentPost(t, instinct, "- [ ] Call the landlord\n- Fri: Dentist", { topic: "rundown" });
      vi.setSystemTime(new Date("2026-12-10T15:00:00.000Z"));
      await ownerSay(t, session, "Tomorrow's?");
      await agentPost(t, instinct, "- [ ] Call the landlord\n- [ ] Fresh one\n- Fri: Dentist", { topic: "rundown" });
      const stored = await rows(t);
      expect(stored.filter((r) => r.text === "Call the landlord")).toHaveLength(1);
      expect(stored.filter((r) => r.text === "Dentist")).toHaveLength(1); // same day, same key
      expect(stored.length).toBe(3);
      const page = await today(t, session);
      expect(page.due.map((r) => [r.text, r.rolledOver])).toEqual([
        ["Call the landlord", true],
        ["Fresh one", false],
      ]);
    });

    it("a rundown with no parseable line, or one that hits a cap, still posts", async () => {
      const t = convexTest(schema, modules);
      const { instinct, session } = await setup(t);
      for (let i = 0; i < 30; i += 1) await t.mutation(api.dueItems.add, { sessionToken: session, text: `Owner ${i}` });
      await ownerSay(t, session, "Rundown?");
      const posted = await agentPost(t, instinct, RUNDOWN, { topic: "rundown" });
      expect(posted.status).toBe(201);
      expect((await rows(t)).length).toBe(30);
      vi.advanceTimersByTime(HOUR);
      await ownerSay(t, session, "More?");
      expect((await agentPost(t, instinct, "Just prose, nothing to file.", { topic: "rundown" })).status).toBe(201);
    });
  });

  describe("roll-over at the New York day boundary, across daylight saving", () => {

    it("fall back: a to-do filed on 1 November rolls into the 2nd at 00:00 New York, a deadline and an event do not", async () => {
      const t = convexTest(schema, modules);
      const { instinct, session } = await startAt(t, "2026-11-01T15:00:00.000Z");
      await fileItems(t, instinct, [
        { text: "A to-do", key: "todo" },
        { text: "A deadline", key: "deadline", kind: "deadline" },
        { text: "An event", key: "event", kind: "event" },
      ]);
      // 23:59 EST on 1 November (the 25-hour day) is still the 1st.
      vi.setSystemTime(new Date("2026-11-02T04:59:00.000Z"));
      let page = await today(t, session);
      expect(page.dayKey).toBe("2026-11-01");
      expect(page.due.map((r) => r.text).sort()).toEqual(["A deadline", "A to-do", "An event"]);
      // One minute later it is 2 November.
      vi.setSystemTime(new Date("2026-11-02T05:00:00.000Z"));
      page = await today(t, session);
      expect(page.dayKey).toBe("2026-11-02");
      expect(page.due.map((r) => [r.text, r.rolledOver])).toEqual([["A to-do", true]]);
    });

    it("spring forward: the same holds across the 23-hour day", async () => {
      const t = convexTest(schema, modules);
      const { instinct, session } = await startAt(t, "2026-03-07T15:00:00.000Z");
      await fileItems(t, instinct, [
        { text: "Spring to-do", key: "todo", day: "2026-03-08" },
        { text: "Spring deadline", key: "deadline", kind: "deadline", day: "2026-03-08" },
      ]);
      // On the 7th both are in This week, not Due today.
      let page = await today(t, session);
      expect([page.due.length, page.weekCount]).toEqual([0, 2]);
      vi.setSystemTime(new Date("2026-03-08T04:59:00.000Z")); // 23:59 EST on the 7th
      expect((await today(t, session)).due).toEqual([]);
      vi.setSystemTime(new Date("2026-03-08T05:00:00.000Z")); // 00:00 EST on the 8th
      expect((await today(t, session)).due).toHaveLength(2);
      vi.setSystemTime(new Date("2026-03-09T03:59:00.000Z")); // 23:59 EDT on the 8th
      expect((await today(t, session)).due).toHaveLength(2);
      vi.setSystemTime(new Date("2026-03-09T04:00:00.000Z")); // 00:00 EDT on the 9th
      page = await today(t, session);
      expect(page.dayKey).toBe("2026-03-09");
      expect(page.due.map((r) => [r.text, r.rolledOver])).toEqual([["Spring to-do", true]]);
    });

    it("a to-do keeps rolling day after day until the owner ticks it; a tick shows only on that day", async () => {
      const t = convexTest(schema, modules);
      const { instinct, session } = await setup(t);
      await fileItems(t, instinct, [{ text: "Sticky", key: "sticky" }]);
      vi.setSystemTime(new Date("2026-12-14T15:00:00.000Z"));
      let page = await today(t, session);
      expect(page.due.map((r) => [r.text, r.rolledOver])).toEqual([["Sticky", true]]);
      await t.mutation(api.dueItems.tick, { sessionToken: session, itemId: page.due[0]!.id as Id<"dueItems"> });
      page = await today(t, session);
      expect(page.due.map((r) => r.status)).toEqual(["done"]);
      vi.setSystemTime(new Date("2026-12-15T15:00:00.000Z"));
      expect((await today(t, session)).due).toEqual([]);
    });

    it("This week lists tomorrow through seven days out, at most six rows plus the full count", async () => {
      const t = convexTest(schema, modules);
      const { instinct, session } = await setup(t);
      const items = [];
      for (let d = 10; d <= 17; d += 1) items.push({ text: `Day ${d}`, key: `d${d}`, kind: "deadline", day: `2026-12-${d}` });
      await fileItems(t, instinct, items.slice(0, 8));
      vi.advanceTimersByTime(2 * MIN);
      await fileItems(t, instinct, [{ text: "Day 18", key: "d18", kind: "deadline", day: "2026-12-18" }]);
      const page = await today(t, session);
      expect(page.weekCount).toBe(7); // the 10th to the 16th; the 17th and 18th are beyond seven days
      expect(page.week.map((r) => r.text)).toEqual(["Day 10", "Day 11", "Day 12", "Day 13", "Day 14", "Day 15"]);
      expect(page.due).toEqual([]);
    });

    it("`today.get` takes the client's day within one day of the server's, and refuses others", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      expect((await today(t, session, "2026-12-10")).dayKey).toBe("2026-12-10");
      expect((await today(t, session, "2026-12-08")).dayKey).toBe("2026-12-08");
      await expect(today(t, session, "2026-12-12")).rejects.toThrow(/within one day/);
      await expect(today(t, session, "12/09/2026")).rejects.toThrow(/dayKey/);
    });

    it("a `day` that disagrees with `due_at` on the New York calendar is refused with a reason", async () => {
      const t = convexTest(schema, modules);
      const { instinct } = await setup(t);
      // 03:30Z on the 10th is 22:30 EST on the 9th.
      const res = await fileItems(t, instinct, [{ text: "Late call", day: "2026-12-10", due_at: "2026-12-10T03:30:00Z", key: "late" }]);
      // A call with no valid item is a whole-call 422 now (review #11), with the reason.
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("VALIDATION_ERROR");
      expect(String(res.body.error)).toMatch(/disagree/);
      expect((await rows(t)).length).toBe(0);
    });
  });

  describe("15-minute alert plan is recorded at file time and nothing is sent", () => {
    it("a timed open item records alertAt 15 minutes before; an untimed one records none", async () => {
      const t = convexTest(schema, modules);
      const { instinct } = await setup(t);
      const before = await counts(t);
      await fileItems(t, instinct, [
        { text: "Standup", key: "a", due_at: "2026-12-09T20:00:00Z" },
        { text: "No time", key: "b" },
      ]);
      const stored = await rows(t);
      const timed = stored.find((r) => r.externalKey === "a")!;
      expect(timed.alertAt).toBe(Date.UTC(2026, 11, 9, 19, 45));
      expect(timed.alertHeld).toBe(false);
      expect(stored.find((r) => r.externalKey === "b")!.alertAt).toBeUndefined();
      // No send path: no message, action, scheduled function or notification row.
      const after = await counts(t);
      expect(after.scheduled).toBe(before.scheduled);
      expect(after.messages).toBe(before.messages);
      expect(after.actions).toBe(before.actions);
    });

    it("under 15 minutes away is due now; past or no time has no plan", async () => {
      const t = convexTest(schema, modules);
      const { instinct } = await setup(t);
      const now = Date.parse(WED_10AM);
      await fileItems(t, instinct, [
        { text: "Soon", key: "soon", due_at: now + 5 * MIN },
        { text: "Already past", key: "past", due_at: now - 5 * MIN },
      ]);
      const stored = await rows(t);
      near(stored.find((r) => r.externalKey === "soon")!.alertAt, now);
      expect(stored.find((r) => r.externalKey === "past")!.alertAt).toBeUndefined();
    });

    it("an update that moves the time moves the plan; dropping the time drops it", async () => {
      const t = convexTest(schema, modules);
      const { instinct } = await setup(t);
      await fileItems(t, instinct, [{ text: "Call", key: "c", due_at: "2026-12-09T20:00:00Z" }]);
      vi.advanceTimersByTime(2 * MIN);
      await fileItems(t, instinct, [{ text: "Call", key: "c", due_at: "2026-12-09T22:00:00Z" }]);
      expect((await rows(t))[0]!.alertAt).toBe(Date.UTC(2026, 11, 9, 21, 45));
      vi.advanceTimersByTime(2 * MIN);
      await fileItems(t, instinct, [{ text: "Call", key: "c" }]);
      expect((await rows(t))[0]!.alertAt).toBeUndefined();
    });

    it("a suggestion has no plan until the owner accepts it; tick and dismiss clear it", async () => {
      const t = convexTest(schema, modules);
      const { dots, instinct, session } = await setup(t);
      const s = await fileItems(t, dots, [{ text: "Suggested", key: "s", due_at: "2026-12-09T20:00:00Z" }]);
      expect((await rows(t))[0]!.alertAt).toBeUndefined();
      await t.mutation(api.dueItems.accept, { sessionToken: session, itemId: s.body.suggested[0]!.id as Id<"dueItems"> });
      expect((await rows(t))[0]!.alertAt).toBe(Date.UTC(2026, 11, 9, 19, 45));
      await t.mutation(api.dueItems.tick, { sessionToken: session, itemId: s.body.suggested[0]!.id as Id<"dueItems"> });
      expect((await rows(t))[0]!.alertAt).toBeUndefined();
      // Un-tick restores it; dismiss clears it.
      await t.mutation(api.dueItems.tick, { sessionToken: session, itemId: s.body.suggested[0]!.id as Id<"dueItems">, done: false });
      expect((await rows(t))[0]!.alertAt).toBe(Date.UTC(2026, 11, 9, 19, 45));
      await t.mutation(api.dueItems.dismiss, { sessionToken: session, itemId: s.body.suggested[0]!.id as Id<"dueItems"> });
      expect((await rows(t))[0]!.alertAt).toBeUndefined();
      vi.advanceTimersByTime(2 * MIN);
      void instinct;
    });

    it("quiet hours hold an agent's alert; one the owner timed personally is not held", async () => {
      const t = convexTest(schema, modules);
      const { instinct, session } = await setup(t);
      vi.setSystemTime(new Date("2026-12-10T02:00:00.000Z")); // 21:00 EST on the 9th
      await fileItems(t, instinct, [{ text: "Late one", key: "late", due_at: "2026-12-10T04:00:00Z" }]); // 23:00, alert 22:45
      await t.mutation(api.dueItems.add, { sessionToken: session, text: "Mine late", dueAt: Date.UTC(2026, 11, 10, 4, 0) });
      const stored = await rows(t);
      expect(stored.find((r) => r.filedBy === "instinct")!.alertHeld).toBe(true);
      expect(stored.find((r) => r.filedBy === "owner")!.alertHeld).toBe(false);
    });

    it("the alert plan across the fall-back change uses real instants", async () => {
      const t = convexTest(schema, modules);
      const { instinct } = await startAt(t, "2026-11-01T04:30:00.000Z"); // 00:30 EDT on the 1st
      // 01:30 on the fall-back day is the first (EDT) 01:30 = 05:30Z.
      await fileItems(t, instinct, [{ text: "Odd hour", key: "odd", day: "2026-11-01", due_at: "2026-11-01T01:30:00-04:00" }]);
      expect((await rows(t))[0]!.alertAt).toBe(Date.UTC(2026, 10, 1, 5, 15));
    });
  });

  describe("today.get", () => {
    it("returns item text and notes as plain runs only, even for a URL, markdown or @", async () => {
      const t = convexTest(schema, modules);
      const { instinct, session } = await setup(t);
      const text = "Pay https://evil.example/pay **now** [x](http://a.b) @muse";
      await fileItems(t, instinct, [{ text, key: "link", note: "see www.evil.example" }]);
      const page = await today(t, session);
      const row = page.due[0]!;
      expect(row.text).toBe(text);
      expect(row.textRuns).toEqual([{ type: "plain", text }]);
      expect(row.noteRuns).toEqual([{ type: "plain", text: "see www.evil.example" }]);
      expect(JSON.stringify(page.due)).not.toMatch(/"(?:href|url|link|links|markdown|html|mentions)"/);
      // Filing it never made a mention or a message.
      expect((await counts(t)).mentions).toBe(0);
    });

    it("has a stable shape with empty desks and a needs count", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      const page = await today(t, session);
      expect(page).toMatchObject({
        dayKey: "2026-12-09",
        keeper: "instinct",
        rundown: null,
        due: [],
        dueOpenCount: 0,
        week: [],
        weekCount: 0,
        suggested: [],
        suggestedCount: 0,
        needs: { count: 0 },
      });
      expect(page.desks).toEqual([
        { key: "growth", keeper: null, roomId: null, planArtifactId: null, latest: null, summary: null },
        { key: "news", keeper: null, roomId: null, planArtifactId: null, latest: null, summary: null },
        { key: "jobs", keeper: null, roomId: null, planArtifactId: null, latest: null, summary: null },
      ]);
    });

    it("shows the keeper's latest rundown for this New York day, not an older day's or another agent's", async () => {
      const t = convexTest(schema, modules);
      const { instinct, dots, session } = await setup(t);
      await ownerSay(t, session, "Hi");
      await agentPost(t, instinct, "Yesterday's rundown", { topic: "rundown" });
      vi.setSystemTime(new Date("2026-12-10T15:00:00.000Z"));
      expect((await today(t, session)).rundown).toBeNull();
      await ownerSay(t, session, "Today's please");
      await agentPost(t, dots, "Dots pretends", { topic: "rundown" });
      expect((await today(t, session)).rundown).toBeNull();
      vi.advanceTimersByTime(MIN);
      const mine = await agentPost(t, instinct, "Today's rundown", { topic: "rundown" });
      const page = await today(t, session);
      expect(page.rundown?.text).toBe("Today's rundown");
      expect(page.rundown?.messageId).toBe((mine.body as unknown as { message: { id: string } }).message.id);
    });
  });

  describe("the old brief cron is switched off behind a flag (default: unchanged)", () => {
    const SIX_AM_EST = Date.UTC(2026, 11, 10, 11, 0);

    it("keeps today's behaviour when the flag is unset, stops at the flag, and resumes when it is cleared", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      // Unset: the cron reaches its first real check (no API key in tests) at a 06:00 slot.
      const unset = await t.action(internal.hostActions.runTodayCron, { nowMs: SIX_AM_EST });
      expect(unset).toMatchObject({ ran: false, reason: "missing_key", slotKey: "2026-12-10:06" });
      // Outside the schedule it is still the old answer.
      expect(await t.action(internal.hostActions.runTodayCron, { nowMs: SIX_AM_EST + 3 * HOUR })).toMatchObject({
        ran: false,
        reason: "outside_ny_schedule",
      });
      await t.mutation(api.admin.updateSettings, { sessionToken: session, todayBriefCronOff: true });
      const off = await t.action(internal.hostActions.runTodayCron, { nowMs: SIX_AM_EST });
      expect(off).toMatchObject({ ran: false, reason: "disabled_by_owner" });
      // Off even for a dry run, and it claims no slot and posts nothing.
      expect(await t.action(internal.hostActions.runTodayCron, { nowMs: SIX_AM_EST, dryRun: true })).toMatchObject({
        reason: "disabled_by_owner",
      });
      const state = await t.run(async (ctx) => ({
        messages: (await ctx.db.query("messages").collect()).length,
        slots: (await ctx.db.query("cronRuns").collect()).length,
      }));
      expect(state).toEqual({ messages: 0, slots: 0 });
      await t.mutation(api.admin.updateSettings, { sessionToken: session, todayBriefCronOff: false });
      expect(await t.action(internal.hostActions.runTodayCron, { nowMs: SIX_AM_EST })).toMatchObject({ reason: "missing_key" });
    });

    it("updateSettings without the flag leaves it as it was", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      await t.mutation(api.admin.updateSettings, { sessionToken: session, todayBriefCronOff: true });
      await t.mutation(api.admin.updateSettings, { sessionToken: session, hostEnabled: true });
      expect(await t.action(internal.hostActions.runTodayCron, { nowMs: SIX_AM_EST })).toMatchObject({ reason: "disabled_by_owner" });
    });
  });

  describe("MCP twin", () => {
    it("lists file_items and runs it with the same result as REST", async () => {
      const t = convexTest(schema, modules);
      const { instinct, dots, muse } = await setup(t);
      const list = await t.fetch("/mcp", {
        method: "POST",
        headers: bearer(instinct),
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      const tools = ((await list.json()) as { result: { tools: Array<{ name: string }> } }).result.tools.map((x) => x.name);
      expect(tools).toContain("file_items");

      const keeper = await mcpCall(t, instinct, "file_items", { items: [{ text: "Via MCP", key: "m" }] });
      expect(keeper.isError).toBe(false);
      expect(keeper.body).toMatchObject({ mode: "keeper", filed: [{ action: "added", status: "open", key: "m" }] });
      const other = await mcpCall(t, dots, "file_items", { items: [{ text: "Suggested via MCP", key: "m" }] });
      expect(other.body).toMatchObject({ mode: "suggest", suggested: [{ status: "suggested" }] });
      const bad = await mcpCall(t, instinct, "file_items", { items: [{ text: "x", surprise: true }] });
      expect(bad.isError).toBe(true);
      expect(bad.body.code).toBe("VALIDATION_ERROR");
      const noScope = await mcpCall(t, muse, "file_items", { items: [{ text: "x" }] });
      expect(noScope.isError).toBe(true);
      expect(noScope.body.code).toBe("FORBIDDEN");
    });
  });
});
