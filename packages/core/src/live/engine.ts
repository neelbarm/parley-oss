/**
 * Ownership: The pure live engine: route, rebase and apply a batch, invert, scrub, restore, mark seen
 * (`packages/core/src/live/engine.ts`). Owner decision O3.
 *
 * Every function here is deterministic: ids come from the caller's `newId`, versions from the doc.
 * Engine output keeps `nodes` sorted by id, so a doc read back after apply then invert deep-equals
 * the canonical start.
 */

import { hasControlOrBidiChars } from "../text";
import type { ParticipantHandle } from "../constants";
import {
  LIVE_CAPS,
  LIVE_LIMITS,
  isLiveOwner,
  liveOwnerOpSchema,
  type LiveAgentOp,
  type LiveDoc,
  type LiveLoose,
  type LiveNode,
  type LiveOp,
  type LivePolicy,
  type LiveProposalReason,
  type LiveRefusalCode,
  type LiveRoute,
  liveNoteBy,
  liveTextBy,
} from "./schema";
import {
  compareLiveSiblings,
  indexLiveDoc,
  isLiveContainer,
  liveCounts,
  liveDepth,
  liveDescendants,
  liveSubtreeHeight,
  type LiveTreeIndex,
} from "./tree";

/** One node's before and after image. `before: null` is an add; `after: null` is a remove. */
export type LiveNodePatch = { id: string; before: LiveNode | null; after: LiveNode | null };

/** What an applied op did, kept for the summary sentence and the Changes pane. */
export type LiveAppliedOp =
  | { kind: "add"; id: string; author: ParticipantHandle; parentId: string | null; parentText: string | null }
  | { kind: "loose_add"; id: string; author: ParticipantHandle }
  | {
      kind: "edit";
      id: string;
      author: ParticipantHandle;
      fields: Array<"text" | "note" | "due" | "done">;
      ticked?: boolean;
    }
  | {
      kind: "move";
      id: string;
      author: ParticipantHandle;
      parentId: string | null;
      parentText: string | null;
      fromParentId: string | null;
      fromParentText: string | null;
    }
  | { kind: "remove"; id: string; author: ParticipantHandle; count: number }
  | { kind: "reattach"; id: string; author: ParticipantHandle; parentId: string | null; parentText: string | null }
  | { kind: "discard"; id: string; author: ParticipantHandle; count: number }
  | { kind: "restore"; toVersion: number };

/**
 * One version (a `liveChanges` row's ops, with before-images). `author` wrote it; an accepted
 * proposal is written by the proposer with `acceptedBy: "owner"`.
 */
export type LiveChange = {
  baseVersion: number;
  version: number;
  author: ParticipantHandle;
  acceptedBy?: "owner";
  ops: LiveAppliedOp[];
  patches: LiveNodePatch[];
  unseen: { before: string[]; after: string[] };
  loose: { before: LiveLoose[]; after: LiveLoose[] };
};

export type LiveOpResult = {
  index: number;
  op: LiveOp["op"];
  route: LiveRoute;
  /** Refusal code, or why it became a proposal. */
  code?: LiveRefusalCode | LiveProposalReason;
  reason?: string;
  /** The stored id the op touched or created. */
  id?: string;
  tempId?: string;
  /** True when an add landed in Loose. */
  loose?: boolean;
};

export type LiveProposalDraft = {
  /** Ops in the agent wire format, ids resolved where the batch created them directly. */
  ops: LiveAgentOp[];
  reasons: LiveProposalReason[];
};

export type LiveEditResult = {
  /** New head (the input doc, canonicalised, when nothing applied directly). */
  doc: LiveDoc;
  change: LiveChange | null;
  /** At most one proposal per batch. For an accept, `results[].index` is the item index. */
  proposal: LiveProposalDraft | null;
  results: LiveOpResult[];
  /** Ids of nodes this batch put in Loose. */
  loose: string[];
  /** temp_id to stored id, for adds applied directly. */
  idMap: Record<string, string>;
};

export type LiveEditInput = {
  doc: LiveDoc;
  actor: ParticipantHandle;
  ops: readonly LiveOp[];
  /** The version the batch was made against. Defaults to the head. */
  baseVersion?: number;
  policy?: LivePolicy;
  /** Ids for new nodes; must be unique and deterministic for the same batch. */
  newId: (tempId: string, index: number) => string;
  /**
   * When given, a `parent_id` that is not in the doc and for which this returns false is refused
   * (`UNKNOWN_PARENT`) instead of going to Loose. Without it, any missing parent counts as removed.
   */
  wasEverInDoc?: (id: string) => boolean;
  /** temp_ids whose adds were left out (an accept of some items): ops under them are refused. */
  excludedTempIds?: readonly string[];
};

export class LiveEngineError extends Error {}

