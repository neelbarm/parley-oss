/**
 * Ownership: Due items (`convex/dueItems.ts`).
 * The owner's add / tick / dismiss / accept, and the one filing path every agent write shares
 * (`fileDueItems`): the Today keeper files straight to open, every other agent's items arrive
 * `suggested`, the same `key` updates its row instead of adding one, and caps hold (12 per call,
 * 30 open, 5 open suggestions per agent). Timed open items record the 15-minute alert plan on the
 * row; nothing sends it yet. The rundown grammar fills the same path from a keeper's rundown post.
 */

import { ConvexError, v } from "convex/values";
import {
  DUE_LIMITS,
  PARTICIPANT_DEFAULTS,
  countsAsOpen,
  normalizeDueText,
  normalizeFileItem,
  nyDayKeyOf,
  parseRundown,
  planAlert,
  sha256Hex,
  type FileItemInput,
  type NormalizedDueItem,
} from "@parley/core";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { checkHostAvailability, insertHostThinkingMessage } from "./host";
import { ownerMutation } from "./ownerGuard";
import { planNeedsPush, syncDueAlert } from "./pushPlan";
import { writeExtractDueRequest } from "./requests";
import { agentMayReadMessage, ensureRoomAndParticipants, getGlobalSettings, getRoomSettings, isRoomMember, resolveOwnerRoomMutation } from "./room";
import { agentHandleValidator, dueItemKindValidator, dueItemStatusValidator } from "./schema";
import type { AgentHandle } from "./validation";

export const DEFAULT_TODAY_KEEPER: AgentHandle = "instinct";

/** The agent that keeps Today (settings, default Instinct). */
export async function getTodayKeeper(ctx: QueryCtx): Promise<AgentHandle> {
  const settings = await getGlobalSettings(ctx);
  return settings?.todayKeeper ?? DEFAULT_TODAY_KEEPER;
}

async function getQuietHours(ctx: QueryCtx) {
  const settings = await getGlobalSettings(ctx);
  return settings?.quietHours;
}

/** Open to-dos (any day), newest read last; bounded, and never crowded out by old dated rows. */
async function openTodos(ctx: QueryCtx, limit: number): Promise<Doc<"dueItems">[]> {
  return await ctx.db
    .query("dueItems")
    .withIndex("by_status_and_kind_and_dayKey", (q) => q.eq("status", "open").eq("kind", "todo"))
    .take(limit);
}

/** Open rows that count against the 30-open cap (a past deadline or event no longer does). */
export async function countOpenDueItems(ctx: QueryCtx, todayKey: string): Promise<number> {
  let count = (await openTodos(ctx, DUE_LIMITS.openTotal * 4)).length;
  for (const kind of ["deadline", "event"] as const) {
    const dated = await ctx.db
      .query("dueItems")
      .withIndex("by_status_and_kind_and_dayKey", (q) =>
        q.eq("status", "open").eq("kind", kind).gte("dayKey", todayKey),
      )
      .take(DUE_LIMITS.openTotal * 4);
    count += dated.length;
  }
  return count;
}

async function countSuggestionsBy(ctx: QueryCtx, agent: AgentHandle | "host"): Promise<number> {
  const rows = await ctx.db
    .query("dueItems")
    .withIndex("by_status_and_dayKey", (q) => q.eq("status", "suggested"))
    .take(500);
  return rows.filter((row) => row.filedBy === agent).length;
}

function alertFields(
  row: { status: Doc<"dueItems">["status"]; dueAt?: number | undefined; filedBy: string },
  now: number,
  quietHours: Doc<"settings">["quietHours"],
): { alertAt: number | undefined; alertHeld: boolean | undefined } {
  const plan = planAlert({ dueAt: row.dueAt, status: row.status, filedBy: row.filedBy, now, quietHours });
  return { alertAt: plan?.alertAt, alertHeld: plan ? plan.held : undefined };
}

export type FiledEntry = {
  index: number;
  id: string;
  key?: string;
  action: "added" | "updated" | "kept";
  status: Doc<"dueItems">["status"];
};
export type RefusedEntry = { index: number; code: "INVALID_ITEM" | "OPEN_CAP" | "SUGGESTION_CAP"; reason: string };
export type FileDueItemsResult = { filed: FiledEntry[]; suggested: FiledEntry[]; refused: RefusedEntry[] };

