/**
 * Ownership: Web push subscriptions and settings (`convex/push.ts`)
 * (owner decision O1). Owner functions for WEB12 and MAC11, and
 * the internal functions the sending action (`pushNode.send`) and due-item alerts use.
 *
 * - `subscribe` is bound to the calling device and refuses an endpoint outside the push-service
 *   allowlist (`PUSH_ENDPOINT_REFUSED`). `unsubscribe` and `auth.revokeDevice` delete the rows.
 * - No public function returns a subscription, an endpoint or a key: `status` is
 *   `{subscribed, previews}` only (`push.test.ts` walks every public `returns`).
 * - `pushPreviews` (off by default) is the only thing that lets message text into a payload.
 * - `recordResults`: 2xx resets the failure count, 404 or 410 drops the row at once, any other
 *   failure counts and the third in a row drops it. A success on a healthy row writes nothing.
 * - `releaseHeld`: when quiet hours end, one push for what they held (that one alert, or a count).
 */

import { ConvexError, v } from "convex/values";
import {
  alertRoomLabel,
  DEFAULT_QUIET_HOURS,
  buildPushPayload,
  checkPushEndpoint,
  checkPushKeys,
  checkQuietHours,
  quietHoursEndAfter,
  type PushPayload,
} from "@parley/core";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { loadNeeds, type NeedsRow } from "./needs";
import { ownerMutation, ownerQuery } from "./ownerGuard";
import {
  PUSH_HELD_MAX,
  PUSH_SUBSCRIPTIONS_MAX,
  deleteDeviceSubscriptions,
  pushReady,
  quietHoursOf,
  schedulePushIfPlanned,
  syncUpcomingDueAlerts,
  vapidConfigured,
  type PushEventSource,
} from "./pushPlan";
import { ensureRoomAndParticipants, getGlobalSettings, getRoomSettings } from "./room";
import { pushSourceValidator } from "./schema";

/** Consecutive failures that drop a subscription. */
export const PUSH_MAX_FAILURES = 3;

const statusValidator = v.object({ subscribed: v.boolean(), previews: v.boolean() });
const quietHoursReturnValidator = v.object({ startMin: v.number(), endMin: v.number(), isDefault: v.boolean() });

async function hasSubscription(ctx: QueryCtx, deviceId: Doc<"devices">["_id"]): Promise<boolean> {
  return (
    (await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_deviceId", (q) => q.eq("deviceId", deviceId))
      .first()) !== null
  );
}

async function previewsOn(ctx: QueryCtx): Promise<boolean> {
  return (await getGlobalSettings(ctx))?.pushPreviews === true;
}

async function globalSettingsForWrite(ctx: MutationCtx): Promise<Doc<"settings">> {
  const main = await ensureRoomAndParticipants(ctx);
  const settings = await getRoomSettings(ctx, main._id);
  if (!settings) throw new Error("Settings row missing after room bootstrap");
  return settings;
}

/** Subscribes the calling device (one subscription per device; a new one replaces the old). */
export const subscribe = ownerMutation({
  args: {
    endpoint: v.string(),
    keys: v.object({ p256dh: v.string(), auth: v.string() }),
  },
  returns: statusValidator,
  handler: async (ctx, args) => {
    const endpoint = checkPushEndpoint(args.endpoint);
    if (!endpoint.ok) throw new ConvexError({ code: "PUSH_ENDPOINT_REFUSED", message: endpoint.reason });
    const keyProblem = checkPushKeys(args.keys);
    if (keyProblem !== null) throw new ConvexError({ code: "VALIDATION_ERROR", message: keyProblem });

    const now = Date.now();
    const deviceId = ctx.device._id;
    const mine = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_deviceId", (q) => q.eq("deviceId", deviceId))
      .take(PUSH_SUBSCRIPTIONS_MAX);
    const same = mine.find((row) => row.endpoint === args.endpoint);
    // `sendTest`'s one-a-minute limit survives a new endpoint replacing the row (WEB12 review).
    const tested = mine.reduce<number | undefined>((at, row) => (row.lastTestAt !== undefined && (at === undefined || row.lastTestAt > at) ? row.lastTestAt : at), undefined);
    for (const row of mine) if (row !== same) await ctx.db.delete("pushSubscriptions", row._id);
    if (same) {
      await ctx.db.patch("pushSubscriptions", same._id, { p256dh: args.keys.p256dh, auth: args.keys.auth, failCount: 0 });
    } else {
      const all = await ctx.db.query("pushSubscriptions").take(PUSH_SUBSCRIPTIONS_MAX);
      if (all.length >= PUSH_SUBSCRIPTIONS_MAX) {
        throw new ConvexError({ code: "PUSH_LIMIT", message: "Too many devices are subscribed. Turn alerts off on one first." });
      }
      await ctx.db.insert("pushSubscriptions", {
        deviceId,
        endpoint: args.endpoint,
        p256dh: args.keys.p256dh,
        auth: args.keys.auth,
        createdAt: now,
        failCount: 0,
        ...(tested !== undefined ? { lastTestAt: tested } : {}),
      });
    }
    // Timed items filed while nothing was subscribed get their 15-minute alert now.
    await syncUpcomingDueAlerts(ctx, now);
    return { subscribed: true, previews: await previewsOn(ctx) };
  },
});

