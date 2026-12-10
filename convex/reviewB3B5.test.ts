/**
 * Ownership: B3/B5 review fixes and lane-B follow-ups (`convex/reviewB3B5.test.ts`): Today's rundown
 * from one index and today's done rows by tick time (#10), `due_at` refusals before any write (#11),
 * accept tied to what the owner saw (#12), the open cap on key updates (#13), the keeper setter (#14),
 * This-week ticks and restated times (#15), a fresh signed URL per call (a), `today.summary` (b),
 * `artifacts.listAll` (c), and an agent fulfilling an `extract_due` request (g).
 */

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { ensureFileSigningSecret } from "./signedTokens";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");
const TEST_CODE = "parley_b3b5_review_setup_code_01";
const MIN = 60_000;
const HOUR = 3_600_000;
// Wednesday 9 December 2026, 10:00 in New York (EST).
const WED_10AM = "2026-12-09T15:00:00.000Z";

type T = ReturnType<typeof convexTest>;
type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function bearer(token: string) {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}
async function rest(t: T, token: string, path: string, body: unknown) {
  const res = await t.fetch(path, { method: "POST", headers: bearer(token), body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as Body };
}
async function getJson(t: T, token: string, path: string) {
  const res = await t.fetch(path, { method: "GET", headers: bearer(token) });
  return { status: res.status, body: (await res.json()) as Body };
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
  return await t.mutation(api.messages.send, { sessionToken: session, ...(roomId ? { roomId } : {}), text, clientId: `rv-${seq}` });
}

async function setup(t: T) {
  const paired = await t.mutation(api.auth.pairDevice, { setupCode: TEST_CODE, deviceName: "Review Mac", platform: "mac" });
  if (!paired.ok) throw new Error("Pairing failed");
  const session = paired.sessionToken;
  const tok = async (participant: "duet" | "muse" | "instinct" | "dots") =>
    (await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant })).token;
  const instinct = await tok("instinct");
  const duet = await tok("duet"); // default scopes: no today:write
  const muse = await tok("muse");
  const main = await t.run(async (ctx) => (await ctx.db.query("rooms").collect()).find((r) => r.slug === "main")!);
  return { session, instinct, duet, muse, mainId: main._id };
}

async function startAt(t: T, at: string) {
  vi.setSystemTime(new Date(at));
  return await setup(t);
}

/** A message inserted as an agent wrote it (bypasses the loop rules; tests the reads, not the post). */
async function insertMessage(
  t: T,
  roomId: Id<"rooms">,
  text: string,
  extra: { author?: "instinct" | "duet" | "muse" | "owner"; topic?: string } = {},
): Promise<Id<"messages">> {
  return await t.run(async (ctx) => {
    const room = (await ctx.db.get("rooms", roomId))!;
    const s = room.nextSeq;
    await ctx.db.patch("rooms", roomId, { nextSeq: s + 1 });
    const author = extra.author ?? "instinct";
    return await ctx.db.insert("messages", {
      roomId,
      seq: s,
      author,
      authorType: author === "owner" ? "human" : "agent",
      text,
      mentions: [],
      ...(extra.topic !== undefined ? { topic: extra.topic } : {}),
      via: "rest",
      hop: 0,
      createdAt: Date.now(),
    });
  });
}

async function rows(t: T) {
  return await t.run(async (ctx) => await ctx.db.query("dueItems").collect());
}
async function readEvents(t: T) {
  return await t.run(async (ctx) => (await ctx.db.query("rateEvents").collect()).filter((e) => e.bucket === "read").length);
}