/**
 * Files up to 12 items for an agent. The keeper's new rows are `open`; anyone else's are
 * `suggested`. A `key` that this agent already used updates that row (only while it is open or
 * suggested, and only the keeper rewrites an open row; a row the owner ticked or dismissed stays as the owner
 * left it, and an accepted suggestion keeps the text the owner accepted). Updates never count against a
 * cap, so a nightly re-file at 30 open still works.
 */
export async function fileDueItems(
  ctx: MutationCtx,
  args: {
    // H1: Host files too (`filedBy: host`), on the owner's "Pull to-dos from this" tap.
    agent: AgentHandle | "host";
    keeper: boolean;
    /**
     * Follow-up (g): filing for the owner's `extract_due` request. New rows land `open` and count
     * against `OPEN_CAP` like the keeper's, but an existing row is never rewritten (reported `kept`),
     * so the request cannot be used to edit anything already on the page.
     */
    requestScoped?: boolean;
    items: FileItemInput[];
    now: number;
    sourceRoomId?: Id<"rooms">;
    sourceMessageId?: Id<"messages">;
  },
): Promise<FileDueItemsResult> {
  const { agent, now } = args;
  const requestScoped = args.requestScoped === true;
  // Request-scoped rows are open and held to the open cap exactly like the keeper's.
  const keeper = args.keeper || requestScoped;
  const todayKey = nyDayKeyOf(now);
  const quietHours = await getQuietHours(ctx);
  const result: FileDueItemsResult = { filed: [], suggested: [], refused: [] };
  let openCount: number | null = null;
  let suggestionCount: number | null = null;
  // H1: rows already filed from the same message by anyone (keeper grammar, file_items, Host),
  // by normalised text, so two filers reading one rundown never make the same row twice.
  let sameSource: Map<string, Doc<"dueItems">> | null = null;
  // B11: new suggestions are a new Needs-you row: one push per filing, not one per item.
  let addedSuggestion = false;
  const source = {
    ...(args.sourceRoomId !== undefined ? { sourceRoomId: args.sourceRoomId } : {}),
    ...(args.sourceMessageId !== undefined ? { sourceMessageId: args.sourceMessageId } : {}),
  };

  for (let index = 0; index < args.items.length; index += 1) {
    const norm = normalizeFileItem(args.items[index]!, now);
    if (!norm.ok) {
      result.refused.push({ index, code: norm.code, reason: norm.reason });
      continue;
    }
    const item = norm.item;
    const entryFor = (
      id: Id<"dueItems">,
      action: FiledEntry["action"],
      status: FiledEntry["status"],
    ): FiledEntry => ({ index, id, ...(item.key !== undefined ? { key: item.key } : {}), action, status });
    const push = (entry: FiledEntry) => (keeper ? result.filed : result.suggested).push(entry);

    // Same key from the same agent updates its row. Only look up when a key was sent: an
    // equality on `undefined` would match every keyless row.
    const existing =
      item.key !== undefined
        ? await ctx.db
            .query("dueItems")
            .withIndex("by_filedBy_and_externalKey", (q) => q.eq("filedBy", agent).eq("externalKey", item.key))
            .first()
        : null;
    if (existing) {
      const rewritable =
        !requestScoped && (existing.status === "suggested" || (existing.status === "open" && keeper));
      if (!rewritable) {
        push(entryFor(existing._id, "kept", existing.status));
        continue;
      }
      // The same words, kind, day and time again change nothing: no write, so `updatedAt` (which
      // `accept` checks) only moves when what the owner would see moves.
      if (
        existing.kind === item.kind &&
        existing.text === item.text &&
        existing.note === item.note &&
        existing.dayKey === item.dayKey &&
        existing.dueAt === item.dueAt &&
        (existing.allDay ?? false) === item.allDay &&
        (args.sourceMessageId === undefined || existing.sourceMessageId === args.sourceMessageId)
      ) {
        push(entryFor(existing._id, "kept", existing.status));
        continue;
      }
      const next = {
        kind: item.kind,
        text: item.text,
        note: item.note,
        dayKey: item.dayKey,
        dueAt: item.dueAt,
        allDay: item.allDay,
        updatedAt: now,
        ...source,
        ...alertFields({ status: existing.status, dueAt: item.dueAt, filedBy: agent }, now, quietHours),
      };
      // A past deadline or event no longer counts against the 30; moving it to a live day makes it
      // count again, so that update is held to the cap like a new row (B5 review #13).
      if (
        existing.status === "open" &&
        !countsAsOpen(existing, todayKey) &&
        countsAsOpen({ ...existing, kind: item.kind, dayKey: item.dayKey }, todayKey)
      ) {
        openCount ??= await countOpenDueItems(ctx, todayKey);
        if (openCount >= DUE_LIMITS.openTotal) {
          result.refused.push({
            index,
            code: "OPEN_CAP",
            reason: `There are already ${DUE_LIMITS.openTotal} open items. Wait for the owner to tick or dismiss some.`,
          });
          continue;
        }
        openCount += 1;
      }
      await ctx.db.patch("dueItems", existing._id, next);
      await syncDueAlert(ctx, existing._id);
      push(entryFor(existing._id, "updated", existing.status));
      continue;
    }

    if (args.sourceMessageId !== undefined) {
      const sourceMessageId = args.sourceMessageId;
      if (sameSource === null) {
        const rows = await ctx.db
          .query("dueItems")
          .withIndex("by_sourceMessageId", (q) => q.eq("sourceMessageId", sourceMessageId))
          .take(200);
        sameSource = new Map(rows.map((row) => [normalizeDueText(row.text), row]));
      }
      const twin = sameSource.get(normalizeDueText(item.text));
      if (twin) {
        push(entryFor(twin._id, "kept", twin.status));
        continue;
      }
    }

    if (keeper) {
      openCount ??= await countOpenDueItems(ctx, todayKey);
      if (openCount >= DUE_LIMITS.openTotal) {
        result.refused.push({
          index,
          code: "OPEN_CAP",
          reason: `There are already ${DUE_LIMITS.openTotal} open items. Wait for the owner to tick or dismiss some; re-file with the same key to update one.`,
        });
        continue;
      }
      openCount += 1;
    } else {
      suggestionCount ??= await countSuggestionsBy(ctx, agent);
      if (suggestionCount >= DUE_LIMITS.suggestionsPerAgent) {
        result.refused.push({
          index,
          code: "SUGGESTION_CAP",
          reason: `You already have ${DUE_LIMITS.suggestionsPerAgent} open suggestions. Wait for the owner to accept or dismiss them.`,
        });
        continue;
      }
      suggestionCount += 1;
    }
    const status: Doc<"dueItems">["status"] = keeper ? "open" : "suggested";
    const alert = alertFields({ status, dueAt: item.dueAt, filedBy: agent }, now, quietHours);
    const id = await ctx.db.insert("dueItems", {
      kind: item.kind,
      text: item.text,
      ...(item.note !== undefined ? { note: item.note } : {}),
      dayKey: item.dayKey,
      ...(item.dueAt !== undefined ? { dueAt: item.dueAt } : {}),
      allDay: item.allDay,
      filedBy: agent,
      status,
      ...source,
      ...(item.key !== undefined ? { externalKey: item.key } : {}),
      ...(alert.alertAt !== undefined ? { alertAt: alert.alertAt, alertHeld: alert.alertHeld ?? false } : {}),
      createdAt: now,
      updatedAt: now,
    });
    await syncDueAlert(ctx, id);
    if (status === "suggested") addedSuggestion = true;
    push(entryFor(id, "added", status));
    if (sameSource !== null) {
      const row = await ctx.db.get("dueItems", id);
      if (row) sameSource.set(normalizeDueText(row.text), row);
    }
  }
  // Host files on the owner's own "Pull to-dos from this" tap: the owner caused it, so it does not push.
  if (addedSuggestion && agent !== "host") {
    await planNeedsPush(ctx, { source: "suggestion", agent, roomId: args.sourceRoomId ?? null, now });
  }
  return result;
}