/** Removes the calling device's subscription. */
export const unsubscribe = ownerMutation({
  args: {},
  returns: statusValidator,
  handler: async (ctx) => {
    await deleteDeviceSubscriptions(ctx, ctx.device._id);
    return { subscribed: false, previews: await previewsOn(ctx) };
  },
});

/** Whether the calling device is subscribed, and whether previews are on. Nothing else. */
export const status = ownerQuery({
  args: {},
  returns: statusValidator,
  handler: async (ctx) => ({ subscribed: await hasSubscription(ctx, ctx.device._id), previews: await previewsOn(ctx) }),
});

/** `pushPreviews`: message text in the push payload (default off). */
export const setPreviews = ownerMutation({
  args: { previews: v.boolean() },
  returns: statusValidator,
  handler: async (ctx, args) => {
    const settings = await globalSettingsForWrite(ctx);
    await ctx.db.patch("settings", settings._id, { pushPreviews: args.previews, updatedAt: Date.now() });
    return { subscribed: await hasSubscription(ctx, ctx.device._id), previews: args.previews };
  },
});

/** Pushes one test alert to the calling device (WEB12's "Send a test alert"). Once a minute per device; needs a subscription. */
export const sendTest = ownerMutation({
  args: {},
  returns: v.object({ sent: v.boolean() }),
  handler: async (ctx) => {
    const row = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_deviceId", (q) => q.eq("deviceId", ctx.device._id))
      .first();
    if (!row) throw new ConvexError({ code: "NOT_SUBSCRIBED", message: "Turn on alerts on this iPhone first." });
    // Without keys `pushNode.send` sends nothing; answering "sent" would mark a working phone as unreachable (WEB12 review).
    if (!vapidConfigured()) throw new ConvexError({ code: "PUSH_NOT_CONFIGURED", message: "Alerts are not set up on the server yet." });
    const now = Date.now();
    if (row.lastTestAt !== undefined && now - row.lastTestAt < 60_000) {
      throw new ConvexError({ code: "RATE_LIMITED", message: "One test a minute. Try again shortly." });
    }
    await ctx.db.patch("pushSubscriptions", row._id, { lastTestAt: now });
    await ctx.scheduler.runAfter(0, internal.pushNode.send, { source: { kind: "test" as const, deviceId: ctx.device._id } });
    return { sent: true };
  },
});

/** The VAPID public key for `pushManager.subscribe` (WEB12), or null while it is not set. */
export const publicKey = ownerQuery({
  args: {},
  returns: v.object({ publicKey: v.union(v.string(), v.null()) }),
  handler: async () => ({ publicKey: process.env.PUSH_VAPID_PUBLIC || null }),
});

/** The owner's quiet hours in minutes of the New York day; the default 22:00-07:00 when unset. */
export const quietHours = ownerQuery({
  args: {},
  returns: quietHoursReturnValidator,
  handler: async (ctx) => {
    const q = (await getGlobalSettings(ctx))?.quietHours;
    return q ? { startMin: q.startMin, endMin: q.endMin, isDefault: false } : { ...DEFAULT_QUIET_HOURS, isDefault: true };
  },
});

