/**
 * Ownership: Owner API for live objects (map, board, list) (`convex/live.ts`): the
 * `liveKindsEnabled` switch, create, read the head and its change log, owner batches (direct),
 * Mark seen, Restore this, and the Loose tray's Re-attach and Discard. Every version goes through
 * `liveModel.commitLiveChange`. Agent edits arrive in B9.
 */

import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  PLAYGROUND_LIMITS,
  liveCreatedSummary,
  liveEmptyDoc,
  liveLooseSentences,
  liveMarkSeen,
  liveRestore,
  liveScrubTo,
  liveTallyOps,
  type LiveChange,
  type LiveEditResult,
  type LiveOp,
  type ParticipantHandle,
} from "@parley/core";
import {
  commitLiveChange,
  countLiveObjects,
  findReplayedBatch,
  liveKindsEnabled,
  liveRowToDoc,
  loadLiveTarget,
  readKeptOps,
  runLiveBatch,
  setLiveKindsEnabled,
  writeRings,
  isSwitchedOffLedger,
} from "./liveModel";
import { ownerMutation, ownerQuery } from "./ownerGuard";
import { isRoomRow, resolveOwnerRoomMutation } from "./room";
import {
  artifactPolicyValidator,
  liveArtifactKindValidator,
  liveLooseValidator,
  liveNodeValidator,
  participantHandleValidator,
} from "./schema";
import { hasControlOrBidiChars } from "./validation";

const nullableRef = v.union(v.string(), v.null());

/** Owner ops: core `liveOwnerOpSchema` (the engine parses each op again, strictly). */
export const liveOwnerOpValidator = v.union(
  v.object({
    op: v.literal("add"),
    temp_id: v.string(),
    parent_id: nullableRef,
    after_id: v.optional(nullableRef),
    text: v.string(),
    note: v.optional(v.string()),
    due: v.optional(v.string()),
    author: v.optional(participantHandleValidator),
    section: v.optional(v.boolean()),
  }),
  v.object({
    op: v.literal("edit"),
    id: v.string(),
    text: v.optional(v.string()),
    note: v.optional(nullableRef),
    due: v.optional(nullableRef),
    done: v.optional(v.boolean()),
  }),
  v.object({ op: v.literal("move"), id: v.string(), parent_id: nullableRef, after_id: v.optional(nullableRef) }),
  v.object({ op: v.literal("remove"), id: v.string() }),
);

export const liveOpResultValidator = v.object({
  index: v.number(),
  op: v.string(),
  route: v.union(v.literal("direct"), v.literal("proposal"), v.literal("refused")),
  code: v.optional(v.string()),
  reason: v.optional(v.string()),
  id: v.optional(v.string()),
  tempId: v.optional(v.string()),
  loose: v.optional(v.boolean()),
});

const idMapValidator = v.array(v.object({ tempId: v.string(), id: v.string() }));

const batchResultValidator = v.object({
  artifactId: v.id("artifacts"),
  version: v.number(),
  changed: v.boolean(),
  summary: v.union(v.string(), v.null()),
  results: v.array(liveOpResultValidator),
  idMap: idMapValidator,
  loose: v.array(v.string()),
});

const MAX_OWNER_OPS = 300;
const TITLE_CHARS = 120;
const CLIENT_ID_CHARS = 80;

function checkClientId(clientId: string | undefined): void {
  if (clientId !== undefined && (clientId.length === 0 || clientId.length > CLIENT_ID_CHARS)) {
    throw new ConvexError({ code: "VALIDATION_ERROR", message: `clientId must be 1 to ${CLIENT_ID_CHARS} characters` });
  }
}

function checkOpCount(ops: readonly unknown[]): void {
  if (ops.length > MAX_OWNER_OPS) {
    throw new ConvexError({ code: "VALIDATION_ERROR", message: `at most ${MAX_OWNER_OPS} ops in one batch` });
  }
}

