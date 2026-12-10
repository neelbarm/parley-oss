// Ownership: tolerant readers for the live-objects owner API. The facts a screen is drawn from (ids, versions, node structure)
// must parse or the value is dropped; display fields fall back. A garbled node is dropped with its descendants, so a bad row
// can never make a tree that points nowhere.
import { liveAgentOpSchema, liveNodeSchema, PARTICIPANT_HANDLES, type LiveDoc, type LiveNode, type LiveShapeNode } from "@parley/core";
import { z } from "zod";
import type { DocumentDiff, LiveHistory, LiveProposalItem, LiveProposalView, LiveSinceSeen } from "./types";

const handle = z.enum(PARTICIPANT_HANDLES);
const kind = z.enum(["map", "board", "list"]);

const sinceAuthor = z
  .object({
    author: handle,
    versions: z.number().catch(0),
    added: z.number().catch(0),
    moved: z.number().catch(0),
    reworded: z.number().catch(0),
    edited: z.number().catch(0),
    ticked: z.number().catch(0),
    unticked: z.number().catch(0),
    removed: z.number().catch(0),
  })
  .passthrough();

const movedFromRow = z.object({ nodeId: z.string(), fromParentId: z.string().nullable().catch(null), fromText: z.string().nullable().catch(null), by: handle.catch("host") }).passthrough();

/** `live.get.sinceSeen`: read row by row, so one garbled author or move never drops the notice. Anything else reads as absent (the old count). */
export function parseSinceSeen(raw: unknown): LiveSinceSeen | null {
  const p = z.object({ since: z.number(), complete: z.boolean().catch(false), byAuthor: z.array(z.unknown()).catch([]), movedFrom: z.array(z.unknown()).catch([]) }).passthrough().safeParse(raw);
  if (!p.success) return null;
  const byAuthor = p.data.byAuthor.flatMap((a) => {
    const r = sinceAuthor.safeParse(a);
    if (!r.success) return [];
    const { author, versions, added, moved, reworded, edited, ticked, unticked, removed } = r.data;
    return [{ author, versions, added, moved, reworded, edited, ticked, unticked, removed }];
  });
  const movedFrom = p.data.movedFrom.flatMap((m) => {
    const r = movedFromRow.safeParse(m);
    return r.success ? [{ nodeId: r.data.nodeId, fromParentId: r.data.fromParentId, fromText: r.data.fromText, by: r.data.by }] : [];
  });
  return { since: p.data.since, complete: p.data.complete, byAuthor, movedFrom };
}

const nodeRaw = z.object({ id: z.string(), parentId: z.string().nullable() }).passthrough();

/** Nodes that parse, minus any whose parent chain does not reach the top level or a loose node. */
export function parseNodes(raw: unknown, looseIds: ReadonlySet<string> = new Set()): LiveNode[] {
  if (!Array.isArray(raw)) return [];
  const ok: LiveNode[] = [];
  for (const r of raw) {
    if (!nodeRaw.safeParse(r).success) continue;
    const p = liveNodeSchema.safeParse(r);
    if (p.success) ok.push(p.data);
  }
  const byId = new Map(ok.map((n) => [n.id, n]));
  const reaches = (n: LiveNode): boolean => {
    let cur: LiveNode | undefined = n;
    for (let i = 0; i < 12 && cur; i += 1) {
      if (cur.parentId === null || looseIds.has(cur.id)) return true;
      cur = byId.get(cur.parentId);
    }
    return false;
  };
  return ok.filter(reaches);
}

const metaSchema = z
  .object({
    id: z.string(),
    roomId: z.string(),
    roomName: z.string().catch(""),
    kind,
    title: z.string().catch("Untitled"),
    author: handle.catch("host"),
    ownerOnly: z.boolean().catch(false),
    contributors: z.array(handle).catch([]),
    currentVersion: z.number().catch(1),
    ownerSeenAt: z.number().nullable().catch(null),
    lastChangeBy: handle.nullable().catch(null),
    lastChangeSummary: z.string().nullable().catch(null),
    createdAt: z.number().catch(0),
    updatedAt: z.number().catch(0),
  })
  .passthrough();