/** Sets the owner's quiet hours (`null` restores the default). Equal start and end means none. */
export const setQuietHours = ownerMutation({
  args: { quietHours: v.union(v.object({ startMin: v.number(), endMin: v.number() }), v.null()) },
  returns: quietHoursReturnValidator,
  handler: async (ctx, args) => {
    if (args.quietHours !== null) {
      const problem = checkQuietHours(args.quietHours);
      if (problem !== null) throw new ConvexError({ code: "VALIDATION_ERROR", message: problem });
    }
    const settings = await globalSettingsForWrite(ctx);
    await ctx.db.patch("settings", settings._id, {
      quietHours: args.quietHours === null ? undefined : { startMin: args.quietHours.startMin, endMin: args.quietHours.endMin },
      updatedAt: Date.now(),
    });
    // Held pushes follow the new hours: release now (it waits for the new end if it is still quiet).
    if ((await ctx.db.query("pushHeld").first()) !== null) {
      await ctx.scheduler.runAfter(0, internal.push.releaseHeld, {});
    }
    return args.quietHours === null
      ? { ...DEFAULT_QUIET_HOURS, isDefault: true }
      : { startMin: args.quietHours.startMin, endMin: args.quietHours.endMin, isDefault: false };
  },
});

// ---------------------------------------------------------------------------------------------
// Internal: due-item alerts, the payload and the bookkeeping for `pushNode.send`.
// ---------------------------------------------------------------------------------------------

/**
 * A due item's alert came due (scheduled by `syncDueAlert`). Sends nothing if the row is gone, no
 * longer open, or was re-timed since; otherwise asks the planner (quiet hours hold it unless the owner
 * timed it personally).
 */
export const fireDueAlert = internalMutation({
  args: { itemId: v.id("dueItems"), alertAt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get("dueItems", args.itemId);
    if (!row || row.status !== "open" || row.alertAt !== args.alertAt || row.dueAt === undefined) return null;
    if (!(await pushReady(ctx))) return null;
    await schedulePushIfPlanned(
      ctx,
      { kind: "due", filedBy: row.filedBy },
      { kind: "due", itemId: row._id, alertAt: args.alertAt },
      Date.now(),
    );
    return null;
  },
});

/**
 * Quiet hours ended (scheduled by `holdPush`): one push for what they held. Each held alert is
 * checked again first: a message still shown, a Needs-you row still waiting, a to-do still open
 * and not yet due. One left goes out as itself; more go out as one count. If the owner's quiet hours moved
 * and it is quiet again now, it waits for the new end.
 */
export const releaseHeld = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    const rows = await ctx.db.query("pushHeld").take(PUSH_HELD_MAX);
    if (rows.length === 0) return null;
    const end = quietHoursEndAfter(now, await quietHoursOf(ctx));
    if (end !== null) {
      const releaseJobId = await ctx.scheduler.runAt(end, internal.push.releaseHeld, {});
      for (const row of rows) await ctx.db.patch("pushHeld", row._id, { releaseJobId });
      return null;
    }
    for (const row of rows) await ctx.db.delete("pushHeld", row._id);
    if (!(await pushReady(ctx))) return null;
    const live: PushEventSource[] = [];
    const seen = new Set<string>();
    let needs: NeedsRow[] | null = null;
    for (const { source } of rows) {
      const key = JSON.stringify(source);
      if (seen.has(key)) continue;
      seen.add(key);
      if (source.kind === "message") {
        const msg = await ctx.db.get("messages", source.messageId);
        if (!msg || msg.hiddenAt !== undefined || msg.aside !== undefined) continue;
      } else if (source.kind === "due") {
        const row = await ctx.db.get("dueItems", source.itemId);
        if (!row || row.status !== "open" || row.alertAt !== source.alertAt || row.dueAt === undefined || row.dueAt <= now) continue;
      } else {
        needs ??= await loadNeeds(ctx, now);
        const waiting = needs.some(
          (n) => n.agent === source.agent && n.roomId === source.roomId && n.kind !== "proposal" && n.kind !== "loose",
        );
        if (!waiting) continue;
      }
      live.push(source);
    }
    if (live.length === 0) return null;
    const source = live.length === 1 ? live[0]! : { kind: "held" as const, count: live.length };
    await ctx.scheduler.runAfter(0, internal.pushNode.send, { source });
    return null;
  },
});

const payloadValidator = v.object({
  title: v.literal("Parley"),
  body: v.string(),
  reason: v.union(
    v.literal("mention"),
    v.literal("reply"),
    v.literal("question"),
    v.literal("needs"),
    v.literal("rundown"),
    v.literal("due"),
    v.literal("held"),
    v.literal("test"),
  ),
  roomId: v.optional(v.string()),
  messageId: v.optional(v.string()),
  itemId: v.optional(v.string()),
});