async function rundownKey(item: { dayKey: string; kind: string; text: string }): Promise<string> {
  const hash = await sha256Hex(`${item.kind}\n${item.dayKey}\n${item.text.toLowerCase()}`);
  return `rd:${item.dayKey}:${hash.slice(0, 12)}`;
}

/**
 * Reads a keeper's rundown with the strict grammar and files every line that parses (keeper, so
 * straight to open). A line that does not parse stays prose. The key comes from the day and the
 * words, so a re-posted rundown updates its rows instead of doubling them. Never throws: a rundown
 * must still post if its rows cannot be filed.
 */
export async function fileRundownLines(
  ctx: MutationCtx,
  args: { agent: AgentHandle; message: Doc<"messages">; now: number },
): Promise<{ parsed: number; filed: number; refused: number }> {
  let parsedCount = 0;
  try {
    const parse = parseRundown(args.message.text, nyDayKeyOf(args.now));
    parsedCount = parse.items.length;
    if (parse.items.length === 0) return { parsed: 0, filed: 0, refused: 0 };
    // A to-do the owner has not ticked yet and the keeper restates tomorrow is the same item, not a
    // second one: it stays as it is (and keeps rolling over) instead of getting a new day's key.
    const stillOpen = new Map(
      (await openTodos(ctx, DUE_LIMITS.openTotal * 4))
        .filter((row) => row.filedBy === args.agent)
        .map((row) => [row.text.toLowerCase(), row] as const),
    );
    const items: FileItemInput[] = [];
    let quietHours: Doc<"settings">["quietHours"] | undefined | null = null;
    for (const line of parse.items) {
      const restated = line.kind === "todo" ? stillOpen.get(line.text.toLowerCase()) : undefined;
      if (restated) {
        // Restated with a new time ("(by 15:00)" instead of 17:00): the row takes the new time,
        // day and alert plan instead of keeping the old ones (B5 review #15).
        if (line.dueAt !== undefined && line.dueAt !== restated.dueAt) {
          if (quietHours === null) quietHours = await getQuietHours(ctx);
          await ctx.db.patch("dueItems", restated._id, {
            dueAt: line.dueAt,
            dayKey: line.dayKey,
            allDay: false,
            updatedAt: args.now,
            ...alertFields({ status: "open", dueAt: line.dueAt, filedBy: restated.filedBy }, args.now, quietHours),
          });
          await syncDueAlert(ctx, restated._id);
        }
        continue;
      }
      items.push({
        text: line.text,
        kind: line.kind,
        day: line.dayKey,
        ...(line.dueAt !== undefined ? { due_at: line.dueAt } : {}),
        ...(line.note !== undefined ? { note: line.note } : {}),
        key: await rundownKey(line),
      });
    }
    const res = await fileDueItems(ctx, {
      agent: args.agent,
      keeper: true,
      items,
      now: args.now,
      sourceRoomId: args.message.roomId,
      sourceMessageId: args.message._id,
    });
    return { parsed: parse.items.length, filed: res.filed.length, refused: res.refused.length };
  } catch (err) {
    // Never fail the post. Log the kind of failure only, never the rundown's words.
    console.warn(
      `fileRundownLines: filing failed (${err instanceof Error ? err.name : "unknown error"}); parsed ${parsedCount} lines, filed 0`,
    );
    return { parsed: 0, filed: 0, refused: 0 };
  }
}

