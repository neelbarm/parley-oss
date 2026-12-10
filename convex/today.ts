/**
 * Ownership: On-device calendar context for the Today brief (`convex/today.ts`).
 * The iPhone/Mac read Apple Calendar locally and send a compact list (≤ 30 events, 48 h window,
 * titles ≤ 120 chars). Stored per New York day, used by Host/Today only as untrusted context,
 * and deleted 48 h after it was sent (readers also ignore expired rows).
 */

import { ConvexError, v } from "convex/values";
import {
  DEVICE_CALENDAR_LOOKBACK_MS,
  DEVICE_CALENDAR_TTL_MS,
  DUE_LIMITS,
  bucketDueItem,
  buildDueRowViewModel,
  compareDueToday,
  compareDueWeek,
  daysBetweenDayKeys,
  isValidDayKey,
  nyDayKeyOf,
  nyWallToMs,
  pickApprovalAlerts,
  shiftDayKey,
  validateDeviceCalendarEvents,
} from "@parley/core";
import type { Doc, Id } from "./_generated/dataModel";
import { internalQuery, type QueryCtx } from "./_generated/server";
import { deskSummaryValidator, loadDeskSummaries } from "./desks";
import { getTodayKeeper } from "./dueItems";
import { loadNeeds } from "./needs";
import { ownerMutation, ownerQuery } from "./ownerGuard";
import { getMainRoom } from "./room";
import {
  agentHandleValidator,
  deskKeyValidator,
  deviceCalendarEventValidator,
  dueItemKindValidator,
  dueItemStatusValidator,
  participantHandleValidator,
  viaValidator,
} from "./schema";
import { getNewYorkTimeParts, type AgentHandle } from "./validation";

/** MAC13: one approval waiting on the owner, in any room (core `ApprovalAlertRow`). */
const approvalAlertRowValidator = v.object({
  id: v.id("actions"),
  roomId: v.id("rooms"),
  agent: participantHandleValidator,
  title: v.string(),
  createdAt: v.number(),
});

export const setDeviceCalendarContext = ownerMutation({
  args: { events: v.array(deviceCalendarEventValidator) },
  returns: v.object({ dayKey: v.string(), count: v.number(), expiresAt: v.number() }),
  handler: async (ctx, args) => {
    const now = Date.now();
    const res = validateDeviceCalendarEvents(args.events, now);
    if (!res.ok) throw new ConvexError({ code: "VALIDATION_ERROR", message: res.error });
    const dayKey = getNewYorkTimeParts(now).dayKey;
    const expiresAt = now + DEVICE_CALENDAR_TTL_MS;
    const existing = await ctx.db
      .query("deviceCalendarContexts")
      .withIndex("by_dayKey", (q) => q.eq("dayKey", dayKey))
      .unique();
    if (existing) {
      await ctx.db.patch("deviceCalendarContexts", existing._id, {
        events: res.events,
        updatedAt: now,
        expiresAt,
      });
    } else {
      await ctx.db.insert("deviceCalendarContexts", {
        dayKey,
        events: res.events,
        updatedAt: now,
        expiresAt,
      });
    }
    return { dayKey, count: res.events.length, expiresAt };
  },
});

/** Latest unexpired device calendar context (events not long past), or null. */
export const getDeviceCalendarForHost = internalQuery({
  args: {
    nowMs: v.number(),
    /** When set, returns the calendar only if this is the main room (review #15). */
    onlyForRoomId: v.optional(v.id("rooms")),
  },
  returns: v.union(v.null(), v.array(deviceCalendarEventValidator)),
  handler: async (ctx, args) => {
    if (args.onlyForRoomId !== undefined) {
      const main = await getMainRoom(ctx);
      if (!main || main._id !== args.onlyForRoomId) return null;
    }
    const row = await ctx.db
      .query("deviceCalendarContexts")
      .withIndex("by_expiresAt", (q) => q.gt("expiresAt", args.nowMs))
      .order("desc")
      .first();
    if (!row) return null;
    return row.events.filter((e) => e.endAt >= args.nowMs - DEVICE_CALENDAR_LOOKBACK_MS);
  },
});

// ---------------------------------------------------------------------------------------------
// `today.get` (B5): the whole Today page in one owner query.
// ---------------------------------------------------------------------------------------------

const plainRunValidator = v.object({ type: v.literal("plain"), text: v.string() });

const dueRowValidator = v.object({
  id: v.string(),
  kind: dueItemKindValidator,
  status: dueItemStatusValidator,
  dayKey: v.string(),
  dueAt: v.union(v.number(), v.null()),
  allDay: v.boolean(),
  filedBy: participantHandleValidator,
  doneAt: v.union(v.number(), v.null()),
  rolledOver: v.boolean(),
  text: v.string(),
  textRuns: v.array(plainRunValidator),
  note: v.union(v.string(), v.null()),
  noteRuns: v.array(plainRunValidator),
  /** B5 review #12: pass it to `dueItems.accept` as `expectedUpdatedAt`. */
  updatedAt: v.number(),
});

const SUGGESTED_ROWS_SHOWN = 12;

