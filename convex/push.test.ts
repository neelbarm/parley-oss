/**
 * Ownership: B11 web push acceptance tests (`convex/push.ts`, `convex/pushPlan.ts`,
 * `convex/pushNode.ts`): subscribe is bound to the calling device
 * and refuses an endpoint outside the allowlist with a typed error; revoking a device deletes its
 * subscriptions; the sent payload carries names only unless previews are on; a 404 or 410 drops a
 * subscription at once and three consecutive failures drop it; Jobs, desk posts and the Jobs room
 * never push; quiet hours hold everything except a due item the owner timed personally; due items schedule a
 * push 15 minutes before and re-plan on edit, tick and dismiss; the rundown pushes once a day; a
 * question card pushes once; no public function's return type can carry a subscription (B11).
 */

import { convexTest } from "convex-test";
import { createDecipheriv, createECDH, createHmac, generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { planMessagePush, planNeedsPush } from "./pushPlan";
import { insertPendingAction } from "./room";
import { fileDueItems } from "./dueItems";
import schema from "./schema";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");

const TEST_CODE = "parley_b11_push_setup_code_00001";
const SECOND_SESSION = "parley_b11_second_device_session_FIXTURE";
const MIN = 60_000;
// Wednesday 9 December 2026, 12:00 in New York (EST).
const NOON = "2026-12-09T17:00:00.000Z";
const APPLE = "https://web.push.apple.com/QB11_FIXTURE_endpoint";

type T = ReturnType<typeof convexTest>;
type Body = { code?: string; error?: string; [k: string]: unknown };

// ---- the receiving browser: its keys, and a decrypter written independently of the sender ----

function makeBrowser() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = Buffer.from("b11-auth-FIXTURE"); // 16 bytes
  return {
    keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: auth.toString("base64url") },
    decrypt(body: Uint8Array): unknown {
      const buf = Buffer.from(body);
      const salt = buf.subarray(0, 16);
      const asPublic = buf.subarray(21, 21 + buf[20]!);
      const h = (k: Buffer, d: Buffer) => createHmac("sha256", k).update(d).digest();
      const prkKey = h(auth, ecdh.computeSecret(asPublic));
      const ikm = h(prkKey, Buffer.concat([Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), asPublic, Buffer.from([1])]));
      const prk = h(salt, ikm);
      const cek = h(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
      const nonce = h(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);
      const rec = buf.subarray(21 + buf[20]!);
      const d = createDecipheriv("aes-128-gcm", cek, nonce);
      d.setAuthTag(rec.subarray(rec.length - 16));
      const plain = Buffer.concat([d.update(rec.subarray(0, rec.length - 16)), d.final()]);
      return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString("utf8"));
    },
  };
}

// ---- the push service: records every request, answers from a queue (default 201) ----

type Sent = { url: string; headers: Record<string, string>; body: Uint8Array; redirect: string | undefined };
let sent: Sent[] = [];
let replies: number[] = [];

function stubPushService() {
  sent = [];
  replies = [];
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => (headers[key] = value));
    sent.push({ url: String(input), headers, body: new Uint8Array(init!.body as ArrayBuffer), redirect: init?.redirect });
    const status = replies.shift() ?? 201;
    if (status === 0) throw new Error(`connect ECONNREFUSED ${String(input)}`);
    return new Response(null, { status });
  });
}

function setVapid() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = privateKey.export({ format: "jwk" });
  process.env.PUSH_VAPID_PUBLIC = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, "base64url"), Buffer.from(jwk.y!, "base64url")]).toString("base64url");
  process.env.PUSH_VAPID_PRIVATE = jwk.d!;
  process.env.PUSH_VAPID_SUBJECT = "mailto:parley-FIXTURE@example.com";
}

function bearer(token: string) {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

async function rest(t: T, token: string, path: string, body: unknown) {
  const res = await t.fetch(path, { method: "POST", headers: bearer(token), body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as Body };
}

let seq = 0;
async function ownerSay(t: T, session: string, text: string, roomId?: Id<"rooms">) {
  seq += 1;
  return await t.mutation(api.messages.send, { sessionToken: session, ...(roomId ? { roomId } : {}), text, clientId: `b11-owner-${seq}` });
}

async function agentPost(t: T, token: string, text: string, extra: Record<string, unknown> = {}) {
  seq += 1;
  return await rest(t, token, "/v1/messages", { text, idempotency_key: `b11-post-${seq}`, ...extra });
}

/** Advances the clock (a scheduled `runAfter(0)` is stamped a millisecond on) and runs what came due. */
async function advance(t: T, ms = 1_000) {
  vi.advanceTimersByTime(ms);
  await t.finishInProgressScheduledFunctions();
}

async function pending(t: T) {
  return await t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect()).filter((s) => s.state.kind === "pending").map((s) => s.name),
  );
}

async function subs(t: T) {
  return await t.run(async (ctx) => await ctx.db.query("pushSubscriptions").collect());
}

async function setup(t: T) {
  const paired = await t.mutation(api.auth.pairDevice, { setupCode: TEST_CODE, deviceName: "B11 iPhone", platform: "ios" });
  if (!paired.ok) throw new Error("Pairing failed");
  const session = paired.sessionToken;
  const tok = async (participant: "instinct" | "muse" | "duet" | "dots") =>
    (await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant })).token;
  const main = await t.run(async (ctx) => (await ctx.db.query("rooms").collect()).find((r) => r.slug === "main"));
  return { session, muse: await tok("muse"), instinct: await tok("instinct"), duet: await tok("duet"), mainId: main!._id };
}

