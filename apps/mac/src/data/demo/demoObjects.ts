// Ownership: the demo port for maps, boards and lists. It runs the real core engine in memory (`liveEdit`, `liveAcceptProposal`,
// `liveScrubTo`, `liveRestore`, `liveMarkSeen`), so demo mode, the tests and the shots all behave as the server does: batches rebase,
// agent adds under a removed node go to Loose, an agent's change to someone else's node becomes a proposal, a retried `clientId`
// answers with the first result, and every version keeps its change for scrubbing.
import {
  PLAYGROUND_LIMITS,
  composeDocument,
  diffDocument,
  liveAcceptProposal,
  liveChangeSummary,
  liveCreatedSummary,
  liveEdit,
  liveEmptyDoc,
  liveIdCouldHaveExisted,
  liveLooseSentences,
  liveMarkSeen,
  liveNodeId,
  liveRestore,
  liveScrubTo,
  liveShape,
  liveTallyOps,
  type LiveChange,
  type LiveDoc,
  type LiveEditResult,
  type InlineArtifactKind,
  type LiveOp,
  type ParticipantHandle,
} from "@parley/core";
import { proposalItems } from "../objects/schemas";
import type {
  DocumentDiff,
  LedgerState,
  LiveArtifactMeta,
  LiveBatchResult,
  LiveChangeRow,
  LiveCreateInput,
  LiveEditInput,
  LiveHistory,
  LiveKind,
  LiveObjectData,
  LiveProposalAnswer,
  LiveProposalResult,
  LiveProposalView,
  LiveRequestInput,
  LiveRequestRow,
  LiveRestoreResult,
  LiveShelfEntry,
  LiveSinceSeen,
  ObjectsPort,
  ProposalListRow,
} from "../objects/types";

const MIN = 60_000;
const LEDGER_SECTIONS = ["Purpose", "Decisions", "Who is doing what", "Open questions", "Facts to remember"] as const;
const nameFor = (h: ParticipantHandle): string => h.charAt(0).toUpperCase() + h.slice(1);
const REQUEST_TTL = 48 * 60 * MIN;
const PROPOSAL_TTL = 14 * 24 * 60 * MIN;

type StoredChange = { change: LiveChange; summary: string; createdAt: number; clientId?: string; idMap: Record<string, string> };
type StoredProposal = {
  id: string;
  author: ParticipantHandle;
  baseVersion: number;
  opsJson: string;
  contentHash: string;
  note: string | null;
  createdAt: number;
  expiresAt: number;
  status: "open" | "accepted" | "partly" | "rejected" | "stale" | "expired" | "withdrawn";
};
/** A suggested document edit (B10): the whole proposed text, as the server keeps it. Its diff is computed against the head when asked. */
type DocProposal = {
  id: string;
  artifactId: string;
  kind: InlineArtifactKind;
  author: ParticipantHandle;
  baseVersion: number;
  base: string | null;
  proposed: string;
  contentHash: string;
  note: string | null;
  createdAt: number;
  expiresAt: number;
  status: "open" | "accepted" | "partly" | "rejected" | "stale" | "expired";
  acceptedItems: number[] | null;
  resolvedAt: number | null;
};
type Obj = {
  meta: LiveArtifactMeta;
  doc: LiveDoc;
  changes: StoredChange[];
  proposals: StoredProposal[];
  requests: LiveRequestRow[];
  removed: Set<string>;
  lastOwnerTouchAt: number;
  /** When the rings began (`unseen` went from empty to not empty); null while none shows. */
  unseenSince: number | null;
  replay: Map<string, LiveBatchResult | LiveRestoreResult>;
  /** The room's ledger (B10): agents' ops are all proposals while it is on, whatever else the list allows. */
  ledgerOf?: string;
};

/** A hash a demo proposal is answered with: the same function over the same ops always gives the same string. */
export function demoHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `demo-${h.toString(16)}-${text.length}`;
}

export type DemoObjectHost = {
  /** The room's card changed (version, time): the host republishes its artifact summary. */
  summaryChanged?: (roomId: string, id: string, patch: { title: string; kind: LiveKind; author: ParticipantHandle; currentVersion: number; createdAt: number; updatedAt: number }) => void;
  now?: () => number;
  /** How long after "Ask Duet to expand" the demo agent checks in and answers. 0 or less: never. */
  answerAfterMs?: number;
  /** A suggested document's head (kind, version, text) and the text of an older version; null when the document is gone. */
  docText?: (artifactId: string, version?: number) => { kind: InlineArtifactKind; version: number; text: string } | null;
  /** Writes `text` as the document's next version, credited to `credit`, accepted by the owner. Returns the new version. */
  docWrite?: (artifactId: string, text: string, credit: ParticipantHandle) => number;
  /** The room's ledger went on (its artifact id) or off (null). */
  ledgerChanged?: (roomId: string, artifactId: string | null) => void;
};

export type DemoSeedItem = { id: string; roomId: string; roomName: string; kind: LiveKind; title: string; author: ParticipantHandle; version: number; createdAt: number; updatedAt: number };

const REFUSE = (code: string, message: string): never => {
  throw Object.assign(new Error(message), { code });
};

export class DemoObjects implements ObjectsPort {
  private enabled = false;
  private readonly enabledWatchers = new Set<(on: boolean) => void>();
  private readonly objects = new Map<string, Obj>();
  private readonly watchers = new Map<string, Set<() => void>>();
  private readonly shelfWatchers = new Set<() => void>();
  private nextId = 1;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly docProposals = new Map<string, DocProposal>();
  private readonly ledgerByRoom = new Map<string, string>();

  constructor(private readonly host: DemoObjectHost = {}) {}

  private now = (): number => this.host.now?.() ?? Date.now();