/** True when `msg` is a rundown Host may read for `roomId`: visible, not an aside, `topic: "rundown"`. */
function isPullableRundown(msg: Doc<"messages"> | null, roomId: Id<"rooms">): msg is Doc<"messages"> {
  return (
    msg !== null &&
    msg.roomId === roomId &&
    // B12: the shared point check (not hidden, not an aside, a room row, no answer still sealed in a
    // blind ask): Host and the Maker agent read the rundown, and neither may read a sealed one.
    agentMayReadMessage(msg, "host") &&
    msg.topic === "rundown"
  );
}

const hostDueItemValidator = v.object({
  text: v.string(),
  kind: dueItemKindValidator,
  day: v.optional(v.string()),
  due_at: v.optional(v.string()),
  note: v.optional(v.string()),
});

/**
 * H1: Host's one typed tool, `file_due_items`, lands here. Same path, validation and caps as B5
 * (`fileDueItems`): at most 12 per call, 30 open. Rows are `filedBy: host` and `open`, because the
 * owner tapped "Pull to-dos from this" on the rundown personally. Keys are never the model's: each row's
 * key is derived from its day, kind and words exactly as the rundown grammar's are, so pulling the
 * same rundown twice updates rows instead of doubling them and no planted key can rewrite another
 * row. A to-do Host already filed that is still open is not filed again.
 */