async function setup2(t: T) {
  const main = await t.run(async (ctx) => (await ctx.db.query("rooms").collect()).find((r) => r.slug === "main"));
  return { mainId: main!._id as string };
}

async function subscribe(t: T, session: string, browser = makeBrowser(), endpoint = APPLE) {
  await t.mutation(api.push.subscribe, { sessionToken: session, endpoint, keys: browser.keys });
  return browser;
}

describe("B11 web push", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOON));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
    delete process.env.ANTHROPIC_API_KEY;
    setVapid();
    stubPushService();
    seq = 0;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
    delete process.env.PUSH_VAPID_PUBLIC;
    delete process.env.PUSH_VAPID_PRIVATE;
    delete process.env.PUSH_VAPID_SUBJECT;
  });

  describe("subscribe, unsubscribe, status", () => {
    it("refuses an endpoint outside the allowlist with a typed error and stores nothing", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      for (const endpoint of [
        "https://example.com/push",
        "https://evilpush.apple.com/x",
        "https://web.push.apple.com.evil.com/x",
        "http://fcm.googleapis.com/x",
        "https://fcm.googleapis.com:444/x",
      ]) {
        await expect(
          t.mutation(api.push.subscribe, { sessionToken: session, endpoint, keys: makeBrowser().keys }),
          endpoint,
        ).rejects.toMatchObject({ data: { code: "PUSH_ENDPOINT_REFUSED" } });
      }
      expect(await subs(t)).toHaveLength(0);
      await expect(
        t.mutation(api.push.subscribe, { sessionToken: session, endpoint: APPLE, keys: { p256dh: "AAAA", auth: "BBBB" } }),
      ).rejects.toMatchObject({ data: { code: "VALIDATION_ERROR" } });
      expect(await subs(t)).toHaveLength(0);
    });

    it("binds the subscription to the calling device; status says only subscribed and previews", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      expect(await t.query(api.push.status, { sessionToken: session })).toEqual({ subscribed: false, previews: false });
      const res = await t.mutation(api.push.subscribe, { sessionToken: session, endpoint: APPLE, keys: makeBrowser().keys });
      expect(res).toEqual({ subscribed: true, previews: false });
      expect(await t.query(api.push.status, { sessionToken: session })).toEqual({ subscribed: true, previews: false });

      const now = Date.now();
      await t.run(async (ctx) => {
        const { sha256Hex } = await import("./validation");
        await ctx.db.insert("devices", { name: "Mac", platform: "mac", tokenHash: await sha256Hex(SECOND_SESSION), createdAt: now, lastSeenAt: now });
      });
      expect(await t.query(api.push.status, { sessionToken: SECOND_SESSION })).toEqual({ subscribed: false, previews: false });

      const rows = await subs(t);
      const phone = await t.run(async (ctx) => (await ctx.db.query("devices").collect()).find((d) => d.name === "B11 iPhone")!);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.deviceId).toBe(phone._id);
      expect(rows[0]!.failCount).toBe(0);

      // Subscribing again from the same device replaces its row instead of adding one.
      await subscribe(t, session, makeBrowser(), "https://fcm.googleapis.com/fcm/send/B11_FIXTURE");
      expect(await subs(t)).toHaveLength(1);

      expect(await t.mutation(api.push.unsubscribe, { sessionToken: session })).toEqual({ subscribed: false, previews: false });
      expect(await subs(t)).toHaveLength(0);
    });

    it("previews are off by default and switch with setPreviews", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      expect(await t.mutation(api.push.setPreviews, { sessionToken: session, previews: true })).toEqual({ subscribed: false, previews: true });
      expect((await t.query(api.push.status, { sessionToken: session })).previews).toBe(true);
    });

    it("revoking a device deletes its subscriptions", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      await subscribe(t, session);
      const phone = await t.run(async (ctx) => (await ctx.db.query("devices").collect())[0]!);
      expect(await t.mutation(api.auth.revokeDevice, { sessionToken: session, deviceId: phone._id })).toEqual({ revoked: true });
      expect(await subs(t)).toHaveLength(0);
    });

    it("publicKey returns the VAPID public key only", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      expect(await t.query(api.push.publicKey, { sessionToken: session })).toEqual({ publicKey: process.env.PUSH_VAPID_PUBLIC });
      delete process.env.PUSH_VAPID_PUBLIC;
      expect(await t.query(api.push.publicKey, { sessionToken: session })).toEqual({ publicKey: null });
    });

    it("quiet hours: default when unset, the owner's own when set, refused when malformed", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      expect(await t.query(api.push.quietHours, { sessionToken: session })).toEqual({ startMin: 1320, endMin: 420, isDefault: true });
      await t.mutation(api.push.setQuietHours, { sessionToken: session, quietHours: { startMin: 60, endMin: 120 } });
      expect(await t.query(api.push.quietHours, { sessionToken: session })).toEqual({ startMin: 60, endMin: 120, isDefault: false });
      await expect(
        t.mutation(api.push.setQuietHours, { sessionToken: session, quietHours: { startMin: 2000, endMin: 0 } }),
      ).rejects.toMatchObject({ data: { code: "VALIDATION_ERROR" } });
      await t.mutation(api.push.setQuietHours, { sessionToken: session, quietHours: null });
      expect((await t.query(api.push.quietHours, { sessionToken: session })).isDefault).toBe(true);
    });
  });

  describe("sending", () => {
    it("a mention of the owner pushes names only, encrypted, with VAPID, TTL 1 hour and normal urgency", async () => {
      const t = convexTest(schema, modules);
      const { session, muse } = await setup(t);
      const browser = await subscribe(t, session);
      await ownerSay(t, session, "Morning all");
      const res = await agentPost(t, muse, "@owner the launch code is 1234");
      expect(res.status).toBe(201);
      await advance(t);
      expect(sent).toHaveLength(1);
      const req = sent[0]!;
      expect(req.url).toBe(APPLE);
      expect(req.redirect).toBe("manual");
      expect(req.headers.ttl).toBe("3600");
      expect(req.headers.urgency).toBe("normal");
      expect(req.headers["content-encoding"]).toBe("aes128gcm");
      expect(req.headers.authorization).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/);
      const messageId = (res.body as unknown as { message: { id: string } }).message.id;
      const { mainId } = await setup2(t);
      // One sentence that says why, Main by its name in the app, and where a tap opens.
      expect(browser.decrypt(req.body)).toEqual({
        title: "Parley",
        body: "Muse mentioned you in Main",
        reason: "mention",
        roomId: mainId,
        messageId,
      });
      expect(Buffer.from(req.body).toString("latin1")).not.toContain("launch");
      const [row] = await subs(t);
      expect(row!.failCount).toBe(0);
      expect(row!.lastOkAt).toBeTypeOf("number");
    });

    it("a success does not rewrite a healthy subscription (every agent post reads that row)", async () => {
      const t = convexTest(schema, modules);
      const { session, muse } = await setup(t);
      await subscribe(t, session);
      await ownerSay(t, session, "Morning all");
      await agentPost(t, muse, "@owner one");
      await advance(t);
      const first = (await subs(t))[0]!;
      expect(first.lastOkAt).toBeTypeOf("number");
      await advance(t, 5 * MIN);
      await ownerSay(t, session, "Again");
      await agentPost(t, muse, "@owner two");
      await advance(t);
      expect(sent).toHaveLength(2);
      const second = (await subs(t))[0]!;
      expect(second.lastOkAt).toBe(first.lastOkAt);
      expect(second.failCount).toBe(0);
    });

    it("carries the message text only when previews are on", async () => {
      const t = convexTest(schema, modules);
      const { session, muse } = await setup(t);
      const browser = await subscribe(t, session);
      await t.mutation(api.push.setPreviews, { sessionToken: session, previews: true });
      await ownerSay(t, session, "Morning all");
      await agentPost(t, muse, "@owner the launch code is 1234");
      await advance(t);
      expect(browser.decrypt(sent[0]!.body)).toMatchObject({ title: "Parley", body: "Muse mentioned you in Main: @owner the launch code is 1234" });
    });

    it("an ordinary agent message, the owner's own message, and nothing subscribed schedule no push", async () => {
      const t = convexTest(schema, modules);
      const { session, muse } = await setup(t);
      await ownerSay(t, session, "Morning all");
      await agentPost(t, muse, "@owner nobody is listening");
      expect(await pending(t)).toEqual([]);
      await subscribe(t, session);
      await ownerSay(t, session, "@muse hello");
      await agentPost(t, muse, "Just chatting in the room");
      expect(await pending(t)).toEqual([]);
      await advance(t);
      expect(sent).toHaveLength(0);
    });

    it("the owner's own paste of an agent's words, and Host's notes on the owner's own send, push nothing", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      await subscribe(t, session);
      const said = await ownerSay(t, session, "What did Dots say?");
      await t.mutation(api.messages.postAsAgent, {
        sessionToken: session,
        participant: "dots",
        text: "@owner here is what I said",
        clientId: "b11-paste-1",
        replyTo: said.messageId,
      });
      await ownerSay(t, session, "@host are you there?");
      expect(await pending(t)).toEqual([]);
    });

    it("schedules nothing while the VAPID keys are not set", async () => {
      const t = convexTest(schema, modules);
      const { session, muse } = await setup(t);
      await subscribe(t, session);
      delete process.env.PUSH_VAPID_PRIVATE;
      await ownerSay(t, session, "Morning all");
      await agentPost(t, muse, "@owner hello");
      expect(await pending(t)).toEqual([]);
    });

    it("a 410 drops the subscription at once, and so does a 404", async () => {
      for (const status of [410, 404]) {
        const t = convexTest(schema, modules);
        const { session, muse } = await setup(t);
        await subscribe(t, session);
        replies = [status];
        await ownerSay(t, session, "Morning all");
        await agentPost(t, muse, "@owner hello");
        await advance(t);
        expect(await subs(t), String(status)).toHaveLength(0);
      }
    });

    it("three consecutive failures drop it; a success in between resets the count", async () => {
      const t = convexTest(schema, modules);
      const { session, muse } = await setup(t);
      await subscribe(t, session);
      const mention = async () => {
        await ownerSay(t, session, "Go on");
        expect((await agentPost(t, muse, "@owner ping")).status).toBe(201);
        await advance(t, 2 * MIN);
      };
      replies = [500, 0];
      await mention();
      await mention();
      expect((await subs(t))[0]!.failCount).toBe(2);
      replies = [201];
      await mention();
      expect((await subs(t))[0]!.failCount).toBe(0);
      replies = [503, 429, 413];
      await mention();
      await mention();
      expect((await subs(t))[0]!.failCount).toBe(2);
      await mention();
      expect(await subs(t)).toHaveLength(0);
    });

    it("re-checks the allowlist when sending and never logs the endpoint, keys or text", async () => {
      const t = convexTest(schema, modules);
      const { session, muse } = await setup(t);
      const browser = await subscribe(t, session);
      await t.run(async (ctx) => {
        const now = Date.now();
        const deviceId = (await ctx.db.query("devices").collect())[0]!._id;
        await ctx.db.insert("pushSubscriptions", { deviceId, endpoint: "https://example.com/planted", p256dh: browser.keys.p256dh, auth: browser.keys.auth, createdAt: now, failCount: 0 });
      });
      await t.mutation(api.push.setPreviews, { sessionToken: session, previews: true });
      const logged: string[] = [];
      for (const m of ["log", "warn", "error", "info", "debug"] as const) {
        vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logged.push(a.map(String).join(" ")));
      }
      replies = [0];
      await ownerSay(t, session, "Morning all");
      await agentPost(t, muse, "@owner secret-words-FIXTURE");
      await advance(t);
      expect(sent.map((s) => s.url)).toEqual([APPLE]);
      expect((await subs(t)).map((s) => s.endpoint)).toEqual([APPLE]);
      const all = logged.join("\n");
      for (const secret of ["web.push.apple.com", "example.com", browser.keys.p256dh, browser.keys.auth, "secret-words"]) {
        expect(all).not.toContain(secret);
      }
      vi.restoreAllMocks();
    });
  });

  describe("sendTest (WEB12)", () => {
    it("pushes one test alert to the calling device only, naming nothing but Parley", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      const browser = await subscribe(t, session);
      await t.run(async (ctx) => {
        const { sha256Hex } = await import("./validation");
        const now = Date.now();
        await ctx.db.insert("devices", { name: "Mac", platform: "mac", tokenHash: await sha256Hex(SECOND_SESSION), createdAt: now, lastSeenAt: now });
      });
      await subscribe(t, SECOND_SESSION, makeBrowser(), "https://web.push.apple.com/OTHER_FIXTURE");
      expect(await t.mutation(api.push.sendTest, { sessionToken: session })).toEqual({ sent: true });
      await advance(t);
      expect(sent).toHaveLength(1);
      expect(sent[0]!.url).toBe(APPLE);
      expect(browser.decrypt(sent[0]!.body)).toEqual({ title: "Parley", body: "Test alert: this is Parley checking this iPhone", reason: "test" });
    });

    it("is refused with no subscription, and once a minute per device", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      await expect(t.mutation(api.push.sendTest, { sessionToken: session })).rejects.toThrow(/NOT_SUBSCRIBED/);
      await subscribe(t, session);
      await t.mutation(api.push.sendTest, { sessionToken: session });
      await expect(t.mutation(api.push.sendTest, { sessionToken: session })).rejects.toThrow(/RATE_LIMITED/);
      await advance(t, 61_000);
      await expect(t.mutation(api.push.sendTest, { sessionToken: session })).resolves.toEqual({ sent: true });
    });

    it("is owner-only", async () => {
      const t = convexTest(schema, modules);
      await setup(t);
      await expect(t.mutation(api.push.sendTest, { sessionToken: "not-a-session" })).rejects.toThrow();
    });

    // WEB12 review: a re-subscribe that replaces the row keeps the limit. (Turning alerts off and on again starts fresh: accepted,
    // owner-only, and writing it to the device row would re-run every owner query.)
    it("re-subscribing with a new endpoint does not reset the one-a-minute limit", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      await subscribe(t, session);
      await t.mutation(api.push.sendTest, { sessionToken: session });
      await subscribe(t, session, makeBrowser(), "https://web.push.apple.com/NEW_FIXTURE");
      await expect(t.mutation(api.push.sendTest, { sessionToken: session })).rejects.toThrow(/RATE_LIMITED/);
    });

    // WEB12 review: a test that cannot be sent must not read as "sent" (the phone would then be marked as unreachable).
    it("is refused while the server has no VAPID keys, instead of answering sent", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      await subscribe(t, session);
      delete process.env.PUSH_VAPID_PRIVATE;
      await expect(t.mutation(api.push.sendTest, { sessionToken: session })).rejects.toThrow(/PUSH_NOT_CONFIGURED/);
    });
  });

  describe("what never pushes, and what pushes once", () => {
    it("Jobs and desk posts push nothing, and neither does an agent message in the Jobs desk's room", async () => {
      const t = convexTest(schema, modules);
      const { session, muse, instinct } = await setup(t);
      await subscribe(t, session);
      const room = await t.mutation(api.rooms.create, { sessionToken: session, name: "Jobs", members: ["muse", "instinct"] });
      await t.mutation(api.desks.setKeeper, { sessionToken: session, key: "jobs", keeper: "instinct", roomId: room.id });
      await t.mutation(api.desks.setKeeper, { sessionToken: session, key: "news", keeper: "muse" });
      const jobs = await rest(t, instinct, "/v1/desks/jobs", {
        sentence: "One new role.",
        listings: [{ role: "Engineer", company: "Acme", url: "https://acme.example/jobs/1" }],
      });
      expect(jobs.status).toBe(201);
      const news = await rest(t, muse, "/v1/desks/news", { items: [{ headline: "H", why: "W", url: "https://news.example.com/a" }] });
      expect(news.status).toBe(201);
      await ownerSay(t, session, "Anything new?", room.id);
      const msg = await agentPost(t, instinct, "@owner a great role, is this a question?", { room: room.slug });
      expect(msg.status).toBe(201);
      expect(await pending(t)).toEqual([]);
      await advance(t);
      expect(sent).toHaveLength(0);
    });

    it("the rundown pushes once a day", async () => {
      const t = convexTest(schema, modules);
      const { session, instinct } = await setup(t);
      await subscribe(t, session);
      await ownerSay(t, session, "Rundown please");
      expect((await agentPost(t, instinct, "Today:\n- [ ] Call the landlord", { topic: "rundown" })).status).toBe(201);
      await advance(t, 5 * MIN);
      await ownerSay(t, session, "Again please");
      expect((await agentPost(t, instinct, "Today, again:\n- [ ] Call the landlord", { topic: "rundown" })).status).toBe(201);
      await advance(t);
      expect(sent).toHaveLength(1);
    });

    it("a rundown tagged afterwards by file_items pushes once, and only once that day", async () => {
      const t = convexTest(schema, modules);
      const { session, instinct } = await setup(t);
      await subscribe(t, session);
      await ownerSay(t, session, "Rundown please");
      const posted = await agentPost(t, instinct, "Today is a busy one.");
      expect(posted.status).toBe(201);
      await advance(t, 2 * MIN);
      expect(sent).toHaveLength(0); // an untagged keeper post is an ordinary message
      const id = (posted.body as unknown as { message: { id: string } }).message.id;
      const filed = await rest(t, instinct, "/v1/today/items", { items: [{ text: "Call the landlord", key: "l1" }], rundown_message_id: id });
      expect(filed.status).toBe(201);
      await advance(t, 2 * MIN);
      expect(sent).toHaveLength(1);
      // Filing against it again, or a tagged rundown later the same day, sends nothing more.
      await rest(t, instinct, "/v1/today/items", { items: [{ text: "Book the dentist", key: "l2" }], rundown_message_id: id });
      await ownerSay(t, session, "And again");
      await agentPost(t, instinct, "Today, again:\n- [ ] Call the landlord", { topic: "rundown" });
      await advance(t, 2 * MIN);
      expect(sent).toHaveLength(1);
    });

    it("a keeper post that already pushed as a mention does not push again when tagged", async () => {
      const t = convexTest(schema, modules);
      const { session, instinct } = await setup(t);
      await subscribe(t, session);
      await ownerSay(t, session, "Rundown please");
      const posted = await agentPost(t, instinct, "@owner today is a busy one.");
      await advance(t, 2 * MIN);
      expect(sent).toHaveLength(1);
      const id = (posted.body as unknown as { message: { id: string } }).message.id;
      await rest(t, instinct, "/v1/today/items", { items: [{ text: "Call the landlord", key: "l1" }], rundown_message_id: id });
      await advance(t, 2 * MIN);
      expect(sent).toHaveLength(1);
    });

    it("a question card pushes once, not once as a message and again as a Needs-you row", async () => {
      const t = convexTest(schema, modules);
      const { session, muse } = await setup(t);
      await subscribe(t, session);
      await ownerSay(t, session, "Plan the trip");
      const res = await rest(t, muse, "/v1/questions", { question: "Thursday or Friday?", options: ["Thursday", "Friday"], idempotency_key: "b11-q-1" });
      expect(res.status).toBe(201);
      await advance(t);
      expect(sent).toHaveLength(1);
    });

    it("a new suggestion in Needs you pushes once per filing", async () => {
      const t = convexTest(schema, modules);
      const { session, muse } = await setup(t);
      await t.run(async (ctx) => {
        const tokens = await ctx.db.query("tokens").collect();
        for (const tok of tokens.filter((x) => x.participant === "muse")) await ctx.db.patch("tokens", tok._id, { scopes: [...tok.scopes, "today:write"] });
      });
      const browser = await subscribe(t, session);
      const res = await rest(t, muse, "/v1/today/items", { items: [{ text: "Renew passport", key: "p1" }, { text: "Book dentist", key: "p2" }] });
      expect(res.status).toBe(201);
      await advance(t);
      expect(sent).toHaveLength(1);
      expect(browser.decrypt(sent[0]!.body)).toMatchObject({ title: "Parley", body: "Muse needs your word in Main", reason: "needs" });
    });

    it("suggestions Host files on the owner's own \"Pull to-dos from this\" tap do not push", async () => {
      const t = convexTest(schema, modules);
      const { session, mainId } = await setup(t);
      await subscribe(t, session);
      await t.run(async (ctx) => {
        await fileDueItems(ctx, { agent: "host", keeper: false, items: [{ text: "Renew passport" }], now: Date.now(), sourceRoomId: mainId });
      });
      expect(await t.run(async (ctx) => (await ctx.db.query("dueItems").collect()).map((r) => r.status))).toEqual(["suggested"]);
      expect(await pending(t)).toEqual([]);
    });

    it("a Needs-you row from the Jobs desk's room never pushes (anything from Jobs)", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      await subscribe(t, session);
      const room = await t.mutation(api.rooms.create, { sessionToken: session, name: "Jobs", members: ["muse", "instinct"] });
      await t.mutation(api.desks.setKeeper, { sessionToken: session, key: "jobs", keeper: "instinct", roomId: room.id });
      await t.run(async (ctx) => {
        await planNeedsPush(ctx, { source: "action", agent: "muse", roomId: room.id as Id<"rooms">, now: Date.now() });
      });
      expect(await pending(t)).toEqual([]);
      await advance(t);
      expect(sent).toHaveLength(0);
    });

    it("an ordinary agent post reads nothing for push: the cheap checks come first", async () => {
      const reads: string[] = [];
      const ctx = {
        db: {
          query: (table: string) => {
            reads.push(table);
            throw new Error(`unexpected read of ${table}`);
          },
          get: (table: string) => {
            reads.push(table);
            throw new Error(`unexpected get of ${table}`);
          },
        },
      } as unknown as Parameters<typeof planMessagePush>[0];
      await planMessagePush(ctx, {
        room: { _id: "r1" } as unknown as Parameters<typeof planMessagePush>[1]["room"],
        messageId: "m1" as Id<"messages">,
        author: "muse",
        authorType: "agent",
        mentions: ["dots"],
        now: Date.now(),
      });
      expect(reads).toEqual([]);
    });
  });

  describe("quiet hours", () => {
    it("hold a mention at 23:00 New York and send it when they end at 07:00", async () => {
      vi.setSystemTime(new Date("2026-12-10T04:00:00.000Z")); // 23:00 EST
      const t = convexTest(schema, modules);
      const { session, muse } = await setup(t);
      const browser = await subscribe(t, session);
      await ownerSay(t, session, "Late one");
      await agentPost(t, muse, "@owner hello");
      expect(await pending(t)).toEqual(["push:releaseHeld"]);
      await advance(t, 7 * 60 * MIN); // 06:00: still quiet
      expect(sent).toHaveLength(0);
      await advance(t, 60 * MIN); // 07:00
      await advance(t); // the send the release scheduled
      expect(sent).toHaveLength(1);
      expect(browser.decrypt(sent[0]!.body)).toMatchObject({ body: "Muse mentioned you in Main", reason: "mention" });
      expect(await t.run(async (ctx) => await ctx.db.query("pushHeld").collect())).toEqual([]);
    });

    it("turning quiet hours off sends what they held now, not at 07:00", async () => {
      vi.setSystemTime(new Date("2026-12-10T04:00:00.000Z")); // 23:00 EST
      const t = convexTest(schema, modules);
      const { session, muse } = await setup(t);
      const browser = await subscribe(t, session);
      await ownerSay(t, session, "Late one");
      await agentPost(t, muse, "@owner hello");
      expect(sent).toHaveLength(0);
      await t.mutation(api.push.setQuietHours, { sessionToken: session, quietHours: { startMin: 0, endMin: 0 } });
      await advance(t);
      await advance(t);
      expect(sent).toHaveLength(1);
      expect(browser.decrypt(sent[0]!.body)).toMatchObject({ body: "Muse mentioned you in Main" });
    });

    it("several held alerts go out as one push when quiet hours end", async () => {
      vi.setSystemTime(new Date("2026-12-10T04:00:00.000Z")); // 23:00 EST
      const t = convexTest(schema, modules);
      const { session, muse, duet } = await setup(t);
      const browser = await subscribe(t, session);
      await ownerSay(t, session, "Late one");
      await agentPost(t, muse, "@owner hello");
      await advance(t, 30 * MIN);
      await ownerSay(t, session, "Another");
      await agentPost(t, duet, "@owner and me");
      expect(await pending(t)).toEqual(["push:releaseHeld"]);
      await advance(t, 8 * 60 * MIN);
      await advance(t);
      expect(sent).toHaveLength(1);
      expect(browser.decrypt(sent[0]!.body)).toEqual({ title: "Parley", body: "2 alerts came in during quiet hours", reason: "held" });
    });

    it("a held Needs-you row the owner dealt with before 07:00 is not sent; one still waiting is", async () => {
      vi.setSystemTime(new Date("2026-12-10T04:00:00.000Z")); // 23:00 EST
      const t = convexTest(schema, modules);
      const { session, mainId } = await setup(t);
      const browser = await subscribe(t, session);
      const room = await t.mutation(api.rooms.create, { sessionToken: session, name: "Trip", members: ["muse", "duet"] });
      const ids = await t.run(async (ctx) => {
        const ttlMs = 12 * 60 * MIN;
        const a = await insertPendingAction(ctx, { roomId: mainId, type: "ping_agent", payload: "{}", proposedBy: "muse", ttlMs });
        const b = await insertPendingAction(ctx, { roomId: room.id as Id<"rooms">, type: "ping_agent", payload: "{}", proposedBy: "duet", ttlMs });
        return { a, b };
      });
      expect(await t.run(async (ctx) => (await ctx.db.query("pushHeld").collect()).length)).toBe(2);
      await t.run(async (ctx) => await ctx.db.patch("actions", ids.b, { status: "dismissed", resolvedAt: Date.now() }));
      await advance(t, 8 * 60 * MIN);
      await advance(t);
      expect(sent).toHaveLength(1);
      expect(browser.decrypt(sent[0]!.body)).toEqual({ title: "Parley", body: "Muse needs your word in Main", reason: "needs", roomId: mainId });
      expect(ids.a).toBeDefined();
    });

    it("a held due alert whose time has passed by 07:00 is not sent late", async () => {
      vi.setSystemTime(new Date("2026-12-10T03:00:00.000Z")); // 22:00 EST
      const t = convexTest(schema, modules);
      const { session, instinct } = await setup(t);
      await subscribe(t, session);
      const dueAt = Date.parse("2026-12-10T04:00:00.000Z"); // 23:00, long gone at 07:00
      const filed = await rest(t, instinct, "/v1/today/items", { items: [{ text: "Agent's thing", key: "a1", due_at: dueAt }] });
      expect(filed.status).toBe(201);
      await advance(t, 45 * MIN); // the alert fires at 22:45 and is held
      expect(await pending(t)).toEqual(["push:releaseHeld"]);
      await advance(t, 9 * 60 * MIN);
      await advance(t);
      expect(sent).toHaveLength(0);
    });

    it("a rundown posted at 06:30 goes out at 07:00, and a second rundown that day does not push", async () => {
      vi.setSystemTime(new Date("2026-12-10T11:30:00.000Z")); // 06:30 EST
      const t = convexTest(schema, modules);
      const { session, instinct } = await setup(t);
      const browser = await subscribe(t, session);
      await ownerSay(t, session, "Rundown please");
      expect((await agentPost(t, instinct, "Today:\n- [ ] Call the landlord", { topic: "rundown" })).status).toBe(201);
      await advance(t, 30 * MIN);
      await advance(t);
      expect(sent).toHaveLength(1);
      expect(browser.decrypt(sent[0]!.body)).toMatchObject({ body: "Instinct's rundown is in", reason: "rundown" });
      await advance(t, 60 * MIN);
      await ownerSay(t, session, "Again please");
      expect((await agentPost(t, instinct, "Today, again:\n- [ ] Call the landlord", { topic: "rundown" })).status).toBe(201);
      await advance(t);
      expect(sent).toHaveLength(1);
    });

    it("let a due item the owner timed personally through, and hold one an agent timed", async () => {
      vi.setSystemTime(new Date("2026-12-10T03:00:00.000Z")); // 22:00 EST
      const t = convexTest(schema, modules);
      const { session, instinct } = await setup(t);
      const browser = await subscribe(t, session);
      const dueAt = Date.parse("2026-12-10T04:00:00.000Z"); // 23:00
      await t.mutation(api.dueItems.add, { sessionToken: session, text: "Take the pills", dueAt });
      const filed = await rest(t, instinct, "/v1/today/items", { items: [{ text: "Agent's thing", key: "a1", due_at: dueAt }] });
      expect(filed.status).toBe(201);
      await advance(t, 45 * MIN);
      await advance(t); // the send the fired alert scheduled
      // The owner's own went out; the agent's is held for 07:00 (and then dropped, since 23:00 has passed).
      expect(await pending(t)).toEqual(["push:releaseHeld"]);
      expect(sent).toHaveLength(1);
      expect(sent[0]!.headers.urgency).toBe("high");
      expect(browser.decrypt(sent[0]!.body)).toMatchObject({ title: "Parley", body: "A to-do is due at 11:00 PM", reason: "due" });
    });
  });

  describe("due items", () => {
    it("schedule a push 15 minutes before, cancel it when ticked or dismissed, and re-plan it when edited", async () => {
      const t = convexTest(schema, modules);
      const { session, instinct } = await setup(t);
      await subscribe(t, session);
      const dueAt = Date.parse("2026-12-09T19:00:00.000Z"); // 14:00
      const { id } = await t.mutation(api.dueItems.add, { sessionToken: session, text: "Call the bank", dueAt });
      const job = async () => await t.run(async (ctx) => {
        const row = (await ctx.db.get("dueItems", id))!;
        return row.alertJobId ? await ctx.db.system.get("_scheduled_functions", row.alertJobId) : null;
      });
      expect((await job())!.scheduledTime).toBe(dueAt - 15 * MIN);
      expect((await job())!.state.kind).toBe("pending");

      await t.mutation(api.dueItems.tick, { sessionToken: session, itemId: id });
      expect(await job()).toBeNull();
      expect(await pending(t)).toEqual([]);
      await t.mutation(api.dueItems.tick, { sessionToken: session, itemId: id, done: false });
      expect((await job())!.scheduledTime).toBe(dueAt - 15 * MIN);
      await t.mutation(api.dueItems.dismiss, { sessionToken: session, itemId: id });
      expect(await pending(t)).toEqual([]);

      // The keeper re-files its own item with a new time: one job, at the new time.
      const first = Date.parse("2026-12-09T20:00:00.000Z");
      const second = Date.parse("2026-12-09T21:00:00.000Z");
      await rest(t, instinct, "/v1/today/items", { items: [{ text: "Pick up the parcel", key: "parcel", due_at: first }] });
      await rest(t, instinct, "/v1/today/items", { items: [{ text: "Pick up the parcel", key: "parcel", due_at: second }] });
      const jobs = await t.run(async (ctx) =>
        (await ctx.db.system.query("_scheduled_functions").collect()).filter((s) => s.state.kind === "pending"),
      );
      expect(jobs.map((j) => j.scheduledTime)).toEqual([second - 15 * MIN]);

      await advance(t, second - Date.now());
      await advance(t); // the send the fired alert scheduled
      expect(sent).toHaveLength(1);
      expect(sent[0]!.headers.urgency).toBe("high");
    });

    it("a fired alert for an item that changed since sends nothing", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      await subscribe(t, session);
      const dueAt = Date.parse("2026-12-09T19:00:00.000Z");
      const { id } = await t.mutation(api.dueItems.add, { sessionToken: session, text: "Call the bank", dueAt });
      await t.mutation(internal.push.fireDueAlert, { itemId: id, alertAt: dueAt - 60 * MIN });
      // Nothing scheduled beyond the item's own (current) alert, and nothing sent.
      expect(await pending(t)).toEqual(["push:fireDueAlert"]);
      await advance(t);
      expect(sent).toHaveLength(0);
    });

    it("subscribing picks up items already filed", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      const dueAt = Date.parse("2026-12-09T19:00:00.000Z");
      await t.mutation(api.dueItems.add, { sessionToken: session, text: "Call the bank", dueAt });
      expect(await pending(t)).toEqual([]);
      await subscribe(t, session);
      expect(await pending(t)).toEqual(["push:fireDueAlert"]);
    });
  });
});