function idMapList(map: Record<string, string>) {
  return Object.entries(map).map(([tempId, id]) => ({ tempId, id }));
}

function serializeResults(res: LiveEditResult) {
  return res.results.map((r) => ({
    index: r.index,
    op: r.op,
    route: r.route,
    ...(r.code !== undefined ? { code: r.code } : {}),
    ...(r.reason !== undefined ? { reason: r.reason } : {}),
    ...(r.id !== undefined ? { id: r.id } : {}),
    ...(r.tempId !== undefined ? { tempId: r.tempId } : {}),
    ...(r.loose !== undefined ? { loose: r.loose } : {}),
  }));
}

/**
 * A retried batch (same `clientId`): the version it wrote, its sentence and temp ids. `changed` is
 * true because the first call changed the object (B8 review N2); per-op results are not kept.
 */
function replayResult(artifactId: Id<"artifacts">, replay: Doc<"liveChanges">) {
  return {
    artifactId,
    version: replay.version,
    changed: true,
    summary: replay.summary,
    results: [],
    idMap: replay.idMap ?? [],
    loose: [],
  };
}

/**
 * One owner batch on an existing object: replays a retried `clientId`, refuses a base version
 * ahead of the head, applies everything the owner may do directly (the owner may do anything) and writes
 * one version. Nothing applied: no version, the results still say why.
 */
async function ownerBatch(
  ctx: MutationCtx,
  args: { artifactId: Id<"artifacts">; baseVersion?: number; ops: LiveOp[]; clientId?: string; summary?: (res: LiveEditResult) => string | undefined },
) {
  checkClientId(args.clientId);
  checkOpCount(args.ops);
  const target = await loadLiveTarget(ctx, args.artifactId, { write: true });
  const replay = await findReplayedBatch(ctx, target.art._id, args.clientId);
  if (replay) return replayResult(target.art._id, replay);
  const doc = liveRowToDoc(target.row);
  const baseVersion = args.baseVersion ?? doc.version;
  if (!Number.isInteger(baseVersion) || baseVersion < 0 || baseVersion > doc.version) {
    throw new ConvexError({ code: "VALIDATION_ERROR", message: `baseVersion must be between 0 and ${doc.version}` });
  }
  const res = runLiveBatch({ doc, actor: "owner", ops: args.ops, baseVersion, removedIds: target.row.removedIds ?? [] });
  const now = Date.now();
  if (!res.change) {
    return {
      artifactId: target.art._id,
      version: doc.version,
      changed: false,
      summary: null,
      results: serializeResults(res),
      idMap: idMapList(res.idMap),
      loose: [],
    };
  }
  const custom = args.summary?.(res);
  const written = await commitLiveChange(ctx, {
    target,
    doc: res.doc,
    change: res.change,
    via: "app",
    now,
    ownerTouch: true,
    idMap: res.idMap,
    ...(custom !== undefined ? { summary: custom } : {}),
    ...(args.clientId !== undefined ? { clientId: args.clientId } : {}),
  });
  return {
    artifactId: target.art._id,
    version: written.version,
    changed: true,
    summary: written.summary,
    results: serializeResults(res),
    idMap: idMapList(res.idMap),
    loose: res.loose,
  };
}

/** Whether live kinds may be created (default off until both clients understand them). */
export const kindsEnabled = ownerQuery({
  args: {},
  returns: v.object({ enabled: v.boolean() }),
  handler: async (ctx) => ({ enabled: await liveKindsEnabled(ctx) }),
});

/** Turns live kinds on or off. Off refuses new maps, boards and lists; existing ones stay. */
export const setKindsEnabled = ownerMutation({
  args: { enabled: v.boolean() },
  returns: v.object({ enabled: v.boolean() }),
  handler: async (ctx, args) => ({ enabled: await setLiveKindsEnabled(ctx, args.enabled) }),
});