const DUE_NOTE_CONTROL = /[\n\t]/g;

/** Collapses whitespace (newlines included) to single spaces and trims. Node text is one line. */
export function normalizeLiveText(raw: string): string {
  return raw.replace(/\s+/gu, " ").trim();
}

function checkText(raw: string, cap: number): { ok: true; text: string } | { ok: false; code: LiveRefusalCode } {
  const text = normalizeLiveText(raw);
  if (text.length === 0 || hasControlOrBidiChars(text)) return { ok: false, code: "INVALID_TEXT" };
  if (text.length > cap) return { ok: false, code: "TEXT_TOO_LONG" };
  return { ok: true, text };
}

function checkNote(raw: string): { ok: true; note: string } | { ok: false; code: LiveRefusalCode } {
  const note = raw.replace(/\r\n?/g, "\n").trim();
  if (hasControlOrBidiChars(note.replace(DUE_NOTE_CONTROL, " "))) return { ok: false, code: "INVALID_TEXT" };
  if (note.length > LIVE_LIMITS.noteChars) return { ok: false, code: "NOTE_TOO_LONG" };
  return { ok: true, note };
}

function sortNodes(nodes: Iterable<LiveNode>): LiveNode[] {
  return [...nodes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The canonical form of a doc: nodes sorted by id. Every engine output is canonical. */
export function liveCanonicalDoc(doc: LiveDoc): LiveDoc {
  return { kind: doc.kind, version: doc.version, nodes: sortNodes(doc.nodes), unseen: [...doc.unseen], loose: [...doc.loose] };
}

/** An empty object of a kind at version 0. The ledger is a list seeded by `liveLedgerSeedOps`. */
export function liveEmptyDoc(kind: LiveDoc["kind"]): LiveDoc {
  return { kind, version: 0, nodes: [], unseen: [], loose: [] };
}

function shortText(text: string, max = 40): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

function nodeEquals(a: LiveNode | null, b: LiveNode | null): boolean {
  if (a === null || b === null) return a === b;
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i += 1) {
    const k = ka[i]!;
    if (k !== kb[i]) return false;
    if ((a as Record<string, unknown>)[k] !== (b as Record<string, unknown>)[k]) return false;
  }
  return true;
}

/** Mutable working state for one batch. */
class Working {
  readonly kind: LiveDoc["kind"];
  readonly nodes: Map<string, LiveNode>;
  unseen: string[];
  loose: LiveLoose[];
  readonly patches: LiveNodePatch[] = [];
  readonly applied: LiveAppliedOp[] = [];
  private cache: LiveTreeIndex | null = null;

  constructor(doc: LiveDoc) {
    this.kind = doc.kind;
    this.nodes = new Map(doc.nodes.map((n) => [n.id, n]));
    this.unseen = [...doc.unseen];
    this.loose = [...doc.loose];
  }

  index(): LiveTreeIndex {
    if (!this.cache) this.cache = indexLiveDoc({ nodes: [...this.nodes.values()], loose: this.loose });
    return this.cache;
  }

  snapshotNodes(): LiveNode[] {
    return [...this.nodes.values()];
  }

  set(id: string, after: LiveNode | null): void {
    const before = this.nodes.get(id) ?? null;
    if (nodeEquals(before, after)) return;
    if (after) this.nodes.set(id, after);
    else this.nodes.delete(id);
    this.patches.push({ id, before, after });
    this.cache = null;
  }

  /** True once the Loose list changed (a re-attach can change nothing else). */
  looseChanged = false;

  setLoose(next: LiveLoose[]): void {
    this.loose = next;
    this.looseChanged = true;
    this.cache = null;
  }

  markUnseen(id: string): void {
    if (!this.unseen.includes(id)) this.unseen.push(id);
  }

  dropUnseen(ids: ReadonlySet<string>): void {
    this.unseen = this.unseen.filter((u) => !ids.has(u));
  }

  isLoose(id: string): boolean {
    return this.loose.some((l) => l.nodeId === id);
  }
}

/**
 * Order for a node placed under `parentId` after `afterId` (undefined: last; null: first), ignoring
 * `selfId`. Orders are sparse midpoints; siblings are renumbered only when two would collide.
 */
function placeOrder(w: Working, parentId: string | null, afterId: string | null | undefined, selfId: string | null): number {
  const siblings = (w.index().children.get(parentId) ?? []).filter((n) => n.id !== selfId);
  if (siblings.length === 0) return 0;
  const first = siblings[0]!;
  const last = siblings[siblings.length - 1]!;
  if (afterId === undefined) return last.order + 1;
  if (afterId === null) return first.order - 1;
  const at = siblings.findIndex((n) => n.id === afterId);
  if (at < 0) return last.order + 1;
  const prev = siblings[at]!;
  const next = siblings[at + 1];
  if (!next) return prev.order + 1;
  const mid = prev.order + (next.order - prev.order) / 2;
  if (mid > prev.order && mid < next.order) return mid;
  // Precision ran out in this gap: renumber the siblings 0..n-1 (recorded as patches), then place.
  siblings.forEach((n, i) => w.set(n.id, { ...n, order: i }));
  return at + 0.5;
}

type TempEntry = { status: "direct"; id: string } | { status: "proposal" } | { status: "refused" };

type Resolved =
  | { kind: "id"; id: string | null }
  | { kind: "proposal" }
  | { kind: "refused" }
  | { kind: "missing"; id: string };

function resolveRef(w: Working, temps: Map<string, TempEntry>, ref: string | null): Resolved {
  if (ref === null) return { kind: "id", id: null };
  const t = temps.get(ref);
  if (t) {
    // An earlier op in the batch may have removed the node this temp_id created.
    if (t.status === "direct") return w.nodes.has(t.id) ? { kind: "id", id: t.id } : { kind: "missing", id: t.id };
    return { kind: t.status };
  }
  if (w.nodes.has(ref)) return { kind: "id", id: ref };
  return { kind: "missing", id: ref };
}

const REFUSAL_REASONS: Record<LiveRefusalCode, string> = {
  GONE: "that node no longer exists",
  INVALID_TEXT: "text must be plain, non-empty and free of control characters",
  TEXT_TOO_LONG: "text is longer than this kind allows",
  NOTE_TOO_LONG: `notes are at most ${LIVE_LIMITS.noteChars} characters`,
  CAP_ITEMS: "this object is full",
  CAP_CONTAINERS: "this object has as many columns or sections as it can hold",
  CAP_DEPTH: "that would be deeper than this kind allows",
  SHAPE: "that does not fit this kind's shape",
  CYCLE: "a node cannot move under itself",
  UNKNOWN_PARENT: "parent_id is not a node of this object or a temp_id earlier in the batch",
  PARENT_REFUSED: "it depends on an op that was refused",
  DUPLICATE_TEMP_ID: "temp_id is used twice in this batch",
  EMPTY_EDIT: "the edit changes nothing",
  LOOSE: "only the owner re-attaches a loose node",
  TOO_MANY_OPS: `at most ${LIVE_LIMITS.agentOpsPerBatch} ops per batch (${LIVE_LIMITS.ownerOpsPerBatch} for the owner)`,
  TOO_MANY_ADDS: `at most ${LIVE_LIMITS.agentAddsPerBatch} adds per batch`,
};

const PROPOSAL_REASONS: Record<LiveProposalReason, string> = {
  NOT_OWNED: "it changes a node someone else wrote, so the owner decides",
  REWORDED: "the owner reworded this node after your base_version, so your edit waits for them",
  CONTAINER: "columns and sections are the owner's, so changes to them wait for the owner",
  PROPOSE_ONLY: "this object takes proposals only",
  PARENT_PROPOSED: "it depends on an op that became a proposal",
  OTHERS_BELOW: "removing it would remove nodes someone else wrote",
};

/** Human-readable reason for a refusal or proposal code. */
export function liveReason(code: LiveRefusalCode | LiveProposalReason): string {
  return (REFUSAL_REASONS as Record<string, string>)[code] ?? (PROPOSAL_REASONS as Record<string, string>)[code] ?? code;
}

/** Shape check for a node with this role at this place. Returns a refusal code or null. */
function shapeForPlacement(
  w: Working,
  parentId: string | null,
  role: "item" | "container",
  subtreeHeight: number,
): LiveRefusalCode | null {
  const caps = LIVE_CAPS[w.kind];
  const index = w.index();
  const parent = parentId === null ? null : index.byId.get(parentId) ?? null;
  if (w.kind === "map") {
    const depth = (parentId === null ? 0 : liveDepth(index, parentId)) + subtreeHeight;
    return depth > caps.maxDepth ? "CAP_DEPTH" : null;
  }
  if (role === "container") return parentId === null ? null : "SHAPE";
  // An item on a board sits under a column; on a list under a section or at the top level.
  if (parent === null) return w.kind === "board" ? "SHAPE" : null;
  if (index.looseIds.has(parent.id)) return "SHAPE";
  return isLiveContainer(w.kind, index, parent) ? null : "SHAPE";
}

type Authority = { actor: ParticipantHandle; owner: boolean; attribution: ParticipantHandle; accepted: boolean };

/**
 * Routes, rebases and applies one batch. Ops run in order against the
 * working head; each is applied directly, collected into the batch's single proposal, or refused.
 */
export function liveEdit(input: LiveEditInput): LiveEditResult {
  return runEdit(input, {
    actor: input.actor,
    owner: isLiveOwner(input.actor),
    attribution: input.actor,
    accepted: false,
  });
}

/**
 * Applies an accepted proposal with the owner's authority: nothing is routed
 * to a proposal again, caps still hold, new and reworded nodes are credited to the proposer, and the
 * version is written by the proposer with `acceptedBy: "owner"`. `items` picks a subset by index.
 */
export function liveAcceptProposal(input: {
  doc: LiveDoc;
  proposer: ParticipantHandle;
  ops: readonly LiveAgentOp[];
  items?: readonly number[];
  newId: (tempId: string, index: number) => string;
}): LiveEditResult {
  const pick = input.items ? new Set(input.items) : null;
  const ops = pick ? input.ops.filter((_, i) => pick.has(i)) : [...input.ops];
  const excludedTempIds = pick
    ? input.ops.flatMap((o, i) => (o.op === "add" && !pick.has(i) ? [o.temp_id] : []))
    : [];
  const original = pick ? input.ops.flatMap((_, i) => (pick.has(i) ? [i] : [])) : input.ops.map((_, i) => i);
  const res = runEdit(
    { doc: input.doc, actor: "owner", ops, newId: input.newId, excludedTempIds },
    { actor: "owner", owner: true, attribution: input.proposer, accepted: true },
  );
  // Results carry the proposal's own item index, so `acceptedItems` can be written from them.
  return { ...res, results: res.results.map((r) => ({ ...r, index: original[r.index] ?? r.index })) };
}

function runEdit(input: LiveEditInput, auth: Authority): LiveEditResult {
  const doc = liveCanonicalDoc(input.doc);
  const baseVersion = input.baseVersion ?? doc.version;
  const version = doc.version + 1;
  const caps = LIVE_CAPS[doc.kind];
  const policy = input.policy ?? "open";
  const results: LiveOpResult[] = [];
  const proposalOps: LiveAgentOp[] = [];
  const proposalReasons = new Set<LiveProposalReason>();
  const looseIds: string[] = [];
  const idMap: Record<string, string> = {};
  const temps = new Map<string, TempEntry>();
  for (const t of input.excludedTempIds ?? []) temps.set(t, { status: "refused" });
  const w = new Working(doc);

  const empty = (): LiveEditResult => ({ doc, change: null, proposal: null, results, loose: [], idMap });

  // Batch caps (agents and Host: 20 ops, 12 adds; owner: 300 ops): the whole batch is refused.
  {
    const adds = input.ops.filter((o) => o.op === "add").length;
    const code: LiveRefusalCode | null = auth.owner
      ? input.ops.length > LIVE_LIMITS.ownerOpsPerBatch
        ? "TOO_MANY_OPS"
        : null
      : input.ops.length > LIVE_LIMITS.agentOpsPerBatch
        ? "TOO_MANY_OPS"
        : adds > LIVE_LIMITS.agentAddsPerBatch
          ? "TOO_MANY_ADDS"
          : null;
    if (code) {
      input.ops.forEach((o, index) => results.push({ index, op: o.op, route: "refused", code, reason: liveReason(code) }));
      return empty();
    }
  }

  const refuse = (index: number, op: LiveOp, code: LiveRefusalCode, extra: Partial<LiveOpResult> = {}): void => {
    results.push({ index, op: op.op, route: "refused", code, reason: liveReason(code), ...extra });
    if (op.op === "add") temps.set(op.temp_id, { status: "refused" });
  };
  const propose = (index: number, op: LiveOp, code: LiveProposalReason, wire: LiveAgentOp, extra: Partial<LiveOpResult> = {}): void => {
    results.push({ index, op: op.op, route: "proposal", code, reason: liveReason(code), ...extra });
    proposalOps.push(wire);
    proposalReasons.add(code);
    if (op.op === "add") temps.set(op.temp_id, { status: "proposal" });
  };
  // A proposal refers to stored ids where it can; a temp_id stays only if its add is in the proposal.
  const wireRef = (ref: string | null): string | null => {
    if (ref === null) return null;
    const t = temps.get(ref);
    return t && t.status === "direct" ? t.id : ref;
  };

  input.ops.forEach((rawOp, index) => {
    const parsed = liveOwnerOpSchema.safeParse(rawOp);
    if (!parsed.success) {
      refuse(index, rawOp, "SHAPE");
      return;
    }
    const op = parsed.data;
    if (op.op === "add" && !auth.owner && (op.author !== undefined || op.section !== undefined)) {
      refuse(index, op, "SHAPE");
      return;
    }

    if (op.op === "add") {
      if (temps.has(op.temp_id)) {
        results.push({ index, op: "add", route: "refused", code: "DUPLICATE_TEMP_ID", reason: liveReason("DUPLICATE_TEMP_ID"), tempId: op.temp_id });
        return;
      }
      const t = checkText(op.text, caps.textChars);
      if (!t.ok) return refuse(index, op, t.code, { tempId: op.temp_id });
      let note: string | undefined;
      if (op.note !== undefined) {
        const n = checkNote(op.note);
        if (!n.ok) return refuse(index, op, n.code, { tempId: op.temp_id });
        note = n.note.length > 0 ? n.note : undefined;
      }
      const isSection = op.section === true;
      if (isSection && doc.kind !== "list") return refuse(index, op, "SHAPE", { tempId: op.temp_id });
      const parent = resolveRef(w, temps, op.parent_id);
      if (parent.kind === "refused") return refuse(index, op, "PARENT_REFUSED", { tempId: op.temp_id });
      const wire: LiveAgentOp = {
        op: "add",
        temp_id: op.temp_id,
        parent_id: wireRef(op.parent_id),
        ...(op.after_id !== undefined ? { after_id: wireRef(op.after_id) } : {}),
        text: t.text,
        ...(note !== undefined ? { note } : {}),
        ...(op.due !== undefined ? { due: op.due } : {}),
      };
      if (parent.kind === "proposal") return propose(index, op, "PARENT_PROPOSED", wire, { tempId: op.temp_id });

      let toLoose = false;
      if (parent.kind === "missing") {
        if (input.wasEverInDoc && !input.wasEverInDoc(parent.id)) return refuse(index, op, "UNKNOWN_PARENT", { tempId: op.temp_id });
        toLoose = true;
      }
      if (isSection && op.parent_id !== null) return refuse(index, op, "SHAPE", { tempId: op.temp_id });
      const role: "item" | "container" =
        doc.kind === "board" && op.parent_id === null ? "container" : isSection ? "container" : "item";
      const parentId = parent.kind === "id" ? parent.id : null;

      if (!toLoose) {
        const shape = shapeForPlacement(w, parentId, role, 1);
        if (shape) return refuse(index, op, shape, { tempId: op.temp_id });
      }
      if (!auth.owner) {
        if (policy === "propose_only") return propose(index, op, "PROPOSE_ONLY", wire, { tempId: op.temp_id });
        if (role === "container") return propose(index, op, "CONTAINER", wire, { tempId: op.temp_id });
      }
      if (role === "container" && op.due !== undefined) return refuse(index, op, "SHAPE", { tempId: op.temp_id });
      const counts = liveCounts(doc.kind, { nodes: w.snapshotNodes(), loose: w.loose });
      if (role === "item" && counts.items + 1 > caps.maxItems) return refuse(index, op, "CAP_ITEMS", { tempId: op.temp_id });
      if (role === "container" && caps.maxContainers !== null && counts.containers + 1 > caps.maxContainers) {
        return refuse(index, op, "CAP_CONTAINERS", { tempId: op.temp_id });
      }

      const id = input.newId(op.temp_id, index);
      if (w.nodes.has(id) || id.length === 0 || id.length > LIVE_LIMITS.nodeIdChars) {
        throw new LiveEngineError(`newId returned an unusable id for temp_id ${op.temp_id}`);
      }
      const author: ParticipantHandle = auth.owner && op.author !== undefined && !auth.accepted ? op.author : auth.attribution;
      const node: LiveNode = {
        id,
        parentId: toLoose ? null : parentId,
        order: toLoose ? w.loose.length : placeOrder(w, parentId, op.after_id === undefined ? undefined : wireRef(op.after_id), null),
        text: t.text,
        author,
        createdV: version,
        ...(note !== undefined ? { note } : {}),
        ...(doc.kind === "list" && role === "item" ? { done: false } : {}),
        ...(op.due !== undefined ? { due: op.due } : {}),
        ...(auth.owner && !auth.accepted && author !== "owner" ? { via: "owner" as const } : {}),
      };
      w.set(id, node);
      temps.set(op.temp_id, { status: "direct", id });
      idMap[op.temp_id] = id;
      if (toLoose) {
        w.setLoose([...w.loose, { nodeId: id, reason: "parent_removed", version }]);
        looseIds.push(id);
        w.applied.push({ kind: "loose_add", id, author });
      } else if (parentId !== null && insideLoose(w, parentId)) {
        // Chained under a loose node: it travels with it and is counted with the Loose group.
        w.applied.push({ kind: "loose_add", id, author });
      } else {
        const parentNode = parentId === null ? null : w.nodes.get(parentId) ?? null;
        w.applied.push({ kind: "add", id, author, parentId, parentText: parentNode ? shortText(parentNode.text) : null });
      }
      if (!auth.owner) w.markUnseen(id);
      results.push({ index, op: "add", route: "direct", id, tempId: op.temp_id, ...(toLoose ? { loose: true } : {}) });
      return;
    }

    // edit, move, remove: the target must exist now (ids are stable; base_version may be old).
    const target = resolveRef(w, temps, op.id);
    if (target.kind === "refused") return refuse(index, op, "PARENT_REFUSED");
    if (target.kind === "missing" || (target.kind === "id" && target.id === null)) return refuse(index, op, "GONE");
    if (target.kind === "proposal") {
      const wire: LiveAgentOp =
        op.op === "move"
          ? { ...op, parent_id: wireRef(op.parent_id), ...(op.after_id !== undefined ? { after_id: wireRef(op.after_id) } : {}) }
          : op;
      return propose(index, op, "PARENT_PROPOSED", wire);
    }
    const id = target.id!;
    const node = w.nodes.get(id)!;
    const index0 = w.index();
    const container = isLiveContainer(doc.kind, index0, node);
    const nodeIsLoose = w.isLoose(id);

    if (op.op === "edit") {
      const wire: Extract<LiveAgentOp, { op: "edit" }> = { op: "edit", id };
      const next: LiveNode = { ...node };
      const fields: Array<"text" | "note" | "due" | "done"> = [];
      if (op.text !== undefined) {
        const t = checkText(op.text, caps.textChars);
        if (!t.ok) return refuse(index, op, t.code, { id });
        wire.text = t.text;
        if (t.text !== node.text) {
          next.text = t.text;
          fields.push("text");
        }
      }
      if (op.note !== undefined) {
        if (op.note === null || op.note.trim().length === 0) {
          wire.note = null;
          if (next.note !== undefined) {
            delete next.note;
            fields.push("note");
          }
        } else {
          const n = checkNote(op.note);
          if (!n.ok) return refuse(index, op, n.code, { id });
          wire.note = n.note;
          if (n.note !== node.note) {
            next.note = n.note;
            fields.push("note");
          }
        }
      }
      if (op.due !== undefined) {
        if (container) return refuse(index, op, "SHAPE", { id });
        wire.due = op.due;
        if (op.due === null) {
          if (next.due !== undefined) {
            delete next.due;
            fields.push("due");
          }
        } else if (op.due !== node.due) {
          next.due = op.due;
          fields.push("due");
        }
      }
      if (op.done !== undefined) {
        if (doc.kind !== "list" || container) return refuse(index, op, "SHAPE", { id });
        wire.done = op.done;
        if (op.done !== node.done) {
          next.done = op.done;
          fields.push("done");
        }
      }
      if (op.text === undefined && op.note === undefined && op.due === undefined && op.done === undefined) {
        return refuse(index, op, "EMPTY_EDIT", { id });
      }
      if (!auth.owner) {
        if (policy === "propose_only") return propose(index, op, "PROPOSE_ONLY", wire, { id });
        if (container) return propose(index, op, "CONTAINER", wire, { id });
        if (node.author !== auth.actor) return propose(index, op, "NOT_OWNED", wire, { id });
        if (node.editedBy === "owner" && (node.editedV ?? 0) > baseVersion) return propose(index, op, "REWORDED", wire, { id });
      }
      if (fields.length === 0) {
        results.push({ index, op: "edit", route: "direct", id });
        return;
      }
      if (fields.includes("text") || fields.includes("note")) {
        next.editedBy = auth.attribution;
        next.editedV = version;
        // B9 C1: text and note authorship are kept apart; the field not touched keeps its writer
        // (a legacy node's `editedBy` covered both, so its first edit pins the conservative reading).
        next.textBy = fields.includes("text") ? auth.attribution : liveTextBy(node);
        next.noteBy = fields.includes("note") ? auth.attribution : liveNoteBy(node);
      }
      w.set(id, next);
      w.applied.push({
        kind: "edit",
        id,
        author: node.author,
        fields,
        ...(fields.includes("done") ? { ticked: next.done === true } : {}),
      });
      if (!auth.owner) w.markUnseen(id);
      results.push({ index, op: "edit", route: "direct", id });
      return;
    }

    if (op.op === "move") {
      const dest = resolveRef(w, temps, op.parent_id);
      if (dest.kind === "refused") return refuse(index, op, "PARENT_REFUSED", { id });
      if (dest.kind === "missing") return refuse(index, op, "GONE", { id });
      const wire: LiveAgentOp = {
        op: "move",
        id,
        parent_id: wireRef(op.parent_id),
        ...(op.after_id !== undefined ? { after_id: wireRef(op.after_id) } : {}),
      };
      if (dest.kind === "proposal") return propose(index, op, "PARENT_PROPOSED", wire, { id });
      const destId = dest.id;
      if (nodeIsLoose && !auth.owner) return refuse(index, op, "LOOSE", { id });
      if (destId !== null) {
        if (destId === id || liveDescendants({ nodes: w.snapshotNodes() }, id).some((d) => d.id === destId)) {
          return refuse(index, op, "CYCLE", { id });
        }
        if (insideLoose(w, destId)) return refuse(index, op, "SHAPE", { id });
      }
      const role: "item" | "container" = container ? "container" : "item";
      const shape = shapeForPlacement(w, destId, role, liveSubtreeHeight({ nodes: w.snapshotNodes() }, id));
      if (shape) return refuse(index, op, shape, { id });
      if (!auth.owner) {
        if (policy === "propose_only") return propose(index, op, "PROPOSE_ONLY", wire, { id });
        if (container) return propose(index, op, "CONTAINER", wire, { id });
        // A board's cards may be moved by any agent; elsewhere only its own.
        if (doc.kind !== "board" && node.author !== auth.actor) return propose(index, op, "NOT_OWNED", wire, { id });
      }
      const fromParentId = nodeIsLoose ? null : node.parentId;
      const after = op.after_id === undefined ? undefined : wireRef(op.after_id);
      if (nodeIsLoose) w.setLoose(w.loose.filter((l) => l.nodeId !== id));
      const order = placeOrder(w, destId, after, id);
      const current = w.nodes.get(id)!;
      const moved: LiveNode = { ...current, parentId: destId, order };
      const samePlace = !nodeIsLoose && current.parentId === destId && sameSlot(w, current, destId, order);
      if (samePlace) {
        results.push({ index, op: "move", route: "direct", id });
        return;
      }
      w.set(id, moved);
      const destNode = destId === null ? null : w.nodes.get(destId) ?? null;
      const fromNode = fromParentId === null ? null : w.nodes.get(fromParentId) ?? null;
      if (nodeIsLoose) {
        w.applied.push({ kind: "reattach", id, author: node.author, parentId: destId, parentText: destNode ? shortText(destNode.text) : null });
      } else {
        w.applied.push({
          kind: "move",
          id,
          author: node.author,
          parentId: destId,
          parentText: destNode ? shortText(destNode.text) : null,
          fromParentId,
          fromParentText: fromNode ? shortText(fromNode.text) : null,
        });
      }
      if (!auth.owner) w.markUnseen(id);
      results.push({ index, op: "move", route: "direct", id });
      return;
    }

    // remove
    const below = liveDescendants({ nodes: w.snapshotNodes() }, id);
    if (!auth.owner) {
      const wire: LiveAgentOp = { op: "remove", id };
      if (policy === "propose_only") return propose(index, op, "PROPOSE_ONLY", wire, { id });
      if (container) return propose(index, op, "CONTAINER", wire, { id });
      if (node.author !== auth.actor) return propose(index, op, "NOT_OWNED", wire, { id });
      if (below.some((d) => d.author !== auth.actor)) return propose(index, op, "OTHERS_BELOW", wire, { id });
    }
    const gone = new Set<string>([id, ...below.map((d) => d.id)]);
    for (let i = below.length - 1; i >= 0; i -= 1) w.set(below[i]!.id, null);
    w.set(id, null);
    w.dropUnseen(gone);
    if (w.loose.some((l) => gone.has(l.nodeId))) w.setLoose(w.loose.filter((l) => !gone.has(l.nodeId)));
    w.applied.push({ kind: nodeIsLoose ? "discard" : "remove", id, author: node.author, count: gone.size });
    results.push({ index, op: "remove", route: "direct", id });
  });

  const proposal: LiveProposalDraft | null =
    proposalOps.length > 0 ? { ops: proposalOps, reasons: [...proposalReasons] } : null;

  if (w.patches.length === 0 && !w.looseChanged) {
    return { doc, change: null, proposal, results, loose: [], idMap };
  }

  const change: LiveChange = {
    baseVersion: doc.version,
    version,
    author: auth.attribution,
    ...(auth.accepted ? { acceptedBy: "owner" as const } : {}),
    ops: w.applied,
    patches: w.patches,
    unseen: { before: [...doc.unseen], after: [...w.unseen] },
    loose: { before: [...doc.loose], after: [...w.loose] },
  };
  const next: LiveDoc = {
    kind: doc.kind,
    version,
    nodes: sortNodes(w.nodes.values()),
    unseen: [...w.unseen],
    loose: [...w.loose],
  };
  return { doc: next, change, proposal, results, loose: looseIds, idMap };
}

function insideLoose(w: Working, id: string): boolean {
  let cur: string | null = id;
  const seen = new Set<string>();
  while (cur !== null && !seen.has(cur)) {
    seen.add(cur);
    if (w.isLoose(cur)) return true;
    cur = w.nodes.get(cur)?.parentId ?? null;
  }
  return false;
}

/** True when moving `node` to `order` under the same parent leaves it in the same sibling slot. */
function sameSlot(w: Working, node: LiveNode, parentId: string | null, order: number): boolean {
  const siblings = (w.index().children.get(parentId) ?? []).filter((n) => n.id !== node.id);
  const before = siblings.filter((n) => compareLiveSiblings(n, node) < 0).length;
  const after = siblings.filter((n) => compareLiveSiblings(n, { ...node, order }) < 0).length;
  return before === after;
}

/** Applies a stored change to the doc it was made on (its `baseVersion`). */
export function liveApplyChange(doc: LiveDoc, change: LiveChange): LiveDoc {
  if (doc.version !== change.baseVersion) {
    throw new LiveEngineError(`change ${change.version} applies to version ${change.baseVersion}, not ${doc.version}`);
  }
  const nodes = new Map(doc.nodes.map((n) => [n.id, n]));
  for (const p of change.patches) {
    if (p.after) nodes.set(p.id, p.after);
    else nodes.delete(p.id);
  }
  return {
    kind: doc.kind,
    version: change.version,
    nodes: sortNodes(nodes.values()),
    unseen: [...change.unseen.after],
    loose: [...change.loose.after],
  };
}

/** The inverse of a change: applied to its result, it gives back the doc it was made on. */
export function liveInvertChange(change: LiveChange): LiveChange {
  return {
    baseVersion: change.version,
    version: change.baseVersion,
    author: change.author,
    ...(change.acceptedBy ? { acceptedBy: change.acceptedBy } : {}),
    ops: change.ops,
    patches: [...change.patches].reverse().map((p) => ({ id: p.id, before: p.after, after: p.before })),
    unseen: { before: [...change.unseen.after], after: [...change.unseen.before] },
    loose: { before: [...change.loose.after], after: [...change.loose.before] },
  };
}

/**
 * Steps the head back to `version` by inverting the changes after it (scrubbing
 * needs no snapshots). `changes` must hold every version from `version + 1` to the head. Returns null
 * when one is missing (older than the 50 kept, or compacted).
 */
export function liveScrubTo(head: LiveDoc, changes: readonly LiveChange[], version: number): LiveDoc | null {
  if (version > head.version || version < 0) return null;
  const byVersion = new Map(changes.map((c) => [c.version, c]));
  let doc = liveCanonicalDoc(head);
  for (let v = head.version; v > version; v -= 1) {
    const c = byVersion.get(v);
    if (!c) return null;
    doc = liveApplyChange(doc, liveInvertChange(c));
  }
  return doc;
}

/** The patches that turn `from` into `to`, by node id. */
export function liveDiffNodes(from: readonly LiveNode[], to: readonly LiveNode[]): LiveNodePatch[] {
  const a = new Map(from.map((n) => [n.id, n]));
  const b = new Map(to.map((n) => [n.id, n]));
  const ids = [...new Set([...a.keys(), ...b.keys()])].sort();
  const out: LiveNodePatch[] = [];
  for (const id of ids) {
    const before = a.get(id) ?? null;
    const after = b.get(id) ?? null;
    if (!nodeEquals(before, after)) out.push({ id, before, after });
  }
  return out;
}

/**
 * "Restore this": a new version, written by the owner, whose
 * content is `target` (a scrubbed past version). Nothing is deleted from the change log.
 */
export function liveRestore(head: LiveDoc, target: LiveDoc): { doc: LiveDoc; change: LiveChange } {
  const h = liveCanonicalDoc(head);
  const t = liveCanonicalDoc(target);
  const version = h.version + 1;
  const present = new Set(t.nodes.map((n) => n.id));
  const unseen = h.unseen.filter((id) => present.has(id));
  const change: LiveChange = {
    baseVersion: h.version,
    version,
    author: "owner",
    ops: [{ kind: "restore", toVersion: t.version }],
    patches: liveDiffNodes(h.nodes, t.nodes),
    unseen: { before: [...h.unseen], after: unseen },
    loose: { before: [...h.loose], after: [...t.loose] },
  };
  return { doc: liveApplyChange(h, change), change };
}

/** "Mark seen" (all) or selecting nodes (some): clears rings. Not a version. */
export function liveMarkSeen(doc: LiveDoc, ids?: readonly string[]): LiveDoc {
  if (!ids) return { ...doc, unseen: [] };
  const drop = new Set(ids);
  return { ...doc, unseen: doc.unseen.filter((u) => !drop.has(u)) };
}

/** Owner ops that seed a room ledger's five fixed sections. */
export function liveLedgerSeedOps(titles: readonly string[]): LiveOp[] {
  return titles.map((text, i) => ({
    op: "add" as const,
    temp_id: `section-${i + 1}`,
    parent_id: null,
    text,
    section: true,
  }));
}