describe("B11 with a subscription present: existing paths still answer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOON));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
    delete process.env.ANTHROPIC_API_KEY;
    setVapid();
    stubPushService();
    seq = 0;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
    delete process.env.PUSH_VAPID_PUBLIC;
    delete process.env.PUSH_VAPID_PRIVATE;
    delete process.env.PUSH_VAPID_SUBJECT;
  });

  it("Today, Needs you, check_in, file_items and an agent artifact post all succeed while due rows carry a job", async () => {
    const t = convexTest(schema, modules);
    const { session, instinct, muse } = await setup(t);
    await subscribe(t, session);
    const dueAt = Date.parse("2026-12-09T19:00:00.000Z");
    const { id } = await t.mutation(api.dueItems.add, { sessionToken: session, text: "Call the bank", dueAt });
    const row = await t.run(async (ctx) => await ctx.db.get("dueItems", id));
    expect(row!.alertJobId).toBeDefined();
    expect(row!.alertJobAt).toBe(dueAt - 15 * MIN);

    const page = await t.query(api.today.get, { sessionToken: session });
    expect(page.due.map((r) => r.text)).toEqual(["Call the bank"]);
    expect(JSON.stringify(page)).not.toMatch(/alertJob/);
    const summary = await t.query(api.today.summary, { sessionToken: session });
    expect(summary.due.open).toBe(1);
    await t.query(api.needs.list, { sessionToken: session });
    await t.query(api.needs.count, { sessionToken: session });

    const checkIn = await t.fetch("/v1/check-in", { method: "GET", headers: { Authorization: `Bearer ${muse}` } });
    expect(checkIn.status).toBe(200);
    const filed = await rest(t, instinct, "/v1/today/items", { items: [{ text: "Pick up the parcel", key: "p", due_at: dueAt + 60 * MIN }] });
    expect(filed.status).toBe(201);

    await ownerSay(t, session, "Write it up");
    const art = await rest(t, muse, "/v1/artifacts", {
      title: "Notes",
      kind: "markdown",
      content: "# Notes\n\nHello.",
      idempotency_key: "b11-art-1",
    });
    expect(art.status).toBe(201);
    await advance(t);
    expect(await subs(t)).toHaveLength(1);
  });
});