/**
 * Starts a map, board or list in a room (default Main), optionally with the owner's first batch (for
 * "Start a map from these": adds with `author` set to the speaker). Version 1 either way.
 */
export const create = ownerMutation({
  args: {
    roomId: v.optional(v.id("rooms")),
    kind: liveArtifactKindValidator,
    title: v.string(),
    ops: v.optional(v.array(liveOwnerOpValidator)),
    originMessageId: v.optional(v.id("messages")),
    clientId: v.optional(v.string()),
  },
  returns: batchResultValidator,
  handler: async (ctx, args) => {
    if (!(await liveKindsEnabled(ctx))) {
      throw new ConvexError({
        code: "LIVE_KINDS_OFF",
        message: "Maps, boards and lists are switched off until both apps are updated.",
      });
    }
    checkClientId(args.clientId);
    checkOpCount(args.ops ?? []);
    const room = await resolveOwnerRoomMutation(ctx, args.roomId);
    const title = args.title.replace(/\s+/gu, " ").trim();
    if (title.length === 0 || title.length > TITLE_CHARS || hasControlOrBidiChars(title)) {
      throw new ConvexError({ code: "VALIDATION_ERROR", message: `title must be plain text, 1 to ${TITLE_CHARS} characters` });
    }
    if (args.originMessageId !== undefined) {
      const origin = await ctx.db.get("messages", args.originMessageId);
      if (!origin || origin.roomId !== room._id || !isRoomRow(origin)) {
        throw new ConvexError({ code: "NOT_FOUND", message: "Origin message not found in this room" });
      }
    }
    if (args.clientId !== undefined) {
      // A retried create (same clientId) returns the object it made: look at the room's newest.
      const recent = await ctx.db
        .query("artifacts")
        .withIndex("by_roomId_and_updatedAt", (q) => q.eq("roomId", room._id))
        .order("desc")
        .take(20);
      for (const art of recent) {
        if (!(art.kind === "map" || art.kind === "board" || art.kind === "list")) continue;
        const first = await ctx.db
          .query("liveChanges")
          .withIndex("by_artifactId_and_version", (q) => q.eq("artifactId", art._id).eq("version", 1))
          .unique();
        if (first && first.clientId === args.clientId) {
          return { ...replayResult(art._id, first), version: art.currentVersion };
        }
      }
    }
    if ((await countLiveObjects(ctx, PLAYGROUND_LIMITS.liveObjectsMax)) >= PLAYGROUND_LIMITS.liveObjectsMax) {
      throw new ConvexError({
        code: "LIVE_LIMIT",
        message: `At most ${PLAYGROUND_LIMITS.liveObjectsMax} maps, boards and lists. Archive a room that holds some first.`,
      });
    }

    const now = Date.now();
    const empty = liveEmptyDoc(args.kind);
    const res = runLiveBatch({ doc: empty, actor: "owner", ops: args.ops ?? [], baseVersion: 0 });
    const change: LiveChange = res.change ?? {
      baseVersion: 0,
      version: 1,
      author: "owner",
      ops: [],
      patches: [],
      unseen: { before: [], after: [] },
      loose: { before: [], after: [] },
    };
    const doc = res.change ? res.doc : { ...empty, version: 1 };
    const artifactId = await ctx.db.insert("artifacts", {
      roomId: room._id,
      author: "owner",
      title,
      kind: args.kind,
      currentVersion: 1,
      hasControlChars: false,
      untrusted: false,
      contributors: ["owner"],
      policy: "open",
      ...(args.originMessageId !== undefined ? { originMessageId: args.originMessageId } : {}),
      createdAt: now,
      updatedAt: now,
    });
    const rowId = await ctx.db.insert("liveDocs", {
      artifactId,
      roomId: room._id,
      kind: args.kind,
      version: 0,
      nodes: [],
      unseen: [],
      loose: [],
      hasLoose: false,
      lastOwnerTouchAt: now,
      updatedAt: now,
      opsFloor: 1,
      opsBytes: 0,
    });
    const art = (await ctx.db.get("artifacts", artifactId))!;
    const row = (await ctx.db.get("liveDocs", rowId))!;
    const added = change.ops.filter((o) => o.kind === "add").length;
    const written = await commitLiveChange(ctx, {
      target: { art, row },
      doc,
      change,
      via: "app",
      now,
      ownerTouch: true,
      summary: liveCreatedSummary(args.kind, "owner", added),
      idMap: res.idMap,
      ...(args.clientId !== undefined ? { clientId: args.clientId } : {}),
    });
    return {
      artifactId,
      version: written.version,
      changed: true,
      summary: written.summary,
      results: serializeResults(res),
      idMap: idMapList(res.idMap),
      loose: res.loose,
    };
  },
});