const changeRow = z
  .object({
    version: z.number(),
    author: handle.catch("host"),
    summary: z.string().catch(""),
    acceptedBy: z.literal("owner").nullable().catch(null),
    createdAt: z.number().catch(0),
    hasOps: z.boolean().catch(false),
  })
  .passthrough();

const proposalRow = z
  .object({
    id: z.string(),
    author: handle.catch("host"),
    baseVersion: z.number().catch(0),
    ops: z.string().nullable().catch(null),
    contentHash: z.string(),
    note: z.string().nullable().catch(null),
    createdAt: z.number().catch(0),
    expiresAt: z.number().catch(0),
  })
  .passthrough();

/** The stored ops of a proposal as items the owner can pick, one per op, by index. Unreadable JSON gives no items. */
export function proposalItems(opsJson: string | null): LiveProposalItem[] {
  if (opsJson === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(opsJson);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: LiveProposalItem[] = [];
  parsed.forEach((raw, index) => {
    const p = liveAgentOpSchema.safeParse(raw);
    if (!p.success) return;
    const o = p.data;
    if (o.op === "add") out.push({ index, op: "add", targetId: o.parent_id, text: o.text, ...(o.note !== undefined ? { note: o.note } : {}), parentId: o.parent_id });
    else if (o.op === "edit")
      out.push({
        index,
        op: "edit",
        targetId: o.id,
        ...(o.text !== undefined ? { text: o.text } : {}),
        ...(o.note !== undefined ? { note: o.note } : {}),
        ...(o.done !== undefined ? { done: o.done } : {}),
      });
    else if (o.op === "move") out.push({ index, op: "move", targetId: o.id, parentId: o.parent_id });
    else out.push({ index, op: "remove", targetId: o.id });
  });
  return out;
}

export function toProposalView(p: z.infer<typeof proposalRow>): LiveProposalView {
  return { ...p, items: proposalItems(p.ops), opsJson: p.ops };
}

export const liveObjectSchema = z
  .object({
    artifact: metaSchema,
    doc: z
      .object({
        version: z.number(),
        nodes: z.array(z.unknown()),
        unseen: z.array(z.string()).catch([]),
        loose: z.array(z.object({ nodeId: z.string(), reason: z.string().catch(""), version: z.number().catch(0) }).passthrough()).catch([]),
      })
      .passthrough(),
    looseSentences: z.array(z.string()).catch([]),
    changes: z.array(z.unknown()).catch([]),
    oldestScrubVersion: z.number().catch(1),
    proposals: z.array(z.unknown()).catch([]),
    sinceSeen: z.unknown().optional(),
  })
  .passthrough()
  .nullable();

export function parseLiveObject(raw: unknown) {
  const p = liveObjectSchema.safeParse(raw);
  if (!p.success || p.data === null) return null;
  const d = p.data;
  const looseIds = new Set(d.doc.loose.map((l) => l.nodeId));
  const nodes = parseNodes(d.doc.nodes, looseIds);
  const present = new Set(nodes.map((n) => n.id));
  const doc: LiveDoc = {
    kind: d.artifact.kind,
    version: d.doc.version,
    nodes,
    unseen: d.doc.unseen.filter((id) => present.has(id)),
    loose: d.doc.loose.filter((l) => present.has(l.nodeId)).map((l) => ({ nodeId: l.nodeId, reason: l.reason, version: l.version })),
  };
  const changes = d.changes.flatMap((c) => {
    const r = changeRow.safeParse(c);
    return r.success ? [r.data] : [];
  });
  const proposals = d.proposals.flatMap((c) => {
    const r = proposalRow.safeParse(c);
    return r.success ? [toProposalView(r.data)] : [];
  });
  return {
    artifact: {
      id: d.artifact.id,
      roomId: d.artifact.roomId,
      roomName: d.artifact.roomName,
      kind: d.artifact.kind,
      title: d.artifact.title,
      author: d.artifact.author,
      ownerOnly: d.artifact.ownerOnly,
      contributors: d.artifact.contributors,
      currentVersion: d.artifact.currentVersion,
      ownerSeenAt: d.artifact.ownerSeenAt,
      lastChangeBy: d.artifact.lastChangeBy,
      lastChangeSummary: d.artifact.lastChangeSummary,
      createdAt: d.artifact.createdAt,
      updatedAt: d.artifact.updatedAt,
    },
    doc,
    looseSentences: d.looseSentences,
    changes,
    oldestScrubVersion: d.oldestScrubVersion,
    proposals,
    sinceSeen: parseSinceSeen(d.sinceSeen),
  };
}

export const batchResultSchema = z
  .object({
    artifactId: z.string(),
    version: z.number(),
    changed: z.boolean().catch(false),
    summary: z.string().nullable().catch(null),
    results: z
      .array(
        z
          .object({
            index: z.number(),
            op: z.string().catch(""),
            route: z.enum(["direct", "proposal", "refused"]).catch("refused"),
            code: z.string().optional(),
            reason: z.string().optional(),
            id: z.string().optional(),
            tempId: z.string().optional(),
            loose: z.boolean().optional(),
          })
          .passthrough(),
      )
      .catch([]),
    idMap: z.array(z.object({ tempId: z.string(), id: z.string() })).catch([]),
    loose: z.array(z.string()).catch([]),
  })
  .passthrough();

export const restoreResultSchema = z
  .object({ artifactId: z.string(), version: z.number(), restoredFrom: z.number(), summary: z.string().catch("") })
  .passthrough();

export const historySchema = z
  .object({
    changes: z
      .array(
        z
          .object({
            version: z.number(),
            author: handle.catch("host"),
            summary: z.string().catch(""),
            acceptedBy: z.literal("owner").nullable().catch(null),
            createdAt: z.number().catch(0),
            ops: z.string().nullable().catch(null),
          })
          .passthrough(),
      )
      .catch([]),
    oldestScrubVersion: z.number().catch(1),
    isDone: z.boolean().catch(true),
  })
  .passthrough();

export function parseHistory(raw: unknown): LiveHistory {
  const p = historySchema.safeParse(raw);
  return p.success ? p.data : { changes: [], oldestScrubVersion: 1, isDone: true };
}

export const proposalResultSchema = z
  .object({
    status: z.string(),
    version: z.number().nullable().catch(null),
    acceptedItems: z.array(z.number()).catch([]),
    summary: z.string().nullable().catch(null),
  })
  .passthrough();

export const requestRowSchema = z
  .object({
    requestId: z.string(),
    target: handle,
    kind: z.enum(["expand", "critique"]),
    nodeId: z.string().nullable().catch(null),
    note: z.string().nullable().catch(null),
    status: z.string().catch("open"),
    createdAt: z.number().catch(0),
    expiresAt: z.number().catch(0),
    fulfilledAt: z.number().nullable().catch(null),
    usualGapMs: z.number().nullable().catch(null),
  })
  .passthrough();

export const requestCreatedSchema = z.object({ requestId: z.string(), created: z.boolean().catch(true), expiresAt: z.number().catch(0) }).passthrough();

export const enabledSchema = z.object({ enabled: z.boolean() }).passthrough();

const shapeNode = z
  .object({
    depth: z.number(),
    parent: z.number(),
    author: handle.catch("host"),
    unseen: z.boolean().catch(false),
    text: z.string().catch(""),
    done: z.boolean().optional(),
  })
  .passthrough();

export const shelfRowSchema = z
  .object({
    id: z.string(),
    kind: z.string(),
    thumb: z
      .object({
        live: z
          .object({
            version: z.number().catch(0),
            items: z.number().catch(0),
            containers: z.number().catch(0),
            loose: z.number().catch(0),
            unseen: z.number().catch(0),
            nodes: z.array(z.unknown()).catch([]),
          })
          .passthrough()
          .nullable()
          .catch(null),
      })
      .passthrough()
      .catch({ live: null }),
    changedSinceSeen: z.boolean().catch(false),
    openProposals: z.number().catch(0),
    lastChangeSummary: z.string().nullable().catch(null),
    lastChangeBy: handle.nullable().catch(null),
    lastChangeAt: z.number().nullable().catch(null),
    ownerSeenAt: z.number().nullable().catch(null),
    changesSinceSeen: z.number().catch(0),
  })
  .passthrough();

export const shelfPageSchema = z.object({ table: z.array(z.unknown()).catch([]), page: z.array(z.unknown()).catch([]) }).passthrough();

export function parseShapeNodes(raw: unknown[]): LiveShapeNode[] {
  return raw.flatMap((n) => {
    const p = shapeNode.safeParse(n);
    if (!p.success) return [];
    const { depth, parent, author, unseen, text, done } = p.data;
    return [{ depth, parent, author, unseen, text, ...(done !== undefined ? { done } : {}) }];
  });
}

export const proposalListRowSchema = z
  .object({
    proposalId: z.string(),
    artifactId: z.string(),
    author: handle.catch("host"),
    baseVersion: z.number().catch(0),
    kind: z.enum(["ops", "content"]),
    contentHash: z.string(),
    note: z.string().nullable().catch(null),
    status: z.string(),
    acceptedItems: z.array(z.number()).nullable().catch(null),
    createdAt: z.number().catch(0),
    resolvedAt: z.number().nullable().catch(null),
    expiresAt: z.number().catch(0),
  })
  .passthrough();

const docDiffItem = z
  .object({
    index: z.number(),
    op: z.enum(["replace", "add", "remove"]),
    unitKind: z.string().catch("paragraph"),
    beforeText: z.string().nullable().catch(null),
    afterText: z.string().nullable().catch(null),
    conflict: z.boolean().catch(false),
    conflictReason: z.string().nullable().catch(null),
  })
  .passthrough();

export const documentDiffSchema = z
  .object({
    proposalId: z.string(),
    artifactId: z.string(),
    author: handle.catch("host"),
    status: z.string().catch("open"),
    baseVersion: z.number(),
    currentVersion: z.number(),
    contentHash: z.string(),
    note: z.string().nullable().catch(null),
    createdAt: z.number().catch(0),
    expiresAt: z.number().catch(0),
    baseAvailable: z.boolean().catch(false),
    rebased: z.boolean().catch(false),
    coarse: z.boolean().catch(false),
    items: z.array(z.unknown()),
  })
  .passthrough()
  .nullable();

/**
 * The diff as the screen reads it, or `null` when the server says there is none. Fails closed: a diff or any item the screen cannot
 * read throws, because Accept all sends no picks and the server would apply an item the owner was never shown. The server's own indexes stay
 * (picks are by `index`).
 */
export function parseDocumentDiff(raw: unknown): DocumentDiff | null {
  if (raw === null) return null;
  const p = documentDiffSchema.safeParse(raw);
  if (!p.success || p.data === null) throw new Error("Couldn't read these suggestions.");
  const d = p.data;
  const items = d.items.map((x) => {
    const r = docDiffItem.safeParse(x);
    if (!r.success) throw new Error("Couldn't read these suggestions.");
    const { index, op, unitKind, beforeText, afterText, conflict, conflictReason } = r.data;
    return { index, op, unitKind, beforeText, afterText, conflict, conflictReason };
  });
  return {
    proposalId: d.proposalId,
    artifactId: d.artifactId,
    author: d.author,
    status: d.status,
    baseVersion: d.baseVersion,
    currentVersion: d.currentVersion,
    contentHash: d.contentHash,
    note: d.note,
    createdAt: d.createdAt,
    expiresAt: d.expiresAt,
    baseAvailable: d.baseAvailable,
    rebased: d.rebased,
    coarse: d.coarse,
    items,
  };
}

export const ledgerStateSchema = z
  .object({ roomId: z.string(), enabled: z.boolean(), artifactId: z.string().nullable().catch(null), version: z.number().nullable().catch(null) })
  .passthrough();