export const hostFileDueItems = internalMutation({
  args: {
    roomId: v.id("rooms"),
    sourceMessageId: v.id("messages"),
    items: v.array(hostDueItemValidator),
    nowMs: v.optional(v.number()),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      filed: v.number(),
      updated: v.number(),
      unchanged: v.number(),
      refused: v.array(v.object({ index: v.number(), reason: v.string() })),
    }),
    v.object({ ok: v.literal(false), error: v.string() }),
  ),
  handler: async (ctx, args) => {
    const now = args.nowMs ?? Date.now();
    if (args.items.length > DUE_LIMITS.itemsPerCall) {
      return { ok: false as const, error: `At most ${DUE_LIMITS.itemsPerCall} items per call.` };
    }
    const source = await ctx.db.get("messages", args.sourceMessageId);
    if (!isPullableRundown(source, args.roomId)) {
      return { ok: false as const, error: "The rundown is no longer available." };
    }
    const stillOpen = new Set(
      (await openTodos(ctx, DUE_LIMITS.openTotal * 4))
        .filter((row) => row.filedBy === "host")
        .map((row) => row.text.toLowerCase()),
    );
    const refused: Array<{ index: number; reason: string }> = [];
    const toFile: FileItemInput[] = [];
    const indexOf: number[] = [];
    let unchanged = 0;
    for (let index = 0; index < args.items.length; index += 1) {
      const raw = args.items[index]!;
      const input: FileItemInput = {
        text: raw.text,
        kind: raw.kind,
        ...(raw.day !== undefined ? { day: raw.day } : {}),
        ...(raw.due_at !== undefined ? { due_at: raw.due_at } : {}),
        ...(raw.note !== undefined ? { note: raw.note } : {}),
      };
      const norm = normalizeFileItem(input, now);
      if (!norm.ok) {
        refused.push({ index, reason: norm.reason });
        continue;
      }
      if (norm.item.kind === "todo" && stillOpen.has(norm.item.text.toLowerCase())) {
        unchanged += 1;
        continue;
      }
      toFile.push({ ...input, key: await rundownKey(norm.item) });
      indexOf.push(index);
    }
    const res = await fileDueItems(ctx, {
      agent: "host",
      keeper: true,
      items: toFile,
      now,
      sourceRoomId: args.roomId,
      sourceMessageId: args.sourceMessageId,
    });
    for (const r of res.refused) refused.push({ index: indexOf[r.index] ?? r.index, reason: r.reason });
    refused.sort((a, b) => a.index - b.index);
    return {
      ok: true as const,
      filed: res.filed.filter((e) => e.action === "added").length,
      updated: res.filed.filter((e) => e.action === "updated").length,
      unchanged: unchanged + res.filed.filter((e) => e.action === "kept").length,
      refused,
    };
  },
});

const hostUnavailableReasonValidator = v.union(
  v.literal("ended"),
  v.literal("disabled"),
  v.literal("maker_is_agent"),
  v.literal("host_not_in_room"),
  v.literal("host_paused"),
  v.literal("room_paused"),
  v.literal("missing_key"),
  v.literal("cap_reached"),
);

/**
 * H1 "Pull to-dos from this" on a rundown message. Room-scoped:
 * the message must be a visible, non-aside `topic: "rundown"` message in the room (Main when no room
 * is given); anything else reads as not found. When Host can run (before its end date if one is set, on, Maker is
 * Host, in the room, not paused, key set, under the $2/day ledger) it starts a Host run with the one
 * typed tool `file_due_items`, replying to the rundown. Otherwise it writes an `extract_due` request
 * for the Maker agent (Duet unless Maker is Muse) and makes no API call. A second tap while that
 * request is open returns it.
 */