/**
 * What changed since the owner's rings began (lane-B polish; the notice "Muse moved 2 cards and Duet added 1",
 * "moved from To do"). Per author, others' changes only: the owner's own and the ones the owner accepted are not news.
 * `reworded` is a change to the words; `edited` is a note, a due date or the like; ticks are counted
 * apart (the same tally as core's capsule sentence). `complete` is false when the versions are not all
 * there to count (their ops left the kept window, or there are more than the read allows): `byAuthor` then
 * carries the versions per author only and `movedFrom` is empty, so the client can say less or read
 * `live.history`.
 */
const sinceSeenValidator = v.object({
  since: v.number(),
  complete: v.boolean(),
  byAuthor: v.array(
    v.object({
      author: participantHandleValidator,
      versions: v.number(),
      added: v.number(),
      moved: v.number(),
      reworded: v.number(),
      edited: v.number(),
      ticked: v.number(),
      unticked: v.number(),
      removed: v.number(),
    }),
  ),
  movedFrom: v.array(
    v.object({
      nodeId: v.string(),
      fromParentId: nullableRef,
      fromText: nullableRef,
      by: participantHandleValidator,
    }),
  ),
});

/** `live.get` reads at most this many versions' ops and this many bytes of them for `sinceSeen`. */
const SINCE_SEEN_MAX_VERSIONS = 30;
const SINCE_SEEN_MAX_BYTES = 200_000;
const MOVED_FROM_MAX = 40;
const MOVED_FROM_TEXT_CHARS = 80;