/** The name the apps show for a room: Main is "Main" (its row says "Parley"). Core's, so the Mac says the same. */
function roomLabel(room: Doc<"rooms"> | null): string | null {
  return alertRoomLabel(room);
}

/**
 * What one send needs: the payload (built here, so text is read only when previews are on) and the
 * live subscriptions of devices that are not revoked. `payload: null` when the source is gone.
 */
export const prepareSend = internalQuery({
  args: { source: pushSourceValidator },
  returns: v.object({
    payload: v.union(payloadValidator, v.null()),
    urgency: v.union(v.literal("normal"), v.literal("high")),
    subscriptions: v.array(
      v.object({ id: v.id("pushSubscriptions"), endpoint: v.string(), p256dh: v.string(), auth: v.string() }),
    ),
  }),
  handler: async (ctx, { source }) => {
    const previews = await previewsOn(ctx);
    let payload: PushPayload | null = null;
    let urgency: "normal" | "high" = "normal";
    if (source.kind === "message") {
      const msg = await ctx.db.get("messages", source.messageId);
      if (msg && msg.hiddenAt === undefined && msg.aside === undefined) {
        const room = await ctx.db.get("rooms", msg.roomId);
        payload = buildPushPayload({
          reason: source.reason,
          agent: msg.author,
          roomName: roomLabel(room),
          text: previews ? msg.text : null,
          previews,
          roomId: msg.roomId,
          messageId: msg._id,
        });
      }
    } else if (source.kind === "needs") {
      const room = source.roomId !== null ? await ctx.db.get("rooms", source.roomId) : null;
      // A Needs-you sentence carries agent text; the push names the agent and room only.
      payload = buildPushPayload({
        reason: "needs",
        agent: source.agent,
        roomName: roomLabel(room),
        previews: false,
        ...(source.roomId !== null ? { roomId: source.roomId } : {}),
      });
    } else if (source.kind === "due") {
      const row = await ctx.db.get("dueItems", source.itemId);
      if (row && row.status === "open" && row.alertAt === source.alertAt && row.dueAt !== undefined) {
        payload = buildPushPayload({ reason: "due", dueAt: row.dueAt, text: previews ? row.text : null, previews, itemId: row._id });
        urgency = "high";
      }
    } else if (source.kind === "test") {
      payload = buildPushPayload({ reason: "test" });
    } else {
      payload = buildPushPayload({ reason: "held", count: source.count });
    }
    if (payload === null) return { payload: null, urgency, subscriptions: [] };

    const rows = await ctx.db.query("pushSubscriptions").take(PUSH_SUBSCRIPTIONS_MAX);
    const subscriptions = [];
    for (const row of rows) {
      const device = await ctx.db.get("devices", row.deviceId);
      if (!device || device.revokedAt !== undefined) continue;
      if (source.kind === "test" && row.deviceId !== source.deviceId) continue;
      subscriptions.push({ id: row._id, endpoint: row.endpoint, p256dh: row.p256dh, auth: row.auth });
    }
    return { payload, urgency, subscriptions };
  },
});

/** Per-subscription outcomes of one send. */
export const recordResults = internalMutation({
  args: {
    results: v.array(
      v.object({
        id: v.id("pushSubscriptions"),
        outcome: v.union(v.literal("ok"), v.literal("gone"), v.literal("fail")),
      }),
    ),
  },
  returns: v.object({ dropped: v.number() }),
  handler: async (ctx, args) => {
    const now = Date.now();
    let dropped = 0;
    for (const r of args.results.slice(0, PUSH_SUBSCRIPTIONS_MAX)) {
      const row = await ctx.db.get("pushSubscriptions", r.id);
      if (!row) continue;
      if (r.outcome === "ok") {
        // Every agent post reads this row: write only when something changes (a recovery, or the
        // first success), so a healthy subscription is not rewritten on every send.
        if (row.failCount !== 0 || row.lastOkAt === undefined) {
          await ctx.db.patch("pushSubscriptions", row._id, { failCount: 0, lastOkAt: now });
        }
      } else if (r.outcome === "gone" || row.failCount + 1 >= PUSH_MAX_FAILURES) {
        await ctx.db.delete("pushSubscriptions", row._id);
        dropped += 1;
      } else {
        await ctx.db.patch("pushSubscriptions", row._id, { failCount: row.failCount + 1 });
      }
    }
    return { dropped };
  },
});