describe("no public function can return a subscription", () => {
  type Json = { type: string; [k: string]: unknown };
  const FORBIDDEN_FIELDS = new Set(["endpoint", "p256dh", "keys", "pushSubscriptions", "subscriptions"]);

  /** Every object field name and table name reachable in a `returns` validator's JSON. */
  function walk(node: Json | undefined, path: string, problems: string[]) {
    if (!node || typeof node !== "object") return problems.push(`${path}: no returns validator`);
    if (node.type === "any") return problems.push(`${path}: returns v.any()`);
    if (node.type === "id" && node.tableName === "pushSubscriptions") problems.push(`${path}: Id<"pushSubscriptions">`);
    if (node.type === "object") {
      for (const [key, field] of Object.entries(node.value as Record<string, { fieldType: Json }>)) {
        if (FORBIDDEN_FIELDS.has(key)) problems.push(`${path}.${key}`);
        walk(field.fieldType, `${path}.${key}`, problems);
      }
    }
    if (node.type === "array") walk(node.value as Json, `${path}[]`, problems);
    if (node.type === "union") (node.value as Json[]).forEach((n, i) => walk(n, `${path}|${i}`, problems));
    if (node.type === "record") {
      walk((node as unknown as { values: { fieldType: Json } }).values.fieldType, `${path}{}`, problems);
    }
    return problems;
  }

  async function publicFunctions(): Promise<Array<[string, { exportReturns: () => string }]>> {
    const found: Array<[string, { exportReturns: () => string }]> = [];
    for (const [file, load] of Object.entries(modules)) {
      if (file.includes("_generated") || file.endsWith(".test.ts")) continue;
      const mod = (await load()) as Record<string, unknown>;
      for (const [name, value] of Object.entries(mod)) {
        const fn = value as { isPublic?: boolean; isQuery?: boolean; isMutation?: boolean; isAction?: boolean; exportReturns?: () => string };
        if (typeof value === "function" && fn.isPublic === true && (fn.isQuery || fn.isMutation || fn.isAction)) {
          found.push([`${file.replace(/^\.\//, "").replace(/\.ts$/, "")}.${name}`, fn as { exportReturns: () => string }]);
        }
      }
    }
    return found;
  }

  it("walks every public function's returns validator", async () => {
    const fns = await publicFunctions();
    expect(fns.map(([n]) => n)).toContain("push.status");
    const problems: string[] = [];
    for (const [name, fn] of fns) walk(JSON.parse(fn.exportReturns()) as Json, name, problems);
    expect(problems).toEqual([]);
  });

  it("would catch a return type that carries one (probe)", async () => {
    const { v } = await import("convex/values");
    const { ownerQuery } = await import("./ownerGuard");
    const probe = ownerQuery({
      args: {},
      returns: v.object({ rows: v.array(v.object({ id: v.id("pushSubscriptions"), endpoint: v.string() })) }),
      handler: async () => ({ rows: [] }),
    }) as unknown as { exportReturns: () => string };
    const problems = walk(JSON.parse(probe.exportReturns()) as Json, "probe", []);
    expect(problems).toEqual(['probe.rows[].id: Id<"pushSubscriptions">', "probe.rows[].endpoint"]);
  });
});