describe("B3/B5 review fixes and follow-ups", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(WED_10AM));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
    delete process.env.ANTHROPIC_API_KEY;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
  });

  describe("#10 today.get reads", () => {
    it("finds the rundown behind 150 later Main messages, from one index", async () => {
      const t = convexTest(schema, modules);
      const { session, mainId } = await startAt(t, WED_10AM);
      const rundown = await insertMessage(t, mainId, "Morning. Two things today.", { topic: "rundown" });
      for (let i = 0; i < 150; i += 1) await insertMessage(t, mainId, `chatter ${i}`, { author: "duet" });
      const page = await t.query(api.today.get, { sessionToken: session });
      expect(page.rundown?.messageId).toBe(rundown);
      // Someone else's rundown-topic message and a hidden one are not the keeper's rundown.
      await insertMessage(t, mainId, "Not the keeper.", { author: "duet", topic: "rundown" });
      expect((await t.query(api.today.get, { sessionToken: session })).rundown?.messageId).toBe(rundown);
      await t.run(async (ctx) => ctx.db.patch("messages", rundown, { hiddenAt: Date.now() }));
      expect((await t.query(api.today.get, { sessionToken: session })).rundown).toBeNull();
    });

    it("an old to-do ticked today stays in Due today behind 150 newer-dated done rows", async () => {
      const t = convexTest(schema, modules);
      const { session } = await startAt(t, WED_10AM);
      const old = await t.mutation(api.dueItems.add, { sessionToken: session, text: "Old one" });
      await t.run(async (ctx) => {
        await ctx.db.patch("dueItems", old.id, { dayKey: "2026-11-01" });
        for (let i = 0; i < 150; i += 1) {
          await ctx.db.insert("dueItems", {
            kind: "todo",
            text: `Done ${i}`,
            dayKey: "2026-12-09",
            allDay: true,
            filedBy: "owner",
            status: "done",
            doneAt: Date.now() - 2 * 24 * HOUR, // ticked on an earlier day: not today's
            createdAt: Date.now(),
            updatedAt: Date.now(),
          });
        }
      });
      await t.mutation(api.dueItems.tick, { sessionToken: session, itemId: old.id });
      const page = await t.query(api.today.get, { sessionToken: session });
      expect(page.due.map((r) => r.text)).toContain("Old one");
      expect(page.due.find((r) => r.text === "Old one")?.status).toBe("done");
    });
  });

  describe("#11 due_at checks on the agent path", () => {
    it("a huge epoch and an impossible date are a 422 before any write, metered once, never a throw", async () => {
      const t = convexTest(schema, modules);
      const { instinct } = await startAt(t, WED_10AM);
      for (const due_at of [1e20, "2026-02-30T10:00:00Z"]) {
        const before = await readEvents(t);
        const res = await rest(t, instinct, "/v1/today/items", { items: [{ text: "Bad time", due_at, key: "bad" }] });
        expect(res.status).toBe(422);
        expect(res.body.code).toBe("VALIDATION_ERROR");
        expect(await readEvents(t)).toBe(before + 1);
        expect(await rows(t)).toHaveLength(0);
      }
      // One bad item among good ones is refused on its own; the rest land.
      const mixed = await rest(t, instinct, "/v1/today/items", {
        items: [{ text: "Fine", key: "ok" }, { text: "Bad", due_at: 1e20, key: "bad" }],
      });
      expect(mixed.status).toBe(201);
      expect(mixed.body.refused).toMatchObject([{ index: 1, code: "INVALID_ITEM" }]);
    });
  });

  describe("#12 accept is tied to what the owner saw", () => {
    it("refuses when the agent re-filed the suggestion since; accepts the version the owner saw", async () => {
      const t = convexTest(schema, modules);
      const { session } = await startAt(t, WED_10AM);
      const dots = (await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant: "dots", scopes: ["chat:read", "chat:post", "today:write"] })).token;
      await rest(t, dots, "/v1/today/items", { items: [{ text: "Renew passport", key: "pp" }] });
      const seen = (await t.query(api.today.get, { sessionToken: session })).suggested[0]!;
      expect(seen.text).toBe("Renew passport");
      vi.setSystemTime(new Date(Date.now() + MIN));
      await rest(t, dots, "/v1/today/items", { items: [{ text: "Pay the renewal fee", key: "pp" }] });
      await expect(
        t.mutation(api.dueItems.accept, { sessionToken: session, itemId: seen.id as Id<"dueItems">, expectedUpdatedAt: seen.updatedAt }),
      ).rejects.toThrow(/CHANGED|changed/);
      // The same words again change nothing, so what the owner saw is still current.
      const unchangedBefore = (await t.query(api.today.get, { sessionToken: session })).suggested[0]!;
      vi.setSystemTime(new Date(Date.now() + MIN));
      const same = await rest(t, dots, "/v1/today/items", { items: [{ text: "Pay the renewal fee", key: "pp" }] });
      expect(same.body.suggested[0]).toMatchObject({ action: "kept" });
      expect((await t.query(api.today.get, { sessionToken: session })).suggested[0]!.updatedAt).toBe(unchangedBefore.updatedAt);
      const fresh = (await t.query(api.today.get, { sessionToken: session })).suggested[0]!;
      const ok = await t.mutation(api.dueItems.accept, { sessionToken: session, itemId: fresh.id as Id<"dueItems">, expectedUpdatedAt: fresh.updatedAt });
      expect(ok.status).toBe("open");
    });
  });

  describe("#13 a key update that makes a row count again is held to the 30", () => {
    it("re-filing a past deadline's key with a future day at 30 open is refused", async () => {
      const t = convexTest(schema, modules);
      const { instinct } = await startAt(t, WED_10AM);
      await rest(t, instinct, "/v1/today/items", { items: [{ text: "Old deadline", kind: "deadline", day: "2026-12-09", key: "old" }] });
      // The deadline's day passes: it no longer counts.
      vi.setSystemTime(new Date(Date.parse(WED_10AM) + 24 * HOUR));
      for (let batch = 0; batch < 3; batch += 1) {
        const items = Array.from({ length: 10 }, (_, i) => ({ text: `Live ${batch}-${i}`, key: `l${batch}-${i}` }));
        expect((await rest(t, instinct, "/v1/today/items", { items })).status).toBe(201);
      }
      const res = await rest(t, instinct, "/v1/today/items", { items: [{ text: "Old deadline", kind: "deadline", day: "2026-12-12", key: "old" }] });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("OPEN_CAP");
      expect((await rows(t)).find((r) => r.externalKey === "old")?.dayKey).toBe("2026-12-09");
    });
  });

  describe("#14 the owner sets the Today keeper", () => {
    it("owner-only, an agent in Main, and Today follows it", async () => {
      const t = convexTest(schema, modules);
      const { session, mainId } = await startAt(t, WED_10AM);
      await expect(t.mutation(api.dueItems.setTodayKeeper, { sessionToken: "nope-not-a-session-000", agent: "muse" })).rejects.toThrow();
      await expect(
        // @ts-expect-error Host is not an agent handle.
        t.mutation(api.dueItems.setTodayKeeper, { sessionToken: session, agent: "host" }),
      ).rejects.toThrow();
      await t.mutation(api.rooms.update, { sessionToken: session, roomId: mainId, members: ["duet", "instinct", "dots"] });
      await expect(t.mutation(api.dueItems.setTodayKeeper, { sessionToken: session, agent: "muse" })).rejects.toThrow(/not in Main/);
      expect(await t.mutation(api.dueItems.setTodayKeeper, { sessionToken: session, agent: "duet" })).toEqual({ keeper: "duet" });
      expect((await t.query(api.today.get, { sessionToken: session })).keeper).toBe("duet");
    });
  });

  describe("#15 This-week ticks and restated times", () => {
    it("a This-week row ticked today stays in This week, at the bottom of its day, until tomorrow", async () => {
      const t = convexTest(schema, modules);
      const { session } = await startAt(t, WED_10AM);
      const a = await t.mutation(api.dueItems.add, { sessionToken: session, text: "Friday A", kind: "deadline", day: "2026-12-11" });
      await t.mutation(api.dueItems.add, { sessionToken: session, text: "Friday B", kind: "deadline", day: "2026-12-11" });
      await t.mutation(api.dueItems.tick, { sessionToken: session, itemId: a.id });
      let page = await t.query(api.today.get, { sessionToken: session });
      expect(page.week.map((r) => [r.text, r.status])).toEqual([
        ["Friday B", "open"],
        ["Friday A", "done"],
      ]);
      vi.setSystemTime(new Date(Date.parse(WED_10AM) + 24 * HOUR));
      page = await t.query(api.today.get, { sessionToken: session });
      expect(page.week.map((r) => r.text)).toEqual(["Friday B"]);
    });

    it("a restated to-do with a new time takes the new time and alert", async () => {
      const t = convexTest(schema, modules);
      const { session, instinct } = await startAt(t, WED_10AM);
      await ownerSay(t, session, "@instinct rundown please");
      const post = async (text: string) => {
        seq += 1;
        return await rest(t, instinct, "/v1/messages", { text, topic: "rundown", idempotency_key: `rv-rd-${seq}` });
      };
      expect((await post("- [ ] Call the landlord (by 17:00)")).status).toBe(201);
      const first = (await rows(t))[0]!;
      vi.setSystemTime(new Date(Date.now() + 30 * MIN));
      await ownerSay(t, session, "@instinct update");
      expect((await post("- [ ] Call the landlord (by 15:00)")).status).toBe(201);
      const all = await rows(t);
      expect(all).toHaveLength(1);
      expect(all[0]!.dueAt).toBe(Date.parse("2026-12-09T20:00:00.000Z"));
      expect(all[0]!.dueAt).not.toBe(first.dueAt);
      expect(all[0]!.alertAt).toBe(Date.parse("2026-12-09T19:45:00.000Z"));
    });
  });

  describe("(a) mintSignedUrl", () => {
    it("mints a new URL with a new expiry on every call, across the TTL; writes nothing", async () => {
      const t = convexTest(schema, modules);
      const { session, mainId } = await startAt(t, WED_10AM);
      const versionId = await t.run(async (ctx) => {
        await ensureFileSigningSecret(ctx);
        const storageId = await ctx.storage.store(new Blob(["%PDF-1.4 hello"], { type: "application/pdf" }));
        const artifactId = await ctx.db.insert("artifacts", {
          roomId: mainId,
          author: "owner",
          title: "Lease",
          kind: "pdf",
          currentVersion: 1,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        return await ctx.db.insert("artifactVersions", {
          artifactId,
          n: 1,
          kind: "pdf",
          title: "Lease",
          storageId,
          mime: "application/pdf",
          size: 14,
          sha256: "0".repeat(64),
          madeBy: "owner",
          createdAt: Date.now(),
        });
      });
      const exp = (url: string | null | undefined) => Number(url!.split("/").pop()!.split(".")[1]);
      const docsBefore = await t.run(async (ctx) => (await ctx.db.query("internalSecrets").collect()).length);
      const first = await t.mutation(api.artifacts.mintSignedUrl, { sessionToken: session, versionId });
      expect(exp(first!.signedUrl)).toBeGreaterThan(Date.now());
      vi.setSystemTime(new Date(Date.now() + 10 * MIN)); // past the 5 minute TTL
      const second = await t.mutation(api.artifacts.mintSignedUrl, { sessionToken: session, versionId });
      expect(second!.signedUrl).not.toBe(first!.signedUrl);
      expect(exp(second!.signedUrl)).toBeGreaterThan(Date.now());
      expect(exp(first!.signedUrl)).toBeLessThan(Date.now());
      // Same shape as the query it stands beside; the query still works.
      const viaQuery = await t.query(api.artifacts.getSignedUrl, { sessionToken: session, versionId });
      expect(Object.keys(second!).sort()).toEqual(Object.keys(viaQuery!).sort());
      expect(await t.run(async (ctx) => (await ctx.db.query("internalSecrets").collect()).length)).toBe(docsBefore);
      await expect(t.mutation(api.artifacts.mintSignedUrl, { sessionToken: "nope-not-a-session-000", versionId })).rejects.toThrow();
    });
  });

  describe("(b) today.summary", () => {
    it("counts and ids only, one subscription", async () => {
      const t = convexTest(schema, modules);
      const { session, mainId } = await startAt(t, WED_10AM);
      expect(await t.query(api.today.summary, { sessionToken: session })).toMatchObject({
        dayKey: "2026-12-09",
        keeper: "instinct",
        rundown: null,
        brief: null,
        due: { open: 0, done: 0 },
        weekCount: 0,
        suggestedCount: 0,
        needs: { count: 0 },
      });
      const rundown = await insertMessage(t, mainId, "Morning.", { topic: "rundown" });
      const a = await t.mutation(api.dueItems.add, { sessionToken: session, text: "A" });
      await t.mutation(api.dueItems.add, { sessionToken: session, text: "B" });
      await t.mutation(api.dueItems.add, { sessionToken: session, text: "Fri", kind: "event", day: "2026-12-11" });
      await t.mutation(api.dueItems.tick, { sessionToken: session, itemId: a.id });
      const briefId = await t.run(async (ctx) =>
        ctx.db.insert("artifacts", {
          roomId: mainId,
          author: "host",
          title: "Today",
          kind: "blocks",
          slug: "today",
          currentVersion: 3,
          ticks: { "t-1": true },
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }),
      );
      const s = await t.query(api.today.summary, { sessionToken: session });
      expect(s).toMatchObject({
        rundown: { messageId: rundown, seq: expect.any(Number) },
        brief: { id: briefId, version: 3, ticks: { "t-1": true } },
        due: { open: 1, done: 1 },
        weekCount: 1,
      });
      expect(JSON.stringify(s)).not.toContain("Morning.");
      await expect(t.query(api.today.summary, { sessionToken: "nope-not-a-session-000" })).rejects.toThrow();
    });
  });

  describe("(c) artifacts.listAll", () => {
    it("across rooms, newest change first, pinned and room name, paginated; archived rooms and hidden origins left out", async () => {
      const t = convexTest(schema, modules);
      const { session, mainId } = await startAt(t, WED_10AM);
      const plans = await t.mutation(api.rooms.create, { sessionToken: session, name: "Plans", members: ["duet"] });
      const old = await t.mutation(api.rooms.create, { sessionToken: session, name: "Old", members: ["duet"] });
      const hiddenOrigin = await insertMessage(t, mainId, "card", { author: "duet" });
      const ids = await t.run(async (ctx) => {
        const mk = async (roomId: Id<"rooms">, title: string, at: number, extra: Record<string, unknown> = {}) =>
          await ctx.db.insert("artifacts", {
            roomId,
            author: "duet",
            title,
            kind: "markdown",
            currentVersion: 1,
            createdAt: at,
            updatedAt: at,
            ...extra,
          });
        const base = Date.now();
        return {
          m1: await mk(mainId, "Main one", base - 5 * MIN),
          p1: await mk(plans.id, "Plans one", base - 4 * MIN, { author: "muse" }),
          o1: await mk(old.id, "Old one", base - 3 * MIN),
          h1: await mk(mainId, "Hidden origin", base - 2 * MIN, { originMessageId: hiddenOrigin }),
          p2: await mk(plans.id, "Plans two", base - 1 * MIN, { kind: "csv" }),
        };
      });
      await t.mutation(api.artifacts.pin, { sessionToken: session, roomId: plans.id, artifactId: ids.p1 });
      await t.mutation(api.rooms.archive, { sessionToken: session, roomId: old.id });
      await t.run(async (ctx) => ctx.db.patch("messages", hiddenOrigin, { hiddenAt: Date.now() }));

      const all = await t.query(api.artifacts.listAll, { sessionToken: session, limit: 50 });
      expect(all.page.map((a) => a.title)).toEqual(["Plans two", "Plans one", "Main one"]);
      expect(all.page.find((a) => a.title === "Plans one")).toMatchObject({ pinned: true, roomName: "Plans", roomSlug: plans.slug });
      const mainName = await t.run(async (ctx) => (await ctx.db.get("rooms", mainId))!.name);
      expect(all.page.find((a) => a.title === "Main one")).toMatchObject({ pinned: false, roomName: mainName });
      expect(all.isDone).toBe(true);

      // Paginated: two at a time, the cursor carries on.
      const p1 = await t.query(api.artifacts.listAll, { sessionToken: session, limit: 2 });
      expect(p1.isDone).toBe(false);
      const p2 = await t.query(api.artifacts.listAll, { sessionToken: session, limit: 2, cursor: p1.continueCursor });
      const p3 = p2.isDone ? null : await t.query(api.artifacts.listAll, { sessionToken: session, limit: 2, cursor: p2.continueCursor });
      const titles = [...p1.page, ...p2.page, ...(p3?.page ?? [])].map((a) => a.title);
      expect(titles).toEqual(["Plans two", "Plans one", "Main one"]);

      expect((await t.query(api.artifacts.listAll, { sessionToken: session, kind: "csv" })).page.map((a) => a.title)).toEqual(["Plans two"]);
      expect((await t.query(api.artifacts.listAll, { sessionToken: session, agent: "muse" })).page.map((a) => a.title)).toEqual(["Plans one"]);
      expect((await t.query(api.artifacts.listAll, { sessionToken: session, roomId: mainId })).page.map((a) => a.title)).toEqual(["Main one"]);
      await expect(t.query(api.artifacts.listAll, { sessionToken: "nope-not-a-session-000" })).rejects.toThrow();
    });
  });

  describe("(g) an agent fulfils an extract_due request for the keeper's rundown", () => {
    async function requestFor(t: T, session: string, mainId: Id<"rooms">) {
      const rundown = await insertMessage(t, mainId, "- [ ] Call the landlord\nDentist on Friday.", { topic: "rundown" });
      const res = await t.mutation(api.dueItems.pullFromRundown, { sessionToken: session, messageId: rundown });
      if (res.mode !== "request") throw new Error("expected the request path (no key)");
      return { rundown, requestId: res.requestId as string };
    }

    it("Duet with a default token files open rows for Instinct's rundown, once", async () => {
      const t = convexTest(schema, modules);
      const { session, duet, mainId } = await startAt(t, WED_10AM);
      const { rundown, requestId } = await requestFor(t, session, mainId);
      const waiting = (await getJson(t, duet, "/v1/check-in")).body.waiting as Body[];
      expect(waiting).toMatchObject([{ request_id: requestId, kind: "extract_due", message_id: rundown }]);

      // Without the request a default token is refused (no today:write).
      expect((await rest(t, duet, "/v1/today/items", { items: [{ text: "Call the landlord" }] })).status).toBe(403);

      const items = [
        { text: "Call the landlord", key: "agent-key-ignored" },
        { text: "Dentist", kind: "event", day: "2026-12-11" },
      ];
      const res = await rest(t, duet, "/v1/today/items", { items, request_id: requestId });
      expect(res.status).toBe(201);
      expect(res.body.mode).toBe("request");
      expect(res.body.filed).toHaveLength(2);
      const stored = await rows(t);
      expect(stored.map((r) => [r.text, r.status, r.filedBy, r.sourceMessageId])).toEqual([
        ["Call the landlord", "open", "duet", rundown],
        ["Dentist", "open", "duet", rundown],
      ]);
      // Keys are the server's, never the agent's.
      expect(stored.every((r) => r.externalKey?.startsWith("rd:"))).toBe(true);
      const req = await t.run(async (ctx) => ctx.db.get("requests", requestId as Id<"requests">));
      expect(req).toMatchObject({ status: "fulfilled", fulfilledAt: expect.any(Number) });
      expect((await getJson(t, duet, "/v1/check-in")).body.waiting).toEqual([]);

      // One use.
      vi.setSystemTime(new Date(Date.now() + MIN));
      const again = await mcpCall(t, duet, "file_items", { items: [{ text: "Another" }], request_id: requestId });
      expect(again.isError).toBe(true);
      expect(again.body.code).toBe("NOT_FOUND");
      expect(await rows(t)).toHaveLength(2);
    });

    it("unknown, someone else's and expired requests read as not found; nothing is written", async () => {
      const t = convexTest(schema, modules);
      const { session, duet, muse, mainId } = await startAt(t, WED_10AM);
      const { requestId } = await requestFor(t, session, mainId);
      const notMine = await rest(t, muse, "/v1/today/items", { items: [{ text: "X" }], request_id: requestId });
      expect(notMine.status).toBe(404);
      const unknown = await rest(t, duet, "/v1/today/items", { items: [{ text: "X" }], request_id: "not-an-id" });
      expect(unknown.status).toBe(404);
      vi.setSystemTime(new Date(Date.now() + 49 * HOUR));
      const expired = await rest(t, duet, "/v1/today/items", { items: [{ text: "X" }], request_id: requestId });
      expect(expired.status).toBe(404);
      expect(await rows(t)).toHaveLength(0);
    });

    it("a hidden rundown, a mismatched rundown_message_id and an all-invalid call leave the request open", async () => {
      const t = convexTest(schema, modules);
      const { session, duet, mainId } = await startAt(t, WED_10AM);
      const { rundown, requestId } = await requestFor(t, session, mainId);
      const other = await insertMessage(t, mainId, "other", { author: "duet" });
      expect((await rest(t, duet, "/v1/today/items", { items: [{ text: "X" }], request_id: requestId, rundown_message_id: other })).status).toBe(422);
      expect((await rest(t, duet, "/v1/today/items", { items: [{ text: "X", due_at: 1e20 }], request_id: requestId })).status).toBe(422);
      await t.run(async (ctx) => ctx.db.patch("messages", rundown, { hiddenAt: Date.now() }));
      expect((await rest(t, duet, "/v1/today/items", { items: [{ text: "X" }], request_id: requestId })).status).toBe(404);
      expect((await t.run(async (ctx) => ctx.db.get("requests", requestId as Id<"requests">)))?.status).toBe("open");
      expect(await rows(t)).toHaveLength(0);
    });

    it("never rewrites a row already on the page, and the 30-open cap holds", async () => {
      const t = convexTest(schema, modules);
      const { session, duet, instinct, mainId } = await startAt(t, WED_10AM);
      const { requestId } = await requestFor(t, session, mainId);
      for (let batch = 0; batch < 3; batch += 1) {
        const items = Array.from({ length: 10 }, (_, i) => ({ text: `Live ${batch}-${i}`, key: `l${batch}-${i}` }));
        expect((await rest(t, instinct, "/v1/today/items", { items })).status).toBe(201);
      }
      const capped = await rest(t, duet, "/v1/today/items", { items: [{ text: "Call the landlord" }], request_id: requestId });
      expect(capped.status).toBe(409);
      expect(capped.body.code).toBe("OPEN_CAP");
      expect((await t.run(async (ctx) => ctx.db.get("requests", requestId as Id<"requests">)))?.status).toBe("open");
    });
  });
});