function rowOf(row: Doc<"dueItems">, todayKey: string) {
  return {
    ...buildDueRowViewModel(
      {
        id: row._id,
        kind: row.kind,
        status: row.status,
        dayKey: row.dayKey,
        dueAt: row.dueAt,
        allDay: row.allDay,
        filedBy: row.filedBy,
        doneAt: row.doneAt,
        text: row.text,
        note: row.note,
      },
      todayKey,
    ),
    filedBy: row.filedBy,
    updatedAt: row.updatedAt,
  };
}

function checkDayKey(dayKey: string | undefined): string {
  const serverDay = nyDayKeyOf(Date.now());
  if (dayKey === undefined) return serverDay;
  if (!isValidDayKey(dayKey) || Math.abs(daysBetweenDayKeys(serverDay, dayKey)) > 1) {
    throw new ConvexError({
      code: "VALIDATION_ERROR",
      message: "dayKey must be a New York day within one day of today (YYYY-MM-DD)",
    });
  }
  return dayKey;
}

/**
 * The keeper's latest visible, non-aside `topic: "rundown"` message in Main on `today`, read from
 * one index (B5 review #10): no scan of Main's recent messages, so a busy Main neither hides the
 * rundown nor re-runs Today on every message.
 */
async function latestRundown(ctx: QueryCtx, keeper: AgentHandle, today: string): Promise<Doc<"messages"> | null> {
  const main = await getMainRoom(ctx);
  if (!main) return null;
  const recent = await ctx.db
    .query("messages")
    .withIndex("by_roomId_and_topic_and_author_and_hiddenAt_and_aside_and_seq", (q) =>
      q.eq("roomId", main._id).eq("topic", "rundown").eq("author", keeper).eq("hiddenAt", undefined).eq("aside", undefined),
    )
    .order("desc")
    .take(3);
  return recent.find((m) => nyDayKeyOf(m.createdAt) === today) ?? null;
}

/** Due today, This week and the suggestions, from bounded indexed reads. */
async function loadTodayRows(ctx: QueryCtx, today: string) {
  const weekEnd = shiftDayKey(today, DUE_LIMITS.weekDays);
  // To-dos of any earlier day roll in; deadlines and events count only on their own day, so old
  // ones (never swept) cannot crowd today's rows out of a bounded read.
  const openTodos = await ctx.db
    .query("dueItems")
    .withIndex("by_status_and_kind_and_dayKey", (q) => q.eq("status", "open").eq("kind", "todo").lte("dayKey", today))
    .take(300);
  const openDated = [];
  for (const kind of ["deadline", "event"] as const) {
    openDated.push(
      ...(await ctx.db
        .query("dueItems")
        .withIndex("by_status_and_kind_and_dayKey", (q) => q.eq("status", "open").eq("kind", kind).eq("dayKey", today))
        .take(100)),
    );
  }
  // Rows ticked today, by when they were ticked (B5 review #10): an old to-do ticked today can no
  // longer drop out behind newer-dated done rows. They stay in Due today or This week for the day.
  const dayStart = nyWallToMs(today, 0, 0) ?? Date.now();
  const nextStart = nyWallToMs(shiftDayKey(today, 1), 0, 0) ?? dayStart + 86_400_000;
  const doneToday = await ctx.db
    .query("dueItems")
    .withIndex("by_status_and_doneAt", (q) => q.eq("status", "done").gte("doneAt", dayStart).lt("doneAt", nextStart))
    .take(200);
  const dueRows = [...openTodos, ...openDated, ...doneToday]
    .filter((row) => bucketDueItem(row, today) === "today")
    .sort(compareDueToday);

  const weekOpen = await ctx.db
    .query("dueItems")
    .withIndex("by_status_and_dayKey", (q) => q.eq("status", "open").gt("dayKey", today).lte("dayKey", weekEnd))
    .take(200);
  const weekRows = [...weekOpen, ...doneToday]
    .filter((row) => bucketDueItem(row, today) === "week")
    .sort(compareDueWeek);

  const suggestedRows = (
    await ctx.db
      .query("dueItems")
      .withIndex("by_status_and_dayKey", (q) => q.eq("status", "suggested"))
      .take(200)
  ).sort((a, b) => a.createdAt - b.createdAt);
  return { dueRows, weekRows, suggestedRows };
}

/**
 * Roll-over is a pure function of the New York day, applied here at read time. A reactive query
 * does not re-run at midnight by itself, so clients pass the day they are showing (`dayKey`) and
 * re-subscribe when it changes; it must be within one day of the server's own New York day.
 * Item text and notes come back as plain runs only; no link, markdown or mention is ever built.
 */
