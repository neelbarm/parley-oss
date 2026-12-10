/**
 * Ownership: Where the server calls the notification planner (`convex/pushPlan.ts`).
 * Helpers only, no Convex functions, so `room.ts` and `dueItems.ts` can call them without an
 * import loop back through `push.ts`. The server acts on `push` only (the Mac plans its own local
 * alerts with the same core planner). Pure checks come first: an agent post that is not a mention,
 * a reply, a question card or a rundown reads nothing. Then every helper returns unless VAPID is
 * configured and at least one subscription exists (one read).
 *
 * Quiet hours hold a push (`pushHeld`); `push.releaseHeld` sends one push for them when they end.
 *
 * - `planMessagePush`: the message-insert path (agent messages only).
 * - `planNeedsPush`: a new Needs-you row (pending action, an agent's due-item suggestions).
 * - `syncDueAlert`: one scheduled `push.fireDueAlert` per open timed due item, at `alertAt`;
 *   cancelled or re-planned when the row changes. `syncUpcomingDueAlerts` catches up on subscribe.
 */

import type { Infer } from "convex/values";
import {
  DUE_LIMITS,
  messageAlertEvent,
  nyDayKeyOf,
  planNotification,
  quietHoursEndAfter,
  shiftDayKey,
  type AlertEvent,
  type AlertNeedsSource,
  type QuietHours,
} from "@parley/core";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { getGlobalSettings, getMainRoom } from "./room";
import type { pushEventSourceValidator, pushSourceValidator } from "./schema";

export type PushSource = Infer<typeof pushSourceValidator>;
/** One event's push (what quiet hours can hold). */
export type PushEventSource = Infer<typeof pushEventSourceValidator>;

/** Default Today keeper (mirrors `dueItems.DEFAULT_TODAY_KEEPER`; not imported, to keep this a leaf). */
const DEFAULT_KEEPER = "instinct";
/** Read at most this many subscriptions per send (one per paired device). */
export const PUSH_SUBSCRIPTIONS_MAX = 20;
const NO_QUIET: QuietHours = { startMin: 0, endMin: 0 };
/** At most this many pushes are held overnight; past it, more are not recorded (one push sends them). */
export const PUSH_HELD_MAX = 50;

export function vapidConfigured(): boolean {
  return Boolean(process.env.PUSH_VAPID_PUBLIC && process.env.PUSH_VAPID_PRIVATE && process.env.PUSH_VAPID_SUBJECT);
}

/** VAPID keys are set and at least one subscription exists (one bounded read). */
export async function pushReady(ctx: QueryCtx): Promise<boolean> {
  if (!vapidConfigured()) return false;
  return (await ctx.db.query("pushSubscriptions").first()) !== null;
}

export async function quietHoursOf(ctx: QueryCtx): Promise<QuietHours | null> {
  return (await getGlobalSettings(ctx))?.quietHours ?? null;
}

/** The room is the Jobs desk's: anything from it is "from Jobs" and never pushes. */
async function isJobsRoom(ctx: QueryCtx, roomId: Id<"rooms">): Promise<boolean> {
  const jobsDesk = await ctx.db
    .query("desks")
    .withIndex("by_key", (q) => q.eq("key", "jobs"))
    .first();
  return jobsDesk?.roomId !== undefined && jobsDesk.roomId === roomId;
}

/**
 * Runs the planner and schedules the send when it says `send`, or holds it when quiet hours do. The
 * caller has checked `pushReady`.
 */
export async function schedulePushIfPlanned(
  ctx: MutationCtx,
  event: AlertEvent,
  source: PushEventSource,
  now: number,
): Promise<boolean> {
  // Most events never push: decide that before reading settings.
  if (planNotification(event, { now, quietHours: NO_QUIET }).push !== "send") return false;
  const quietHours = await quietHoursOf(ctx);
  const plan = planNotification(event, { now, quietHours });
  if (plan.held) {
    await holdPush(ctx, source, now, quietHours);
    return false;
  }
  if (plan.push !== "send") return false;
  await ctx.scheduler.runAfter(0, internal.pushNode.send, { source });
  return true;
}

/**
 * Quiet hours hold it: record it, and make sure one `push.releaseHeld` is pending for when they end.
 * Bounded: at most `PUSH_HELD_MAX` rows are read or kept.
 */