async function sinceSeenOf(
  ctx: QueryCtx,
  art: Doc<"artifacts">,
  row: Doc<"liveDocs">,
  recent: readonly Doc<"liveChanges">[],
): Promise<typeof sinceSeenValidator.type | null> {
  if (row.unseen.length === 0) return null;
  const since = row.unseenSince ?? row.lastOwnerTouchAt;
  const mine = recent.filter((c) => c.createdAt >= since && c.author !== "owner" && c.acceptedBy !== "owner").sort((a, b) => a.version - b.version);
  const byAuthor = new Map<ParticipantHandle, ReturnType<typeof emptyAuthorRow>>();
  for (const c of mine) {
    const e = byAuthor.get(c.author) ?? emptyAuthorRow(c.author);
    e.versions += 1;
    byAuthor.set(c.author, e);
  }
  // The window must be inside what was read, every version's ops still kept, and the read small.
  const oldestRead = recent.reduce((m, c) => Math.min(m, c.version), Number.MAX_SAFE_INTEGER);
  const windowRead = recent.length < PLAYGROUND_LIMITS.scrubVersions || recent.some((c) => c.version === oldestRead && c.createdAt < since);
  const bytes = mine.reduce((n, c) => n + (c.opsBytes ?? 0), 0);
  let complete = windowRead && mine.length > 0 && mine.length <= SINCE_SEEN_MAX_VERSIONS && bytes <= SINCE_SEEN_MAX_BYTES && mine.every((c) => c.hasOps !== false);
  const movedFrom: Array<{ nodeId: string; fromParentId: string | null; fromText: string | null; by: ParticipantHandle }> = [];
  if (complete) {
    const first = mine[0]!.version;
    const kept = await readKeptOps(ctx, art._id, { after: first - 1, upTo: mine[mine.length - 1]!.version });
    const byVersion = new Map(kept.map((k) => [k.version, k.ops]));
    const unseen = new Set(row.unseen);
    const addedHere = new Set<string>();
    const movedIds = new Set<string>();
    for (const c of mine) {
      const json = byVersion.get(c.version);
      if (json === undefined) {
        complete = false;
        break;
      }
      const change = JSON.parse(json) as LiveChange;
      const t = liveTallyOps(change.ops);
      const e = byAuthor.get(c.author)!;
      e.added += t.added;
      e.moved += t.moved;
      e.reworded += t.reworded;
      e.edited += t.edited;
      e.ticked += t.ticked;
      e.unticked += t.unticked;
      e.removed += t.removed;
      for (const op of change.ops) {
        if (op.kind === "add" || op.kind === "loose_add") addedHere.add(op.id);
        else if (op.kind === "move" && unseen.has(op.id) && !addedHere.has(op.id) && !movedIds.has(op.id) && movedFrom.length < MOVED_FROM_MAX) {
          // The first move in the window says where the owner last saw it.
          movedIds.add(op.id);
          movedFrom.push({
            nodeId: op.id,
            fromParentId: op.fromParentId,
            fromText: op.fromParentText === null ? null : Array.from(op.fromParentText).slice(0, MOVED_FROM_TEXT_CHARS).join(""),
            by: c.author,
          });
        }
      }
    }
  }
  if (!complete) {
    for (const e of byAuthor.values()) Object.assign(e, { added: 0, moved: 0, reworded: 0, edited: 0, ticked: 0, unticked: 0, removed: 0 });
    movedFrom.length = 0;
  }
  return { since, complete, byAuthor: [...byAuthor.values()], movedFrom };
}

function emptyAuthorRow(author: ParticipantHandle) {
  return { author, versions: 0, added: 0, moved: 0, reworded: 0, edited: 0, ticked: 0, unticked: 0, removed: 0 };
}

const changeSummaryValidator = v.object({
  version: v.number(),
  author: participantHandleValidator,
  summary: v.string(),
  acceptedBy: v.union(v.literal("owner"), v.null()),
  createdAt: v.number(),
  hasOps: v.boolean(),
});

const proposalSummaryValidator = v.object({
  id: v.id("proposals"),
  author: participantHandleValidator,
  baseVersion: v.number(),
  ops: v.union(v.string(), v.null()),
  contentHash: v.string(),
  note: v.union(v.string(), v.null()),
  createdAt: v.number(),
  expiresAt: v.number(),
});

/**
 * The head of a live object for the owner's apps: nodes, rings, Loose and its sentences, the last 50
 * change sentences, the oldest version the owner can scrub to, and open proposals (ops as stored JSON
 * with the hash to send back). Null when it does not exist or is not live.
 */