  /** Demo/test helper: clears timers. */
  stop(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  // ------------------------------------------------------------------ seeding

  /** Builds the three demo objects by running real batches through the engine; returns the cards the rooms show. */
  seed(now: number): DemoSeedItem[] {
    this.objects.clear();
    this.nextId = 1;
    this.docProposals.clear();
    this.ledgerByRoom.clear();
    const items: DemoSeedItem[] = [];
    for (const build of [buildKyotoMap, buildFlatBoard, buildWeekList, buildLedger]) {
      const o = build(this, now);
      items.push({
        id: o.meta.id,
        roomId: o.meta.roomId,
        roomName: o.meta.roomName,
        kind: o.meta.kind,
        title: o.meta.title,
        author: o.meta.author,
        version: o.doc.version,
        createdAt: o.meta.createdAt,
        updatedAt: o.meta.updatedAt,
      });
    }
    return items;
  }

  /** Seeding steps (used by the builders below). */
  startObject(spec: { roomId: string; roomName: string; kind: LiveKind; title: string; at: number; ops?: LiveOp[] }): Obj {
    const id = `live-${spec.kind}-${this.nextId++}`;
    const meta: LiveArtifactMeta = {
      id,
      roomId: spec.roomId,
      roomName: spec.roomName,
      kind: spec.kind,
      title: spec.title,
      author: "owner",
      ownerOnly: false,
      contributors: ["owner"],
      currentVersion: 0,
      ownerSeenAt: spec.at,
      lastChangeBy: null,
      lastChangeSummary: null,
      createdAt: spec.at,
      updatedAt: spec.at,
    };
    const o: Obj = { meta, doc: liveEmptyDoc(spec.kind), changes: [], proposals: [], requests: [], removed: new Set(), lastOwnerTouchAt: spec.at, unseenSince: null, replay: new Map() };
    this.objects.set(id, o);
    this.commit(o, "owner", spec.ops ?? [], { at: spec.at, created: true });
    return o;
  }

  /** One batch by `actor` at `at`, through the engine. Agents' batches rebase onto `baseVersion` (default: the head). */
  step(o: Obj, actor: ParticipantHandle, ops: LiveOp[], at: number, opts: { baseVersion?: number; note?: string; clientId?: string } = {}): LiveEditResult {
    return this.commit(o, actor, ops, { at, ...opts });
  }

  /** The owner looked: rings stay, `ownerSeenAt` moves. */
  seen(o: Obj, at: number): void {
    o.meta.ownerSeenAt = at;
  }

  request(o: Obj, target: ParticipantHandle, kind: "expand" | "critique", at: number, nodeId?: string): void {
    o.requests.push({ requestId: `req-${o.requests.length + 1}-${o.meta.id}`, target, kind, nodeId: nodeId ?? null, note: null, status: "open", createdAt: at, expiresAt: at + REQUEST_TTL, fulfilledAt: null, usualGapMs: 60 * MIN });
  }

  private commit(o: Obj, actor: ParticipantHandle, ops: LiveOp[], opts: { at: number; created?: boolean; baseVersion?: number; note?: string; clientId?: string }): LiveEditResult {
    const version = o.doc.version + 1;
    const res = liveEdit({
      doc: o.doc,
      actor,
      ops,
      baseVersion: opts.baseVersion ?? o.doc.version,
      ...(o.ledgerOf ? { policy: "propose_only" as const } : {}),
      newId: (_t, i) => liveNodeId(version, i),
      wasEverInDoc: (id) => o.removed.has(id) && liveIdCouldHaveExisted(id, o.doc.version),
    });
    if (res.proposal) {
      const opsJson = JSON.stringify(res.proposal.ops);
      o.proposals.push({
        id: `prop-${o.proposals.length + 1}-${o.meta.id}`,
        author: actor,
        baseVersion: res.change ? res.doc.version : o.doc.version,
        opsJson,
        contentHash: demoHash(opsJson),
        note: opts.note ?? null,
        createdAt: opts.at,
        expiresAt: opts.at + PROPOSAL_TTL,
        status: "open",
      });
    }
    if (res.change) {
      const change = res.change;
      for (const p of change.patches) {
        if (p.before !== null && p.after === null) o.removed.add(p.id);
        if (p.before === null && p.after !== null) o.removed.delete(p.id);
      }
      const summary = opts.created
        ? liveCreatedSummary(o.meta.kind, actor, change.patches.filter((p) => p.before === null).length)
        : liveChangeSummary(o.meta.kind, change);
      o.changes.push({ change, summary, createdAt: opts.at, ...(opts.clientId ? { clientId: opts.clientId } : {}), idMap: res.idMap });
      const hadRings = o.doc.unseen.length > 0;
      o.doc = res.doc;
      if (!hadRings && o.doc.unseen.length > 0) o.unseenSince = opts.at;
      o.meta.currentVersion = res.doc.version;
      o.meta.updatedAt = opts.at;
      o.meta.lastChangeBy = actor;
      o.meta.lastChangeSummary = summary;
      if (!o.meta.contributors.includes(actor)) o.meta.contributors = [...o.meta.contributors, actor];
      if (actor === "owner") {
        o.lastOwnerTouchAt = opts.at;
        o.meta.ownerSeenAt = opts.at;
      }
      this.host.summaryChanged?.(o.meta.roomId, o.meta.id, {
        title: o.meta.title,
        kind: o.meta.kind,
        author: o.meta.author,
        currentVersion: o.meta.currentVersion,
        createdAt: o.meta.createdAt,
        updatedAt: o.meta.updatedAt,
      });
    }
    return res;
  }

  // ------------------------------------------------------------------ watching

  private ping(id: string): void {
    for (const f of [...(this.watchers.get(id) ?? [])]) f();
    for (const f of [...this.shelfWatchers]) f();
  }

  private watchKey(id: string, f: () => void): () => void {
    let set = this.watchers.get(id);
    if (!set) this.watchers.set(id, (set = new Set()));
    set.add(f);
    return () => void set.delete(f);
  }

  watchEnabled(cb: (on: boolean) => void): () => void {
    this.enabledWatchers.add(cb);
    cb(this.enabled);
    return () => void this.enabledWatchers.delete(cb);
  }

  async setEnabled(on: boolean): Promise<void> {
    this.enabled = on;
    for (const f of [...this.enabledWatchers]) f(on);
  }

  /** `live.get.sinceSeen` for the demo: what others did since the rings began (never incomplete here: the demo keeps every op). */
  private sinceSeenOf(o: Obj): LiveSinceSeen | null {
    if (o.doc.unseen.length === 0) return null;
    const since = o.unseenSince ?? o.meta.ownerSeenAt ?? o.meta.createdAt;
    const ringed = new Set(o.doc.unseen);
    const byAuthor = new Map<ParticipantHandle, LiveSinceSeen["byAuthor"][number]>();
    const movedFrom = new Map<string, LiveSinceSeen["movedFrom"][number]>();
    for (const s of o.changes) {
      const c = s.change;
      if (s.createdAt < since || c.author === "owner" || c.acceptedBy === "owner") continue;
      const t = liveTallyOps(c.ops);
      const row = byAuthor.get(c.author) ?? { author: c.author, versions: 0, added: 0, moved: 0, reworded: 0, edited: 0, ticked: 0, unticked: 0, removed: 0 };
      row.versions += 1;
      for (const k of ["added", "moved", "reworded", "edited", "ticked", "unticked", "removed"] as const) row[k] += t[k];
      byAuthor.set(c.author, row);
      for (const op of c.ops) if (op.kind === "move" && ringed.has(op.id) && !movedFrom.has(op.id)) movedFrom.set(op.id, { nodeId: op.id, fromParentId: op.fromParentId, fromText: op.fromParentText, by: c.author });
    }
    return byAuthor.size === 0 ? null : { since, complete: true, byAuthor: [...byAuthor.values()], movedFrom: [...movedFrom.values()] };
  }

  /** Changes by others since the owner last opened it, counted the way the shelf's "N new" counts them. */
  private changesSince(o: Obj): number {
    let n = 0;
    for (const s of o.changes) {
      const c = s.change;
      if (s.createdAt <= (o.meta.ownerSeenAt ?? 0) || c.author === "owner" || c.acceptedBy === "owner") continue;
      const t = liveTallyOps(c.ops);
      n += t.added + t.moved + t.reworded + t.edited + t.ticked + t.unticked + t.removed;
    }
    return n;
  }

  private view(o: Obj): LiveObjectData {
    const byId = new Map(o.doc.nodes.map((n) => [n.id, n]));
    const loose = o.doc.loose.flatMap((l) => {
      const n = byId.get(l.nodeId);
      return n ? [{ author: n.author }] : [];
    });
    const proposals: LiveProposalView[] = o.proposals
      .filter((p) => p.status === "open" && p.expiresAt > this.now())
      .map((p) => ({
        id: p.id,
        author: p.author,
        baseVersion: p.baseVersion,
        items: proposalItems(p.opsJson),
        opsJson: p.opsJson,
        contentHash: p.contentHash,
        note: p.note,
        createdAt: p.createdAt,
        expiresAt: p.expiresAt,
      }));
    const rows: LiveChangeRow[] = o.changes.slice(-PLAYGROUND_LIMITS.scrubVersions).map((c) => ({
      version: c.change.version,
      author: c.change.author,
      summary: c.summary,
      acceptedBy: c.change.acceptedBy ?? null,
      createdAt: c.createdAt,
      hasOps: true,
    }));
    return {
      artifact: { ...o.meta, contributors: [...o.meta.contributors] },
      doc: { kind: o.doc.kind, version: o.doc.version, nodes: o.doc.nodes, unseen: [...o.doc.unseen], loose: [...o.doc.loose] },
      looseSentences: liveLooseSentences(o.doc.kind, loose),
      changes: rows,
      oldestScrubVersion: Math.max(0, o.doc.version - PLAYGROUND_LIMITS.scrubVersions),
      proposals,
      sinceSeen: this.sinceSeenOf(o),
    };
  }

  watchObject(artifactId: string, cb: (data: LiveObjectData | null) => void): () => void {
    const push = () => {
      const o = this.objects.get(artifactId);
      cb(o ? this.view(o) : null);
    };
    const off = this.watchKey(artifactId, push);
    push();
    return off;
  }

  watchRequests(artifactId: string, cb: (rows: LiveRequestRow[]) => void): () => void {
    const push = () => {
      const o = this.objects.get(artifactId);
      const now = this.now();
      cb((o?.requests ?? []).map((r) => (r.status === "open" && r.expiresAt <= now ? { ...r, status: "expired" } : { ...r })));
    };
    const off = this.watchKey(artifactId, push);
    push();
    return off;
  }

  watchShelf(cb: (entries: LiveShelfEntry[]) => void): () => void {
    const push = () => {
      const docs = new Map<string, number>();
      for (const p of this.docProposals.values()) if (p.status === "open" && p.expiresAt > this.now()) docs.set(p.artifactId, (docs.get(p.artifactId) ?? 0) + 1);
      const documents: LiveShelfEntry[] = [...docs].map(([id, n]) => ({ id, kind: "document", shape: null, changedSinceSeen: false, openProposals: n, lastChangeSummary: null, lastChangeBy: null, lastChangeAt: null, ownerSeenAt: null }));
      cb(
        [...documents, ...[...this.objects.values()].map((o) => {
          const seen = o.meta.ownerSeenAt ?? 0;
          return {
            id: o.meta.id,
            kind: o.meta.kind,
            shape: liveShape(o.doc),
            changedSinceSeen: o.meta.lastChangeBy !== null && o.meta.lastChangeBy !== "owner" && o.meta.updatedAt > seen,
            openProposals: o.proposals.filter((p) => p.status === "open").length,
            lastChangeSummary: o.meta.lastChangeSummary,
            lastChangeBy: o.meta.lastChangeBy,
            lastChangeAt: o.meta.updatedAt,
            ownerSeenAt: o.meta.ownerSeenAt,
            ...(this.changesSince(o) > 0 ? { changesSinceSeen: this.changesSince(o) } : {}),
          };
        })],
      );
    };
    this.shelfWatchers.add(push);
    push();
    return () => void this.shelfWatchers.delete(push);
  }

  private get(id: string): Obj {
    const o = this.objects.get(id);
    if (!o) return REFUSE("NOT_FOUND", "Artifact not found");
    return o;
  }

  // ------------------------------------------------------------------ the owner's acts

  private batchResult(o: Obj, res: LiveEditResult, summary: string | null): LiveBatchResult {
    return {
      artifactId: o.meta.id,
      version: o.doc.version,
      changed: res.change !== null,
      summary,
      results: res.results.map((r) => ({ ...r })),
      idMap: { ...res.idMap },
      loose: [...res.loose],
    };
  }

  async create(input: LiveCreateInput): Promise<LiveBatchResult> {
    if (!this.enabled) return REFUSE("LIVE_KINDS_OFF", "Maps, boards and lists are switched off until both apps are updated.");
    const title = input.title.replace(/\s+/gu, " ").trim();
    if (title.length === 0 || title.length > 120) return REFUSE("VALIDATION_ERROR", "A title is one line, up to 120 characters.");
    for (const o of this.objects.values()) {
      const hit = o.replay.get(`create:${input.clientId}`);
      if (hit) return hit as LiveBatchResult;
    }
    const at = this.now();
    const o = this.startObject({ roomId: input.roomId ?? "room-main", roomName: "Main", kind: input.kind, title, at, ops: input.ops ?? [] });
    const res: LiveBatchResult = { artifactId: o.meta.id, version: o.doc.version, changed: true, summary: o.meta.lastChangeSummary, results: [], idMap: {}, loose: [] };
    o.replay.set(`create:${input.clientId}`, res);
    this.ping(o.meta.id);
    return res;
  }

  async edit(input: LiveEditInput): Promise<LiveBatchResult> {
    const o = this.get(input.artifactId);
    const hit = o.replay.get(input.clientId);
    if (hit) return hit as LiveBatchResult;
    if (input.baseVersion < 0 || input.baseVersion > o.doc.version) return REFUSE("VALIDATION_ERROR", `baseVersion must be between 0 and ${o.doc.version}`);
    const res = this.commit(o, "owner", input.ops, { at: this.now(), baseVersion: input.baseVersion, clientId: input.clientId });
    const out = this.batchResult(o, res, res.change ? (o.changes[o.changes.length - 1]?.summary ?? null) : null);
    if (res.change) o.replay.set(input.clientId, out);
    this.ping(o.meta.id);
    return out;
  }

  async markSeen(artifactId: string, nodeIds?: string[]): Promise<void> {
    const o = this.get(artifactId);
    o.doc = liveMarkSeen(o.doc, nodeIds);
    if (o.doc.unseen.length === 0) o.unseenSince = null;
    if (nodeIds === undefined) {
      o.lastOwnerTouchAt = this.now();
      o.meta.ownerSeenAt = this.now();
    }
    this.ping(artifactId);
  }

  async markOpened(artifactId: string): Promise<void> {
    const o = this.get(artifactId);
    o.meta.ownerSeenAt = this.now();
    this.ping(artifactId);
  }

  private pastDoc(o: Obj, version: number): LiveDoc | null {
    return liveScrubTo(o.doc, o.changes.map((c) => c.change), version);
  }

  async restore(input: { artifactId: string; version: number; clientId: string }): Promise<LiveRestoreResult> {
    const o = this.get(input.artifactId);
    const hit = o.replay.get(input.clientId);
    if (hit) return hit as LiveRestoreResult;
    const floor = Math.max(0, o.doc.version - PLAYGROUND_LIMITS.scrubVersions);
    if (!Number.isInteger(input.version) || input.version < floor || input.version >= o.doc.version) {
      return REFUSE("SCRUB_GONE", `Only versions ${floor} to ${o.doc.version - 1} can be restored.`);
    }
    const past = this.pastDoc(o, input.version);
    if (!past) return REFUSE("SCRUB_GONE", `Version ${input.version} is older than the kept history.`);
    const { doc, change } = liveRestore(o.doc, past);
    const at = this.now();
    const summary = `You restored version ${input.version}.`;
    for (const p of change.patches) {
      if (p.before !== null && p.after === null) o.removed.add(p.id);
      if (p.before === null && p.after !== null) o.removed.delete(p.id);
    }
    o.changes.push({ change, summary, createdAt: at, clientId: input.clientId, idMap: {} });
    o.doc = doc;
    o.meta.currentVersion = doc.version;
    o.meta.updatedAt = at;
    o.meta.lastChangeBy = "owner";
    o.meta.lastChangeSummary = summary;
    o.meta.ownerSeenAt = at;
    o.lastOwnerTouchAt = at;
    const out: LiveRestoreResult = { artifactId: o.meta.id, version: doc.version, restoredFrom: input.version, summary };
    o.replay.set(input.clientId, out);
    this.host.summaryChanged?.(o.meta.roomId, o.meta.id, { title: o.meta.title, kind: o.meta.kind, author: o.meta.author, currentVersion: doc.version, createdAt: o.meta.createdAt, updatedAt: at });
    this.ping(o.meta.id);
    return out;
  }

  async reattach(input: { artifactId: string; nodeIds: string[]; parentId: string | null; clientId: string }): Promise<LiveBatchResult> {
    const o = this.get(input.artifactId);
    const hit = o.replay.get(input.clientId);
    if (hit) return hit as LiveBatchResult;
    const loose = new Set(o.doc.loose.map((l) => l.nodeId));
    if (input.nodeIds.length === 0 || input.nodeIds.some((id) => !loose.has(id))) return REFUSE("NOT_LOOSE", "Pick items that are in the Loose tray");
    return await this.edit({ artifactId: input.artifactId, baseVersion: o.doc.version, clientId: input.clientId, ops: input.nodeIds.map((id) => ({ op: "move", id, parent_id: input.parentId })) });
  }

  async discardLoose(input: { artifactId: string; nodeIds?: string[]; clientId: string }): Promise<LiveBatchResult> {
    const o = this.get(input.artifactId);
    const hit = o.replay.get(input.clientId);
    if (hit) return hit as LiveBatchResult;
    const loose = o.doc.loose.map((l) => l.nodeId);
    const ids = input.nodeIds ?? loose;
    if (ids.length === 0 || ids.some((id) => !loose.includes(id))) return REFUSE("NOT_LOOSE", "Pick items that are in the Loose tray");
    return await this.edit({ artifactId: input.artifactId, baseVersion: o.doc.version, clientId: input.clientId, ops: ids.map((id) => ({ op: "remove", id })) });
  }

  async history(artifactId: string, beforeVersion?: number): Promise<LiveHistory> {
    const o = this.get(artifactId);
    const floor = Math.max(0, o.doc.version - PLAYGROUND_LIMITS.scrubVersions);
    const before = beforeVersion ?? o.doc.version + 1;
    const rows = o.changes.filter((c) => c.change.version < before).slice(-PLAYGROUND_LIMITS.scrubVersions).reverse();
    return {
      changes: rows.map((c) => ({
        version: c.change.version,
        author: c.change.author,
        summary: c.summary,
        acceptedBy: c.change.acceptedBy ?? null,
        createdAt: c.createdAt,
        ops: JSON.stringify(c.change),
      })),
      oldestScrubVersion: floor,
      isDone: true,
    };
  }

  async resolveProposal(answer: LiveProposalAnswer): Promise<LiveProposalResult> {
    const doc = this.docProposals.get(answer.proposalId);
    if (doc) return this.resolveDocProposal(doc, answer);
    for (const o of this.objects.values()) {
      const p = o.proposals.find((x) => x.id === answer.proposalId);
      if (!p) continue;
      if (p.status !== "open") return REFUSE("PROPOSAL_CLOSED", `This proposal is already ${p.status}.`);
      if (answer.contentHash !== p.contentHash) return REFUSE("HASH_MISMATCH", "This is not the proposal you were shown. Reload it and decide again.");
      const at = this.now();
      if (p.expiresAt <= at) {
        p.status = "expired";
        this.ping(o.meta.id);
        return { status: "expired", version: null, acceptedItems: [], summary: null };
      }
      const items = answer.decision === "reject" ? [] : answer.items;
      if (items !== undefined && items.length === 0) {
        p.status = "rejected";
        this.ping(o.meta.id);
        return { status: "rejected", version: null, acceptedItems: [], summary: null };
      }
      const version = o.doc.version + 1;
      const stored = JSON.parse(p.opsJson) as Parameters<typeof liveAcceptProposal>[0]["ops"];
      const res = liveAcceptProposal({ doc: o.doc, proposer: p.author, ops: stored, ...(items ? { items } : {}), newId: (_t, i) => liveNodeId(version, i) });
      const applied = res.results.filter((r) => r.route === "direct").map((r) => r.index);
      if (!res.change) {
        p.status = "stale";
        this.ping(o.meta.id);
        return { status: "stale", version: null, acceptedItems: [], summary: null };
      }
      for (const patch of res.change.patches) {
        if (patch.before !== null && patch.after === null) o.removed.add(patch.id);
      }
      const summary = liveChangeSummary(o.meta.kind, res.change);
      o.changes.push({ change: res.change, summary, createdAt: at, idMap: res.idMap });
      o.doc = res.doc;
      o.meta.currentVersion = res.doc.version;
      o.meta.updatedAt = at;
      o.meta.lastChangeBy = p.author;
      o.meta.lastChangeSummary = summary;
      o.meta.ownerSeenAt = at;
      o.lastOwnerTouchAt = at;
      const all = stored.length;
      p.status = applied.length === all ? "accepted" : "partly";
      this.host.summaryChanged?.(o.meta.roomId, o.meta.id, { title: o.meta.title, kind: o.meta.kind, author: o.meta.author, currentVersion: res.doc.version, createdAt: o.meta.createdAt, updatedAt: at });
      this.ping(o.meta.id);
      return { status: p.status, version: res.doc.version, acceptedItems: applied, summary };
    }
    return REFUSE("NOT_FOUND", "Proposal not found");
  }

  async createRequest(input: LiveRequestInput): Promise<{ requestId: string; created: boolean; expiresAt: number }> {
    const o = this.get(input.artifactId);
    if (o.meta.ownerOnly) return REFUSE("KEPT_FROM_AGENTS", "This is kept from agents. Turn that off first to ask one for help.");
    if (input.nodeId !== undefined && !o.doc.nodes.some((n) => n.id === input.nodeId)) return REFUSE("NOT_FOUND", "That node is no longer there.");
    if (input.target === "dots") {
      return REFUSE("NOT_CONNECTED", "That agent is reached by Ping or paste, so it cannot pick up a request. Paste its reply with Add to map instead.");
    }
    const now = this.now();
    const same = o.requests.find((r) => r.status === "open" && r.target === input.target && r.kind === input.kind && (r.nodeId ?? null) === (input.nodeId ?? null) && r.expiresAt > now);
    if (same) return { requestId: same.requestId, created: false, expiresAt: same.expiresAt };
    const row: LiveRequestRow = {
      requestId: `req-${o.requests.length + 1}-${o.meta.id}-${now}`,
      target: input.target,
      kind: input.kind,
      nodeId: input.nodeId ?? null,
      note: input.note ?? null,
      status: "open",
      createdAt: now,
      expiresAt: now + REQUEST_TTL,
      fulfilledAt: null,
    };
    o.requests.push(row);
    this.ping(o.meta.id);
    const after = this.host.answerAfterMs ?? 0;
    if (after > 0) {
      const t = setTimeout(() => {
        this.timers.delete(t);
        this.agentAnswers(o, row);
      }, after);
      this.timers.add(t);
    }
    return { requestId: row.requestId, created: true, expiresAt: row.expiresAt };
  }

  /** The demo agent checks in: two ringed adds under the node (or at the top), and the request is fulfilled. */
  private agentAnswers(o: Obj, row: LiveRequestRow): void {
    if (row.status !== "open") return;
    const parent = row.nodeId && o.doc.nodes.some((n) => n.id === row.nodeId) ? row.nodeId : null;
    const text = row.kind === "critique" ? ["What would make this fail?", "Who else needs to agree?"] : ["Another angle to try", "A first step for this"];
    const ops: LiveOp[] = text.map((t, i) => ({ op: "add", temp_id: `a${i}`, parent_id: parent, text: t }));
    this.commit(o, row.target, ops, { at: this.now() });
    row.status = "fulfilled";
    row.fulfilledAt = this.now();
    this.ping(o.meta.id);
  }

  async cancelRequest(requestId: string): Promise<void> {
    for (const o of this.objects.values()) {
      const r = o.requests.find((x) => x.requestId === requestId);
      if (!r) continue;
      if (r.status === "open") r.status = "cancelled";
      this.ping(o.meta.id);
      return;
    }
    REFUSE("NOT_FOUND", "Request not found");
  }


  // ------------------------------------------------------------------ B10: suggested edits on documents, and the ledger

  /** Test and demo helper: an agent suggests a whole new text for a document (one open proposal per agent per document). */
  addDocProposal(artifactId: string, author: ParticipantHandle, proposed: string, opts: { note?: string; baseVersion?: number; at?: number } = {}): DocProposal {
    const head = this.host.docText?.(artifactId);
    if (!head) return REFUSE("NOT_FOUND", "Artifact not found");
    for (const p of this.docProposals.values()) if (p.artifactId === artifactId && p.author === author && p.status === "open") p.status = "stale";
    const baseVersion = opts.baseVersion ?? head.version;
    const at = opts.at ?? this.now();
    const row: DocProposal = {
      id: `dprop-${this.docProposals.size + 1}-${artifactId}`,
      artifactId,
      kind: head.kind,
      author,
      baseVersion,
      base: baseVersion === head.version ? head.text : (this.host.docText?.(artifactId, baseVersion)?.text ?? null),
      proposed,
      contentHash: demoHash(proposed),
      note: opts.note ?? null,
      createdAt: at,
      expiresAt: at + PROPOSAL_TTL,
      status: "open",
      acceptedItems: null,
      resolvedAt: null,
    };
    this.docProposals.set(row.id, row);
    this.pingProposals(artifactId);
    return row;
  }

  private pingProposals(artifactId: string): void {
    for (const f of [...(this.watchers.get(`p:${artifactId}`) ?? [])]) f();
    for (const f of [...this.shelfWatchers]) f();
  }

  watchProposals(artifactId: string, status: "open" | "withdrawn", cb: (rows: ProposalListRow[]) => void): () => void {
    const push = () => {
      const rows: ProposalListRow[] = [];
      const now = this.now();
      for (const p of this.docProposals.values()) {
        if (p.artifactId !== artifactId) continue;
        const st = p.status === "open" && p.expiresAt <= now ? "expired" : p.status;
        if (st === status) rows.push({ proposalId: p.id, artifactId, author: p.author, baseVersion: p.baseVersion, kind: "content", contentHash: p.contentHash, note: p.note, status: st, acceptedItems: p.acceptedItems, createdAt: p.createdAt, resolvedAt: p.resolvedAt, expiresAt: p.expiresAt });
      }
      const o = this.objects.get(artifactId);
      for (const p of o?.proposals ?? []) {
        if (p.status === status) rows.push({ proposalId: p.id, artifactId, author: p.author, baseVersion: p.baseVersion, kind: "ops", contentHash: p.contentHash, note: p.note, status: p.status, acceptedItems: null, createdAt: p.createdAt, resolvedAt: null, expiresAt: p.expiresAt });
      }
      cb(rows.sort((a, b) => b.createdAt - a.createdAt));
    };
    const off = this.watchKey(`p:${artifactId}`, push);
    push();
    return off;
  }

  async documentDiff(proposalId: string): Promise<DocumentDiff | null> {
    const p = this.docProposals.get(proposalId);
    const head = p ? this.host.docText?.(p.artifactId) : null;
    if (!p || !head) return null;
    const d = diffDocument({ kind: p.kind, current: head.text, proposed: p.proposed, base: p.base });
    return {
      proposalId: p.id,
      artifactId: p.artifactId,
      author: p.author,
      status: p.status,
      baseVersion: p.baseVersion,
      currentVersion: head.version,
      contentHash: p.contentHash,
      note: p.note,
      createdAt: p.createdAt,
      expiresAt: p.expiresAt,
      baseAvailable: p.base !== null,
      rebased: d.rebased,
      coarse: d.coarse,
      items: d.items.map((i) => ({ index: i.index, op: i.op, unitKind: i.unitKind, beforeText: i.beforeText, afterText: i.afterText, conflict: i.conflict, conflictReason: i.conflictReason })),
    };
  }

  /** The proposal ids of a document, as the demo shelf counts them. */
  openDocProposals(artifactId: string): number {
    let n = 0;
    for (const p of this.docProposals.values()) if (p.artifactId === artifactId && p.status === "open" && p.expiresAt > this.now()) n += 1;
    return n;
  }

  private resolveDocProposal(p: DocProposal, answer: LiveProposalAnswer): LiveProposalResult {
    if (p.status !== "open") return REFUSE("PROPOSAL_CLOSED", `This proposal is already ${p.status}.`);
    if (answer.contentHash !== p.contentHash) return REFUSE("HASH_MISMATCH", "This is not the proposal you were shown. Reload it and decide again.");
    const at = this.now();
    const close = (status: DocProposal["status"], accepted: number[] | null): void => {
      p.status = status;
      p.acceptedItems = accepted;
      p.resolvedAt = at;
      this.pingProposals(p.artifactId);
    };
    if (p.expiresAt <= at) {
      close("expired", null);
      return { status: "expired", version: null, acceptedItems: [], summary: null };
    }
    const head = this.host.docText?.(p.artifactId);
    if (!head) return REFUSE("NOT_FOUND", "Artifact not found");
    const items = answer.decision === "reject" ? [] : answer.items;
    if (items !== undefined && items.length === 0) {
      close("rejected", []);
      return { status: "rejected", version: null, acceptedItems: [], summary: null };
    }
    if (items !== undefined && answer.expectedVersion === undefined) return REFUSE("VALIDATION_ERROR", "Picking some of a document's changes needs the version you saw.");
    if (answer.expectedVersion !== undefined && answer.expectedVersion !== head.version) return REFUSE("VERSION_CHANGED", "The document changed since you looked. Open the suggestions again.");
    const all = diffDocument({ kind: p.kind, current: head.text, proposed: p.proposed, base: p.base }).items.length;
    const out = composeDocument({ kind: p.kind, current: head.text, proposed: p.proposed, base: p.base, ...(items ? { items } : {}) });
    if (!out.ok) return REFUSE("VALIDATION_ERROR", out.error);
    if (out.appliedItems.length === 0 || out.content === head.text) {
      close("stale", []);
      return { status: "stale", version: null, acceptedItems: [], summary: null };
    }
    const version = this.host.docWrite?.(p.artifactId, out.content, p.author) ?? head.version + 1;
    close(out.appliedItems.length === all ? "accepted" : "partly", out.appliedItems);
    return { status: p.status, version, acceptedItems: out.appliedItems, summary: `${nameFor(p.author)}'s suggested edit, accepted by you` };
  }

  /** The room's ledger id while it is on. */
  ledgerOf(roomId: string): string | null {
    const id = this.ledgerByRoom.get(roomId);
    return id && this.objects.get(id)?.ledgerOf === roomId ? id : null;
  }

  async setLedger(roomId: string, enabled: boolean): Promise<LedgerState> {
    const known = this.ledgerByRoom.get(roomId);
    if (enabled) {
      let o = known ? this.objects.get(known) : undefined;
      if (!o) {
        o = this.startObject({ roomId, roomName: roomId === "room-main" ? "Main" : roomId, kind: "list", title: "Ledger", at: this.now(), ops: LEDGER_SECTIONS.map((t, i) => add(`l${i}`, null, t, { section: true })) });
        this.ledgerByRoom.set(roomId, o.meta.id);
      }
      o.ledgerOf = roomId;
      this.host.ledgerChanged?.(roomId, o.meta.id);
      this.ping(o.meta.id);
      return { roomId, enabled: true, artifactId: o.meta.id, version: o.doc.version };
    }
    const o = known ? this.objects.get(known) : undefined;
    if (o) {
      delete o.ledgerOf;
      for (const p of o.proposals) if (p.status === "open") p.status = "withdrawn";
      this.host.ledgerChanged?.(roomId, null);
      this.ping(o.meta.id);
      this.pingProposals(o.meta.id);
    }
    return { roomId, enabled: false, artifactId: null, version: o?.doc.version ?? null };
  }

  /** Seeding: the room's ledger is this object. */
  registerLedger(roomId: string, artifactId: string): void {
    this.ledgerByRoom.set(roomId, artifactId);
  }

  /** Seeding: the owner accepts the oldest open proposal of an object, whole. */
  acceptOldest(o: Obj, at: number): void {
    const p = o.proposals.find((x) => x.status === "open");
    if (!p) return;
    const saved = this.host.now;
    this.host.now = () => at;
    try {
      void this.resolveProposal({ proposalId: p.id, contentHash: p.contentHash, decision: "accept" });
    } finally {
      if (saved) this.host.now = saved;
      else delete this.host.now;
    }
  }

  /** Test helper: an agent's batch arrives now (it rings, becomes a proposal or goes Loose, as on the server). */
  agentBatch(artifactId: string, actor: ParticipantHandle, ops: LiveOp[], opts: { baseVersion?: number } = {}): LiveEditResult {
    const o = this.get(artifactId);
    const res = this.commit(o, actor, ops, { at: this.now(), ...opts });
    this.ping(artifactId);
    return res;
  }

  /** Test helper: the head of one object. */
  peek(artifactId: string): LiveObjectData {
    return this.view(this.get(artifactId));
  }
}

// ------------------------------------------------------------------ fixtures (real batches through the engine)

const add = (temp_id: string, parent_id: string | null, text: string, extra: Partial<Extract<LiveOp, { op: "add" }>> = {}): LiveOp => ({ op: "add", temp_id, parent_id, text, ...extra });
const id = (version: number, index: number): string => liveNodeId(version, index);

function buildKyotoMap(d: DemoObjects, now: number): Obj {
  const t = (m: number) => now - m * MIN;
  const o = d.startObject({
    roomId: "room-kyoto",
    roomName: "Kyoto trip",
    kind: "map",
    title: "Kyoto, five days",
    at: t(300),
    ops: [add("a", null, "Food"), add("b", null, "Getting around"), add("c", null, "Stay"), add("d", null, "Costs"), add("e", null, "Open questions")],
  });
  // v1: ids 1.0 Food, 1.1 Getting around, 1.2 Stay, 1.3 Costs, 1.4 Open questions
  d.step(o, "owner", [add("a", id(1, 2), "Machiya near Gion"), add("b", id(1, 1), "Ask about the rail pass")], t(280));
  d.step(o, "owner", [add("a", id(1, 4), "Which week is the maple season?")], t(260));
  d.step(o, "muse", [add("a", id(1, 0), "Nishiki Market on day two"), add("b", id(1, 0), "Kaiseki lunch, book ahead")], t(250));
  d.step(o, "owner", [{ op: "edit", id: id(2, 1), text: "Ask about the 7-day rail pass" }], t(230));
  d.step(o, "duet", [add("a", id(1, 1), "IC card for trains and buses")], t(210));
  d.step(o, "owner", [add("a", id(1, 0), "Coffee on the Philosopher's Path")], t(190));
  d.step(o, "instinct", [add("a", id(1, 3), "Budget 18,000 yen a day")], t(170));
  d.step(o, "owner", [{ op: "edit", id: id(1, 0), text: "Food, mostly local" }], t(150));
  d.step(o, "muse", [add("a", id(1, 2), "Two nights near the station first")], t(120));
  d.step(o, "owner", [add("a", id(1, 1), "Haruka express from the airport")], t(100));
  d.step(o, "owner", [{ op: "remove", id: id(1, 4) }], t(80)); // "Open questions" removed (and what was under it)
  d.seen(o, t(70));
  // Since the owner looked: Muse and Duet add, Instinct's batch lands under the branch the owner removed (Loose), and two proposals.
  d.step(o, "muse", [add("a", id(1, 0), "Tofu kaiseki in Nanzen-ji"), add("b", id(1, 0), "Matcha at Uji, a half day")], t(60));
  d.step(o, "duet", [add("a", id(1, 1), "Day pass for the Kyoto buses")], t(45));
  d.step(o, "instinct", [add("a", id(1, 4), "Check the visa date"), add("b", id(1, 4), "Book before the cherry rush")], t(38), { baseVersion: 11 });
  d.step(o, "instinct", [{ op: "edit", id: id(2, 0), text: "Machiya in Higashiyama, near Gion" }], t(30), { note: "Closer to the first day's walk." });
  d.step(o, "duet", [{ op: "remove", id: id(4, 1) }], t(22));
  d.request(o, "muse", "expand", t(12), id(1, 0));
  return o;
}

function buildFlatBoard(d: DemoObjects, now: number): Obj {
  const t = (m: number) => now - m * MIN;
  const o = d.startObject({
    roomId: "room-wealth",
    roomName: "Wealth",
    kind: "board",
    title: "Flat move",
    at: t(400),
    ops: [add("c1", null, "To do"), add("c2", null, "Doing"), add("c3", null, "Done"), add("c4", null, "Parked"), add("c5", null, "Later")],
  });
  // v1 columns: 1.0 To do, 1.1 Doing, 1.2 Done, 1.3 Parked, 1.4 Later
  d.step(
    o,
    "owner",
    [
      add("k1", id(1, 1), "Give notice on the old flat", { due: "2026-12-15" }),
      add("k2", id(1, 0), "Book the van for the 20th"),
      add("k3", id(1, 0), "Change my address with the bank"),
      add("k4", id(1, 2), "Sign the new lease"),
    ],
    t(380),
  );
  d.step(o, "owner", [add("k1", id(1, 3), "Sell the sofa")], t(360));
  d.step(o, "muse", [add("k1", id(1, 0), "Measure the hallway before ordering the wardrobe")], t(300));
  d.step(o, "duet", [add("k1", id(1, 0), "Get three quotes for the movers and put them in one table", { due: "2026-12-12" })], t(280));
  d.step(o, "owner", [{ op: "move", id: id(2, 1), parent_id: id(1, 1) }], t(250));
  d.step(o, "owner", [add("k1", id(1, 2), "Deposit paid")], t(220));
  d.step(o, "owner", [{ op: "remove", id: id(1, 4) }], t(120)); // "Later" removed
  d.seen(o, t(100));
  d.step(o, "muse", [{ op: "move", id: id(4, 0), parent_id: id(1, 1) }], t(70)); // Muse's own card, To do -> Doing
  d.step(o, "duet", [add("k1", id(1, 4), "Ask about storage by the month")], t(55), { baseVersion: 8 }); // lands Loose
  d.step(o, "instinct", [add("k1", id(1, 1), "Cancel the broadband on the 18th")], t(40));
  d.step(o, "instinct", [{ op: "edit", id: id(2, 0), text: "Give notice by registered post, and keep the receipt" }], t(26), {
    note: "A post receipt is the only proof of the date.",
  });
  d.request(o, "duet", "critique", t(9));
  return o;
}

/** The Main room's ledger: five sections, the owner's rows, one row an agent proposed and the owner accepted, and three proposals waiting. */
function buildLedger(d: DemoObjects, now: number): Obj {
  const t = (m: number) => now - m * MIN;
  const o = d.startObject({
    roomId: "room-main",
    roomName: "Main",
    kind: "list",
    title: "Ledger",
    at: t(260),
    ops: LEDGER_SECTIONS.map((title, i) => add(`l${i}`, null, title, { section: true })),
  });
  o.ledgerOf = "room-main";
  d.registerLedger("room-main", o.meta.id);
  // v1 sections: 1.0 Purpose, 1.1 Decisions, 1.2 Who is doing what, 1.3 Open questions, 1.4 Facts to remember
  d.step(
    o,
    "owner",
    [
      add("p", id(1, 0), "Run the household and the NAS backup project from one place."),
      add("d1", id(1, 1), "Restic over SFTP to the NAS, nightly at 03:00."),
      add("w1", id(1, 2), "Duet writes the LaunchAgent; Instinct checks the restore."),
      add("q1", id(1, 3), "Which week do we test a full restore?"),
      add("f1", id(1, 4), "The NAS has two bays, one spare."),
    ],
    t(240),
  );
  // An agent proposes a row, the owner accepts it: it is a row now, credited to the agent and accepted by the owner.
  d.step(o, "instinct", [add("d", id(1, 1), "Keep seven daily snapshots and four weekly ones.")], t(200));
  d.acceptOldest(o, t(190));
  d.seen(o, t(120));
  // Three proposals wait.
  d.step(o, "muse", [add("d", id(1, 1), "The long dinner is Thursday at 8, upstairs.")], t(40), { note: "The restaurant held the room until Friday." });
  d.step(o, "instinct", [{ op: "edit", id: id(2, 3), text: "Which week do we test a full restore, and who watches it?" }], t(30));
  d.step(o, "duet", [{ op: "remove", id: id(2, 4) }], t(18));
  return o;
}

function buildWeekList(d: DemoObjects, now: number): Obj {
  const t = (m: number) => now - m * MIN;
  const o = d.startObject({
    roomId: "room-main",
    roomName: "Main",
    kind: "list",
    title: "This week",
    at: t(500),
    ops: [add("s1", null, "This week", { section: true }), add("s2", null, "Later", { section: true })],
  });
  // v1 sections: 1.0 This week, 1.1 Later
  d.step(
    o,
    "owner",
    [
      add("r1", id(1, 0), "Renew the passport"),
      add("r2", id(1, 0), "Call the dentist"),
      add("r3", id(1, 0), "Pay the council tax", { due: "2026-12-14" }),
      add("r4", id(1, 1), "Back up the photo library"),
    ],
    t(480),
  );
  d.step(o, "owner", [{ op: "edit", id: id(2, 1), done: true }], t(300));
  d.step(o, "duet", [add("r1", id(1, 0), "Download the plan, read aloud, for the flight")], t(200));
  d.step(o, "owner", [{ op: "edit", id: id(2, 0), done: true }], t(150));
  d.seen(o, t(90));
  d.step(o, "muse", [add("r1", id(1, 0), "Book a table for Thursday"), add("r2", id(1, 1), "Look at winter coats")], t(50));
  d.step(o, "duet", [{ op: "edit", id: id(4, 0), text: "Download the plan for the flight, read aloud" }], t(35));
  d.step(o, "instinct", [{ op: "edit", id: id(2, 2), done: true }], t(20));
  return o;
}