export const pullFromRundown = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    messageId: v.id("messages"),
  },
  returns: v.union(
    v.object({
      mode: v.literal("host"),
      messageId: v.id("messages"),
      runId: v.string(),
    }),
    v.object({
      mode: v.literal("request"),
      requestId: v.id("requests"),
      target: v.union(v.literal("duet"), v.literal("muse")),
      displayName: v.string(),
      reason: hostUnavailableReasonValidator,
      created: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {
    const now = Date.now();
    const room = await resolveOwnerRoomMutation(ctx, args.roomId);
    const message = await ctx.db.get("messages", args.messageId);
    if (
      message === null ||
      message.roomId !== room._id ||
      message.hiddenAt !== undefined ||
      message.aside !== undefined
    ) {
      throw new ConvexError({ code: "NOT_FOUND", message: "That message is not in this room." });
    }
    if (message.sealed !== undefined) {
      throw new ConvexError({
        code: "ASK_SEALED",
        message: "That rundown is an answer to a blind ask that is still open. Close the ask first.",
      });
    }
    if (!isPullableRundown(message, room._id)) {
      throw new ConvexError({ code: "VALIDATION_ERROR", message: "Pull to-dos works on a rundown message." });
    }

    const availability = await checkHostAvailability(ctx, room, now);
    if (availability.ok) {
      const runId = `pull-${now}-${Math.random().toString(36).slice(2, 8)}`;
      const { messageId } = await insertHostThinkingMessage(ctx, {
        room,
        now,
        replyTo: message._id,
        topic: "pull_due",
        runId,
      });
      await ctx.scheduler.runAfter(0, internal.hostActions.runHost, {
        roomId: room._id,
        runId,
        messageId,
        feature: "pull_due",
        sourceMessageIds: [message._id],
      });
      return { mode: "host" as const, messageId, runId };
    }

    const settings = await getGlobalSettings(ctx);
    if (availability.reason === "ended" && settings && (settings.hostEnabled || settings.maker === "host")) {
      // Same switch-over as Make: past the end date Host is off and Duet becomes the Maker.
      await ctx.db.patch("settings", settings._id, {
        hostEnabled: false,
        maker: settings.maker === "host" ? "duet" : settings.maker,
        updatedAt: now,
      });
    }
    const target: "duet" | "muse" = settings?.maker === "muse" ? "muse" : "duet";
    if (!isRoomMember(room, target)) {
      throw new ConvexError({
        code: "FORBIDDEN",
        message: `${PARTICIPANT_DEFAULTS[target].displayName} is not in this room, so it cannot pull the to-dos. Add it to the room first.`,
      });
    }
    const { requestId, created } = await writeExtractDueRequest(ctx, { room, message, target, now });
    return {
      mode: "request" as const,
      requestId,
      target,
      displayName: PARTICIPANT_DEFAULTS[target].displayName,
      reason: availability.reason,
      created,
    };
  },
});

// ---------------------------------------------------------------------------------------------
// Owner API. The owner's own list is not held to the 30-open cap; the cap bounds what agents can pile up.
// ---------------------------------------------------------------------------------------------

const dueItemResultValidator = v.object({
  id: v.id("dueItems"),
  status: dueItemStatusValidator,
  doneAt: v.union(v.number(), v.null()),
  alertAt: v.union(v.number(), v.null()),
});

function resultOf(row: Doc<"dueItems">) {
  return { id: row._id, status: row.status, doneAt: row.doneAt ?? null, alertAt: row.alertAt ?? null };
}

async function loadItem(ctx: MutationCtx, id: Id<"dueItems">): Promise<Doc<"dueItems">> {
  const row = await ctx.db.get("dueItems", id);
  if (!row) throw new ConvexError({ code: "NOT_FOUND", message: "That item no longer exists." });
  return row;
}

/** "Add something": a `todo` (or deadline or event) with `filedBy: owner`, straight to open. */
export const add = ownerMutation({
  args: {
    text: v.string(),
    kind: v.optional(dueItemKindValidator),
    day: v.optional(v.string()),
    dueAt: v.optional(v.number()),
    note: v.optional(v.string()),
  },
  returns: dueItemResultValidator,
  handler: async (ctx, args) => {
    const now = Date.now();
    const norm = normalizeFileItem(
      {
        text: args.text,
        ...(args.kind !== undefined ? { kind: args.kind } : {}),
        ...(args.day !== undefined ? { day: args.day } : {}),
        ...(args.dueAt !== undefined ? { due_at: args.dueAt } : {}),
        ...(args.note !== undefined ? { note: args.note } : {}),
      },
      now,
    );
    if (!norm.ok) throw new ConvexError({ code: "VALIDATION_ERROR", message: norm.reason });
    const item: NormalizedDueItem = norm.item;
    const quietHours = await getQuietHours(ctx);
    const alert = alertFields({ status: "open", dueAt: item.dueAt, filedBy: "owner" }, now, quietHours);
    const id = await ctx.db.insert("dueItems", {
      kind: item.kind,
      text: item.text,
      ...(item.note !== undefined ? { note: item.note } : {}),
      dayKey: item.dayKey,
      ...(item.dueAt !== undefined ? { dueAt: item.dueAt } : {}),
      allDay: item.allDay,
      filedBy: "owner",
      status: "open",
      ...(alert.alertAt !== undefined ? { alertAt: alert.alertAt, alertHeld: alert.alertHeld ?? false } : {}),
      createdAt: now,
      updatedAt: now,
    });
    await syncDueAlert(ctx, id);
    return resultOf((await ctx.db.get("dueItems", id))!);
  },
});

/** Ticks an open row done (`done` omitted or true) or puts a done row back to open (`done: false`). */
export const tick = ownerMutation({
  args: { itemId: v.id("dueItems"), done: v.optional(v.boolean()) },
  returns: dueItemResultValidator,
  handler: async (ctx, args) => {
    const now = Date.now();
    const row = await loadItem(ctx, args.itemId);
    const wantDone = args.done ?? true;
    if (row.status === "suggested" || row.status === "dismissed") {
      throw new ConvexError({
        code: "INVALID_STATE",
        message: row.status === "suggested" ? "Accept the suggestion before ticking it." : "That item was dismissed.",
      });
    }
    if (wantDone && row.status === "open") {
      await ctx.db.patch("dueItems", row._id, {
        status: "done",
        doneAt: now,
        alertAt: undefined,
        alertHeld: undefined,
        updatedAt: now,
      });
    } else if (!wantDone && row.status === "done") {
      const quietHours = await getQuietHours(ctx);
      await ctx.db.patch("dueItems", row._id, {
        status: "open",
        doneAt: undefined,
        updatedAt: now,
        ...alertFields({ status: "open", dueAt: row.dueAt, filedBy: row.filedBy }, now, quietHours),
      });
    }
    await syncDueAlert(ctx, row._id);
    return resultOf(await loadItem(ctx, args.itemId));
  },
});

/** Dismisses an open or suggested row (a done row is kept as the record of what the owner did). */
export const dismiss = ownerMutation({
  args: { itemId: v.id("dueItems") },
  returns: dueItemResultValidator,
  handler: async (ctx, args) => {
    const row = await loadItem(ctx, args.itemId);
    if (row.status === "open" || row.status === "suggested") {
      await ctx.db.patch("dueItems", row._id, {
        status: "dismissed",
        alertAt: undefined,
        alertHeld: undefined,
        updatedAt: Date.now(),
      });
    } else if (row.status === "done") {
      throw new ConvexError({ code: "INVALID_STATE", message: "That item is already done." });
    }
    await syncDueAlert(ctx, row._id);
    return resultOf(await loadItem(ctx, args.itemId));
  },
});

/** Accepts an agent's suggestion: it becomes open, and a timed one records its alert plan now. */
export const accept = ownerMutation({
  args: {
    itemId: v.id("dueItems"),
    /**
     * B5 review #12: the row's `updatedAt` as the owner saw it (`today.get` rows carry it). If the agent
     * re-filed the suggestion since, the accept is refused (`CHANGED`) so the owner never accepts words the owner
     * did not see. Optional for older clients.
     */
    expectedUpdatedAt: v.optional(v.number()),
  },
  returns: dueItemResultValidator,
  handler: async (ctx, args) => {
    const now = Date.now();
    const row = await loadItem(ctx, args.itemId);
    if (row.status === "suggested" && args.expectedUpdatedAt !== undefined && row.updatedAt !== args.expectedUpdatedAt) {
      throw new ConvexError({
        code: "CHANGED",
        message: "That suggestion changed since you saw it. Look again before adding it.",
      });
    }
    if (row.status === "suggested") {
      const quietHours = await getQuietHours(ctx);
      await ctx.db.patch("dueItems", row._id, {
        status: "open",
        updatedAt: now,
        ...alertFields({ status: "open", dueAt: row.dueAt, filedBy: row.filedBy }, now, quietHours),
      });
    } else if (row.status !== "open") {
      throw new ConvexError({ code: "INVALID_STATE", message: "Only a suggestion can be accepted." });
    }
    await syncDueAlert(ctx, row._id);
    return resultOf(await loadItem(ctx, args.itemId));
  },
});

/**
 * B5 review #14: the owner chooses who keeps Today. Owner-only; the handle must be an agent (not
 * Host or the owner) and a member of Main, because the keeper's rundown is read in Main.
 */
export const setTodayKeeper = ownerMutation({
  args: { agent: agentHandleValidator },
  returns: v.object({ keeper: agentHandleValidator }),
  handler: async (ctx, args) => {
    const main = await ensureRoomAndParticipants(ctx);
    if (!isRoomMember(main, args.agent)) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: `${PARTICIPANT_DEFAULTS[args.agent].displayName} is not in Main. Add it to Main before it keeps Today.`,
      });
    }
    const settings = await getRoomSettings(ctx, main._id);
    if (!settings) throw new Error("Settings row missing after room bootstrap");
    await ctx.db.patch("settings", settings._id, { todayKeeper: args.agent, updatedAt: Date.now() });
    return { keeper: args.agent };
  },
});