async function holdPush(ctx: MutationCtx, source: PushEventSource, now: number, quietHours: QuietHours | null): Promise<void> {
  const held = await ctx.db.query("pushHeld").order("desc").take(PUSH_HELD_MAX);
  if (held.length >= PUSH_HELD_MAX) return;
  let releaseJobId = held[0]?.releaseJobId;
  const job = releaseJobId !== undefined ? await ctx.db.system.get("_scheduled_functions", releaseJobId) : null;
  if (releaseJobId === undefined || !job || job.state.kind !== "pending") {
    const at = quietHoursEndAfter(now, quietHours) ?? now + 3_600_000;
    releaseJobId = await ctx.scheduler.runAt(at, internal.push.releaseHeld, {});
  }
  await ctx.db.insert("pushHeld", { source, heldAt: now, releaseJobId });
}

/**
 * The message-insert path. Agent messages only. The rundown pushes once a New York day: an earlier
 * rundown from the keeper today that was not held by quiet hours already pushed.
 */
export async function planMessagePush(
  ctx: MutationCtx,
  p: {
    room: Doc<"rooms">;
    messageId: Id<"messages">;
    author: string;
    authorType: "human" | "agent";
    /** `paste` (the owner's own paste of an agent's words) and `host` (Host's notes) never push. */
    via?: string | undefined;
    mentions: readonly string[];
    replyTo?: Id<"messages"> | undefined;
    questionId?: Id<"questions"> | undefined;
    topic?: string | undefined;
    /** B12: the owner's aside. `messageAlertEvent` plans nothing for it, on any device. */
    aside?: boolean | undefined;
    now: number;
  },
): Promise<void> {
  if (p.authorType !== "agent" || p.author === "owner") return;
  if (p.via === "paste" || p.via === "host") return;
  // Only a mention of the owner, a reply, a question card or a rundown can push: no read for anything else.
  if (!p.mentions.includes("owner") && p.replyTo === undefined && p.questionId === undefined && p.topic !== "rundown") return;
  if (!(await pushReady(ctx))) return;
  let isTodayRundown = false;
  if (p.topic === "rundown") {
    const main = await getMainRoom(ctx);
    const keeper = (await getGlobalSettings(ctx))?.todayKeeper ?? DEFAULT_KEEPER;
    isTodayRundown = main !== null && main._id === p.room._id && keeper === p.author;
  }
  const replyToAuthor = p.replyTo !== undefined ? ((await ctx.db.get("messages", p.replyTo))?.author ?? null) : null;
  const event = messageAlertEvent(
    { author: p.author, mentions: p.mentions, questionId: p.questionId ?? null, topic: p.topic ?? null, aside: p.aside === true },
    { replyToAuthor, isTodayRundown },
  );
  const reason = pushReasonOf(event, p.now);
  if (reason === null) return;
  if (await isJobsRoom(ctx, p.room._id)) return;
  if (event.kind === "rundown" && (await rundownPushedToday(ctx, p.room._id, p.author, p.messageId, p.now))) return;
  await schedulePushIfPlanned(ctx, event, { kind: "message", messageId: p.messageId, reason }, p.now);
}

/** The message reason a push carries, or null when the event never pushes. */
function pushReasonOf(event: AlertEvent, now: number): "mention" | "reply" | "question" | "rundown" | null {
  const base = planNotification(event, { now, quietHours: NO_QUIET });
  if (base.push !== "send") return null;
  const r = base.reason;
  return r === "mention" || r === "reply" || r === "question" || r === "rundown" ? r : null;
}

/**
 * A keeper's post in Main tagged `topic: "rundown"` after it was posted (the `file_items` path in
 * `gateway.ts`). It pushes as the rundown unless it already pushed when posted (a mention, reply or
 * question) or a rundown already pushed today. The caller has checked keeper and room.
 */
export async function planRetaggedRundownPush(ctx: MutationCtx, msg: Doc<"messages">, now: number): Promise<void> {
  if (msg.authorType !== "agent" || msg.author === "owner" || msg.via === "paste" || msg.via === "host") return;
  if (!(await pushReady(ctx))) return;
  const replyToAuthor = msg.replyTo !== undefined ? ((await ctx.db.get("messages", msg.replyTo))?.author ?? null) : null;
  const atInsert = messageAlertEvent(
    { author: msg.author, mentions: msg.mentions, questionId: msg.questionId ?? null, topic: null },
    { replyToAuthor },
  );
  // It pushed when posted, or quiet hours held it then (and it goes out when they end).
  if (planNotification(atInsert, { now: msg.createdAt, quietHours: NO_QUIET }).push === "send") return;
  if (await rundownPushedToday(ctx, msg.roomId, msg.author, msg._id, now)) return;
  await schedulePushIfPlanned(
    ctx,
    { kind: "rundown", author: msg.author },
    { kind: "message", messageId: msg._id, reason: "rundown" },
    now,
  );
}