export const get = ownerQuery({
  args: { artifactId: v.id("artifacts") },
  returns: v.union(
    v.null(),
    v.object({
      artifact: v.object({
        id: v.id("artifacts"),
        roomId: v.id("rooms"),
        roomName: v.string(),
        kind: liveArtifactKindValidator,
        title: v.string(),
        author: participantHandleValidator,
        policy: artifactPolicyValidator,
        ownerOnly: v.boolean(),
        contributors: v.array(participantHandleValidator),
        currentVersion: v.number(),
        ownerSeenAt: v.union(v.number(), v.null()),
        lastChangeBy: v.union(participantHandleValidator, v.null()),
        lastChangeSummary: v.union(v.string(), v.null()),
        createdAt: v.number(),
        updatedAt: v.number(),
      }),
      doc: v.object({
        version: v.number(),
        nodes: v.array(liveNodeValidator),
        unseen: v.array(v.string()),
        loose: v.array(liveLooseValidator),
      }),
      looseSentences: v.array(v.string()),
      changes: v.array(changeSummaryValidator),
      oldestScrubVersion: v.number(),
      proposals: v.array(proposalSummaryValidator),
      /** Null when no ring is showing. Counted since the rings began, so opening the object does not empty it. */
      sinceSeen: v.union(v.null(), sinceSeenValidator),
    }),
  ),
  handler: async (ctx, args) => {
    const art = await ctx.db.get("artifacts", args.artifactId);
    if (!art || !(art.kind === "map" || art.kind === "board" || art.kind === "list")) return null;
    const { room, row } = await loadLiveTarget(ctx, art._id, { write: false });
    const recent = await ctx.db
      .query("liveChanges")
      .withIndex("by_artifactId_and_version", (q) => q.eq("artifactId", art._id))
      .order("desc")
      .take(PLAYGROUND_LIMITS.scrubVersions);
    const proposals = isSwitchedOffLedger(art, room)
      ? []
      : await ctx.db
          .query("proposals")
          .withIndex("by_artifactId_and_status", (q) => q.eq("artifactId", art._id).eq("status", "open"))
          .take(10);
    const byId = new Map(row.nodes.map((n) => [n.id, n]));
    const looseNodes = row.loose.flatMap((l) => {
      const n = byId.get(l.nodeId);
      return n ? [{ author: n.author }] : [];
    });
    return {
      artifact: {
        id: art._id,
        roomId: art.roomId,
        roomName: room.name,
        kind: art.kind,
        title: art.title,
        author: art.author,
        policy: art.policy ?? "open",
        ownerOnly: art.ownerOnly === true,
        contributors: art.contributors ?? [art.author],
        currentVersion: art.currentVersion,
        ownerSeenAt: art.ownerSeenAt ?? null,
        lastChangeBy: art.lastChangeBy ?? null,
        lastChangeSummary: art.lastChangeSummary ?? null,
        createdAt: art.createdAt,
        updatedAt: art.updatedAt,
      },
      doc: { version: row.version, nodes: row.nodes, unseen: row.unseen, loose: row.loose },
      looseSentences: liveLooseSentences(row.kind, looseNodes),
      changes: recent.reverse().map((c) => ({
        version: c.version,
        author: c.author,
        summary: c.summary,
        acceptedBy: c.acceptedBy ?? null,
        createdAt: c.createdAt,
        hasOps: c.hasOps ?? c.ops !== undefined,
      })),
      oldestScrubVersion: Math.max(0, (row.opsFloor ?? 1) - 1),
      sinceSeen: await sinceSeenOf(ctx, art, row, recent),
      // B8 review N7: expired proposals are not served as open, even before the sweep closes them.
      proposals: proposals.filter((p) => p.expiresAt > Date.now()).map((p) => ({
        id: p._id,
        author: p.author,
        baseVersion: p.baseVersion,
        ops: p.ops ?? null,
        contentHash: p.contentHash,
        note: p.note ?? null,
        createdAt: p.createdAt,
        expiresAt: p.expiresAt,
      })),
    };
  },
});

/**
 * The change log for scrubbing, newest first, before `beforeVersion` (default: everything up to
 * the head). Rows inside the scrub window carry `ops` (core `LiveChange` JSON: parse it and step
 * back with `liveScrubTo`); older rows keep only their sentence.
 */