export const get = ownerQuery({
  args: { dayKey: v.optional(v.string()) },
  returns: v.object({
    dayKey: v.string(),
    keeper: agentHandleValidator,
    rundown: v.union(
      v.null(),
      v.object({
        messageId: v.id("messages"),
        roomId: v.id("rooms"),
        seq: v.number(),
        author: participantHandleValidator,
        text: v.string(),
        via: viaValidator,
        createdAt: v.number(),
      }),
    ),
    due: v.array(dueRowValidator),
    dueOpenCount: v.number(),
    week: v.array(dueRowValidator),
    weekCount: v.number(),
    suggested: v.array(dueRowValidator),
    suggestedCount: v.number(),
    /** Growth, News, then Jobs last. Jobs carries its one sentence only: never a listing or a count. */
    desks: v.array(deskSummaryValidator),
    needs: v.object({
      count: v.number(),
      /**
       * MAC13: the approvals among those rows (pending actions and connection calls, not the owner's own), newest first and capped at
       * core `APPROVAL_ALERT_LIMITS.rows`, so the Mac can alert one waiting in a room the owner is not in. From the same `loadNeeds`
       * call as `count`: no extra read. The title is Parley's sentence for the request, one plain line, cut short.
       */
      approvals: v.optional(v.array(approvalAlertRowValidator)),
    }),
  }),
  handler: async (ctx, args) => {
    const today = checkDayKey(args.dayKey);
    const keeper = await getTodayKeeper(ctx);
    const { dueRows, weekRows, suggestedRows } = await loadTodayRows(ctx, today);
    const m = await latestRundown(ctx, keeper, today);
    const rundown = m
      ? { messageId: m._id, roomId: m.roomId, seq: m.seq, author: m.author, text: m.text, via: m.via, createdAt: m.createdAt }
      : null;

    const desks = await loadDeskSummaries(ctx);
    const needsRows = await loadNeeds(ctx, Date.now());

    return {
      dayKey: today,
      keeper,
      rundown,
      due: dueRows.map((row) => rowOf(row, today)),
      dueOpenCount: dueRows.filter((row) => row.status === "open").length,
      week: weekRows.slice(0, DUE_LIMITS.weekRows).map((row) => rowOf(row, today)),
      weekCount: weekRows.length,
      suggested: suggestedRows.slice(0, SUGGESTED_ROWS_SHOWN).map((row) => rowOf(row, today)),
      suggestedCount: suggestedRows.length,
      desks,
      // The same loader as `needs.list` and `needs.count`, so the three cannot disagree. One call feeds both fields.
      needs: {
        count: needsRows.length,
        // The id is the pending action's own `_id` (`loadNeeds` sets `target.actionId` from it).
        approvals: pickApprovalAlerts(needsRows).map((a) => ({ ...a, id: a.id as Id<"actions"> })),
      },
    };
  },
});

/**
 * Follow-up (b): Today's headline numbers in one small reactive subscription (sidebar badge, the
 * Today tab before it opens). Bounded reads only: the rundown from one index, the brief by its
 * slug, and the same bounded row reads as `today.get`. No row text is returned.
 */
export const summary = ownerQuery({
  args: { dayKey: v.optional(v.string()) },
  returns: v.object({
    dayKey: v.string(),
    keeper: agentHandleValidator,
    rundown: v.union(
      v.null(),
      v.object({ messageId: v.id("messages"), roomId: v.id("rooms"), seq: v.number(), createdAt: v.number() }),
    ),
    brief: v.union(
      v.null(),
      v.object({
        id: v.id("artifacts"),
        version: v.number(),
        ticks: v.record(v.string(), v.boolean()),
        updatedAt: v.number(),
      }),
    ),
    due: v.object({ open: v.number(), done: v.number() }),
    weekCount: v.number(),
    suggestedCount: v.number(),
    /** Who keeps each desk and when it last posted. No text, and no Jobs listing or count. */
    desks: v.array(
      v.object({
        key: deskKeyValidator,
        keeper: v.union(agentHandleValidator, v.null()),
        postedAt: v.union(v.number(), v.null()),
      }),
    ),
    needs: v.object({ count: v.number() }),
  }),
  handler: async (ctx, args) => {
    const today = checkDayKey(args.dayKey);
    const keeper = await getTodayKeeper(ctx);
    const { dueRows, weekRows, suggestedRows } = await loadTodayRows(ctx, today);
    const m = await latestRundown(ctx, keeper, today);
    const main = await getMainRoom(ctx);
    const brief = main
      ? await ctx.db
          .query("artifacts")
          .withIndex("by_roomId_and_slug", (q) => q.eq("roomId", main._id).eq("slug", "today"))
          .first()
      : null;
    const open = dueRows.filter((row) => row.status === "open").length;
    return {
      dayKey: today,
      keeper,
      rundown: m ? { messageId: m._id, roomId: m.roomId, seq: m.seq, createdAt: m.createdAt } : null,
      brief: brief
        ? { id: brief._id, version: brief.currentVersion, ticks: brief.ticks ?? {}, updatedAt: brief.updatedAt }
        : null,
      due: { open, done: dueRows.length - open },
      weekCount: weekRows.length,
      suggestedCount: suggestedRows.length,
      desks: (await loadDeskSummaries(ctx)).map((d) => ({
        key: d.key,
        keeper: d.keeper,
        postedAt: d.latest?.createdAt ?? null,
      })),
      needs: { count: (await loadNeeds(ctx, Date.now())).length },
    };
  },
});