async function rundownPushedToday(
  ctx: MutationCtx,
  roomId: Id<"rooms">,
  author: string,
  messageId: Id<"messages">,
  now: number,
): Promise<boolean> {
  const today = nyDayKeyOf(now);
  const recent = await ctx.db
    .query("messages")
    .withIndex("by_roomId_and_topic_and_author_and_hiddenAt_and_aside_and_seq", (q) =>
      q
        .eq("roomId", roomId)
        .eq("topic", "rundown")
        .eq("author", author as Doc<"messages">["author"])
        .eq("hiddenAt", undefined)
        .eq("aside", undefined),
    )
    .order("desc")
    .take(5);
  // An earlier rundown today pushed, or quiet hours held it and it goes out when they end.
  return recent.some((m) => m._id !== messageId && nyDayKeyOf(m.createdAt) === today);
}

/** A new Needs-you row. The owner's own actions, and anything from the Jobs desk's room, never push. */
export async function planNeedsPush(
  ctx: MutationCtx,
  p: { source: AlertNeedsSource; agent: string; roomId: Id<"rooms"> | null; now: number },
): Promise<void> {
  if (p.agent === "owner") return;
  if (planNotification({ kind: "needs", source: p.source }, { now: p.now, quietHours: NO_QUIET }).push !== "send") return;
  if (!(await pushReady(ctx))) return;
  if (p.roomId !== null && (await isJobsRoom(ctx, p.roomId))) return;
  await schedulePushIfPlanned(ctx, { kind: "needs", source: p.source }, { kind: "needs", agent: p.agent, roomId: p.roomId }, p.now);
}

/**
 * Keeps one scheduled `push.fireDueAlert` per open item with an `alertAt`, at that time. Called after
 * every write that can move `status` or `alertAt`. A held alert is scheduled too: the fired function
 * runs the planner with the quiet hours of that moment. No job while push is off.
 */
export async function syncDueAlert(ctx: MutationCtx, itemId: Id<"dueItems">): Promise<void> {
  const row = await ctx.db.get("dueItems", itemId);
  if (!row) return;
  const want = row.status === "open" && row.alertAt !== undefined;
  if (want && row.alertJobId !== undefined && row.alertJobAt === row.alertAt) return;
  if (!want && row.alertJobId === undefined) return;
  const ready = want && (await pushReady(ctx));
  if (!ready && row.alertJobId === undefined) return;
  if (row.alertJobId !== undefined) {
    const job = await ctx.db.system.get("_scheduled_functions", row.alertJobId);
    if (job && job.state.kind === "pending") await ctx.scheduler.cancel(row.alertJobId);
  }
  if (ready && row.alertAt !== undefined) {
    const jobId = await ctx.scheduler.runAt(row.alertAt, internal.push.fireDueAlert, { itemId, alertAt: row.alertAt });
    await ctx.db.patch("dueItems", itemId, { alertJobId: jobId, alertJobAt: row.alertAt });
  } else {
    await ctx.db.patch("dueItems", itemId, { alertJobId: undefined, alertJobAt: undefined });
  }
}

/** On subscribe: schedule the alerts of open timed items filed while nothing was subscribed. Bounded. */
export async function syncUpcomingDueAlerts(ctx: MutationCtx, now: number): Promise<void> {
  const from = shiftDayKey(nyDayKeyOf(now), -1);
  for (const kind of ["todo", "deadline", "event"] as const) {
    const rows = await ctx.db
      .query("dueItems")
      .withIndex("by_status_and_kind_and_dayKey", (q) => q.eq("status", "open").eq("kind", kind).gte("dayKey", from))
      .take(DUE_LIMITS.openTotal * 4);
    for (const row of rows) {
      if (row.alertAt !== undefined && row.alertAt >= now - 60_000) await syncDueAlert(ctx, row._id);
    }
  }
}

/** Revoking or unsubscribing a device deletes its subscriptions. */
export async function deleteDeviceSubscriptions(ctx: MutationCtx, deviceId: Id<"devices">): Promise<number> {
  const rows = await ctx.db
    .query("pushSubscriptions")
    .withIndex("by_deviceId", (q) => q.eq("deviceId", deviceId))
    .take(PUSH_SUBSCRIPTIONS_MAX);
  for (const row of rows) await ctx.db.delete("pushSubscriptions", row._id);
  return rows.length;
}