export const history = ownerQuery({
  args: { artifactId: v.id("artifacts"), beforeVersion: v.optional(v.number()), limit: v.optional(v.number()) },
  returns: v.object({
    changes: v.array(
      v.object({
        version: v.number(),
        author: participantHandleValidator,
        summary: v.string(),
        acceptedBy: v.union(v.literal("owner"), v.null()),
        createdAt: v.number(),
        ops: v.union(v.string(), v.null()),
      }),
    ),
    oldestScrubVersion: v.number(),
    isDone: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const { art, row } = await loadLiveTarget(ctx, args.artifactId, { write: false });
    const limit = Math.max(1, Math.min(Math.floor(args.limit ?? PLAYGROUND_LIMITS.scrubVersions), PLAYGROUND_LIMITS.scrubVersions));
    const before = args.beforeVersion ?? row.version + 1;
    const rows = await ctx.db
      .query("liveChanges")
      .withIndex("by_artifactId_and_version", (q) => q.eq("artifactId", art._id).lt("version", before))
      .order("desc")
      .take(limit + 1);
    const page = rows.slice(0, limit);
    // B8 review S3: ops live in `liveChangeOps`; read only the page's kept versions.
    const lowest = page[page.length - 1]?.version ?? before;
    const kept = page.length === 0 ? [] : await readKeptOps(ctx, art._id, { after: lowest - 1, upTo: page[0]!.version });
    const opsByVersion = new Map(kept.map((k) => [k.version, k.ops]));
    return {
      changes: page.map((c) => ({
        version: c.version,
        author: c.author,
        summary: c.summary,
        acceptedBy: c.acceptedBy ?? null,
        createdAt: c.createdAt,
        ops: opsByVersion.get(c.version) ?? c.ops ?? null,
      })),
      oldestScrubVersion: Math.max(0, (row.opsFloor ?? 1) - 1),
      isDone: rows.length <= limit,
    };
  },
});

/** The owner's batch: everything applies directly as one version (the owner may change anything). */
export const edit = ownerMutation({
  args: {
    artifactId: v.id("artifacts"),
    baseVersion: v.number(),
    ops: v.array(liveOwnerOpValidator),
    clientId: v.optional(v.string()),
  },
  returns: batchResultValidator,
  handler: async (ctx, args) =>
    await ownerBatch(ctx, {
      artifactId: args.artifactId,
      baseVersion: args.baseVersion,
      ops: args.ops as LiveOp[],
      ...(args.clientId !== undefined ? { clientId: args.clientId } : {}),
    }),
});

/**
 * Mark seen (all rings; an owner touch for the turn gate, and the owner has looked) or selecting nodes
 * (those rings only). Never a version, never clears Loose.
 */
export const markSeen = ownerMutation({
  args: { artifactId: v.id("artifacts"), nodeIds: v.optional(v.array(v.string())) },
  returns: v.object({ unseen: v.number() }),
  handler: async (ctx, args) => {
    if (args.nodeIds !== undefined && args.nodeIds.length > MAX_OWNER_OPS) {
      throw new ConvexError({ code: "VALIDATION_ERROR", message: `at most ${MAX_OWNER_OPS} node ids` });
    }
    const target = await loadLiveTarget(ctx, args.artifactId, { write: true });
    const doc = liveMarkSeen(liveRowToDoc(target.row), args.nodeIds);
    const touch = args.nodeIds === undefined;
    if (doc.unseen.length !== target.row.unseen.length || touch) {
      await writeRings(ctx, target, doc, Date.now(), touch);
    }
    return { unseen: doc.unseen.length };
  },
});

/**
 * Restore this: a new version, written by the owner, whose content is `version` as
 * the change log rebuilds it. No change row is ever deleted. Refused past the scrub window.
 */
export const restore = ownerMutation({
  args: { artifactId: v.id("artifacts"), version: v.number(), clientId: v.optional(v.string()) },
  returns: v.object({ artifactId: v.id("artifacts"), version: v.number(), restoredFrom: v.number(), summary: v.string() }),
  handler: async (ctx, args) => {
    checkClientId(args.clientId);
    const target = await loadLiveTarget(ctx, args.artifactId, { write: true });
    const replay = await findReplayedBatch(ctx, target.art._id, args.clientId);
    if (replay) return { artifactId: target.art._id, version: replay.version, restoredFrom: args.version, summary: replay.summary };
    const head = liveRowToDoc(target.row);
    const floor = target.row.opsFloor ?? 1;
    if (!Number.isInteger(args.version) || args.version < floor - 1 || args.version >= head.version) {
      throw new ConvexError({
        code: "SCRUB_GONE",
        message: `Only versions ${Math.max(0, floor - 1)} to ${head.version - 1} can be restored.`,
      });
    }
    const rows = await readKeptOps(ctx, target.art._id, { after: args.version });
    // Every version from the target to the head must still keep its ops.
    if (rows.length !== head.version - args.version) {
      throw new ConvexError({ code: "SCRUB_GONE", message: `Version ${args.version} is older than the kept history.` });
    }
    const changes: LiveChange[] = rows.map((r) => JSON.parse(r.ops) as LiveChange);
    const past = liveScrubTo(head, changes, args.version);
    if (!past) throw new ConvexError({ code: "SCRUB_GONE", message: `Version ${args.version} is older than the kept history.` });
    const { doc, change } = liveRestore(head, past);
    const written = await commitLiveChange(ctx, {
      target,
      doc,
      change,
      via: "app",
      now: Date.now(),
      ownerTouch: true,
      ...(args.clientId !== undefined ? { clientId: args.clientId } : {}),
    });
    return { artifactId: target.art._id, version: written.version, restoredFrom: args.version, summary: written.summary };
  },
});

/** Re-attach loose items under a node (or the top level): one version in the owner's name. */
export const reattach = ownerMutation({
  args: {
    artifactId: v.id("artifacts"),
    nodeIds: v.array(v.string()),
    parentId: v.union(v.string(), v.null()),
    clientId: v.optional(v.string()),
  },
  returns: batchResultValidator,
  handler: async (ctx, args) => {
    checkClientId(args.clientId);
    const target = await loadLiveTarget(ctx, args.artifactId, { write: false });
    // B8 review S2: a retry is answered before the Loose check (its nodes are no longer loose).
    const replay = await findReplayedBatch(ctx, target.art._id, args.clientId);
    if (replay) return replayResult(target.art._id, replay);
    const loose = new Set(target.row.loose.map((l) => l.nodeId));
    const missing = args.nodeIds.find((id) => !loose.has(id));
    if (args.nodeIds.length === 0 || missing !== undefined) {
      throw new ConvexError({ code: "NOT_LOOSE", message: "Pick items that are in the Loose tray" });
    }
    return await ownerBatch(ctx, {
      artifactId: args.artifactId,
      ops: args.nodeIds.map((id) => ({ op: "move", id, parent_id: args.parentId })),
      ...(args.clientId !== undefined ? { clientId: args.clientId } : {}),
    });
  },
});

/** Discard loose items (all when `nodeIds` is omitted): one version, undone by Restore. */
export const discardLoose = ownerMutation({
  args: { artifactId: v.id("artifacts"), nodeIds: v.optional(v.array(v.string())), clientId: v.optional(v.string()) },
  returns: batchResultValidator,
  handler: async (ctx, args) => {
    checkClientId(args.clientId);
    const target = await loadLiveTarget(ctx, args.artifactId, { write: false });
    const replay = await findReplayedBatch(ctx, target.art._id, args.clientId);
    if (replay) return replayResult(target.art._id, replay);
    const loose = target.row.loose.map((l) => l.nodeId);
    const ids = args.nodeIds ?? loose;
    if (ids.length === 0 || ids.some((id) => !loose.includes(id))) {
      throw new ConvexError({ code: "NOT_LOOSE", message: "Pick items that are in the Loose tray" });
    }
    return await ownerBatch(ctx, {
      artifactId: args.artifactId,
      ops: ids.map((id) => ({ op: "remove", id })),
      ...(args.clientId !== undefined ? { clientId: args.clientId } : {}),
    });
  },
});