/**
 * Follow-up (g): an agent fulfils the owner's `extract_due` request (written by "Pull to-dos from
 * this" when Host cannot run) for a rundown it did not post. The authority is the request's alone:
 * the caller is its target, it is open and unexpired, and the rundown is still visible. Rows go to
 * that rundown only, land `open` under the 30-open cap, never rewrite an existing row, and carry
 * keys derived from day, kind and words (the agent's keys are ignored), so a retry or a Host pull of
 * the same rundown updates nothing and doubles nothing. The caller checks the request; this files.
 */
export async function fileForExtractDueRequest(
  ctx: MutationCtx,
  args: { agent: AgentHandle; items: FileItemInput[]; now: number; message: Doc<"messages"> },
): Promise<FileDueItemsResult> {
  const prepared: FileItemInput[] = [];
  const indexOf: number[] = [];
  const refused: RefusedEntry[] = [];
  for (let index = 0; index < args.items.length; index += 1) {
    const { key: _ignored, ...input } = args.items[index]!;
    const norm = normalizeFileItem(input, args.now);
    if (!norm.ok) {
      refused.push({ index, code: norm.code, reason: norm.reason });
      continue;
    }
    prepared.push({ ...input, key: await rundownKey(norm.item) });
    indexOf.push(index);
  }
  const res = await fileDueItems(ctx, {
    agent: args.agent,
    keeper: false,
    requestScoped: true,
    items: prepared,
    now: args.now,
    sourceRoomId: args.message.roomId,
    sourceMessageId: args.message._id,
  });
  const back = <T extends { index: number }>(e: T): T => ({ ...e, index: indexOf[e.index] ?? e.index });
  return {
    filed: res.filed.map(back),
    suggested: res.suggested.map(back),
    refused: [...refused, ...res.refused.map(back)].sort((a, b) => a.index - b.index),
  };
}

/** True when `msg` is still a rundown an `extract_due` request may file from. */
export function isRequestRundown(msg: Doc<"messages"> | null, roomId: Id<"rooms">): msg is Doc<"messages"> {
  return isPullableRundown(msg, roomId);
}
