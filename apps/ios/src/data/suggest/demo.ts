// Ownership: The demo suggestions backend. It runs core's own `diffDocument` and `composeDocument` over an in-memory document, so the demo and the
// tests pick, refuse a moved head (`VERSION_CHANGED`), refuse a changed proposal (`HASH_MISMATCH`), write one version credited to the proposer
// and Undo (a new version with the earlier text) exactly as the server's rules do. The ledger's state lives here too.
import { composeDocument, diffDocument, type InlineArtifactKind } from "@parley/core";
import { LiveError } from "../live/types";
import { PLAN_BASE_VERSION, PLAN_ID, PLAN_NOTE, PLAN_PROPOSED, PLAN_VERSIONS } from "./demoSeed";
import type { DocDiff, DocProposalRow, DocResolve, DocUndo, LedgerState, SuggestBackend, Unsub } from "./types";

const MIN = 60_000;
const WORDS: Record<string, string> = {
  NOT_FOUND: "That is not here any more.",
  PROPOSAL_CLOSED: "This suggestion is already answered.",
  HASH_MISMATCH: "This is not the suggestion you were shown. Reload it and decide again.",
  VERSION_CHANGED: "The document changed while you were looking. Reload it and decide again.",
  VALIDATION_ERROR: "That was not shaped right.",
};
const refuse = (code: string, message?: string): never => {
  throw new LiveError(message ?? WORDS[code] ?? "That did not work. Try again.", code);
};

/** Demo stand-in for the stored SHA-256 of a proposal's text. */
function demoHash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return `demo-${text.length}-${h.toString(16)}`;
}

type Prop = DocProposalRow & { text: string; status: "open" | "accepted" | "partly" | "rejected" };
type Doc = { id: string; roomId: string; kind: InlineArtifactKind; versions: string[]; proposals: Prop[] };

export type DemoSuggestOptions = { seed?: "none" | "all"; now?: () => number; mainRoomId?: string; ledgerId?: string; onOpened?: (artifactId: string) => void;
  onLedgerOff?: (artifactId: string) => void };

export function createDemoSuggest(opts: DemoSuggestOptions = {}): SuggestBackend {
  const clock = opts.now ?? (() => Date.now());
  const mainRoom = opts.mainRoomId ?? "demo-main";
  const docs = new Map<string, Doc>();
  const ledgers = new Map<string, LedgerState>();
  const docWatch = new Map<string, Set<() => void>>();
  const ledgerWatch = new Map<string, Set<() => void>>();
  const ping = (m: Map<string, Set<() => void>>, id: string) => m.get(id)?.forEach((f) => f());

  function seed(): void {
    docs.clear();
    ledgers.clear();
    if ((opts.seed ?? "none") !== "all") return;
    const at = clock() - 38 * MIN;
    docs.set(PLAN_ID, {
      id: PLAN_ID,
      roomId: mainRoom,
      kind: "markdown",
      versions: [...PLAN_VERSIONS],
      proposals: [{ id: `${PLAN_ID}-p1`, artifactId: PLAN_ID, author: "muse", baseVersion: PLAN_BASE_VERSION, contentHash: demoHash(PLAN_PROPOSED), note: PLAN_NOTE, createdAt: at, expiresAt: at + 14 * 24 * 60 * MIN, text: PLAN_PROPOSED, status: "open" }],
    });
    ledgers.set(mainRoom, { roomId: mainRoom, enabled: true, artifactId: opts.ledgerId ?? "demo-ledger", version: 5 });
  }
  seed();

  const get = (id: string): Doc => docs.get(id) ?? refuse("NOT_FOUND");
  const findProp = (proposalId: string): { d: Doc; p: Prop } => {
    for (const d of docs.values()) {
      const p = d.proposals.find((x) => x.id === proposalId);
      if (p) return { d, p };
    }
    return refuse("NOT_FOUND");
  };
  const rows = (d: Doc): DocProposalRow[] => d.proposals.filter((p) => p.status === "open" && p.expiresAt > clock()).map(({ text: _t, status: _s, ...r }) => ({ ...r }));

  return {
    mode: "demo",
    watchOpen: (artifactId, cb): Unsub => {
      const push = () => cb(docs.has(artifactId) ? rows(docs.get(artifactId)!) : []);
      const set = docWatch.get(artifactId) ?? new Set<() => void>();
      docWatch.set(artifactId, set);
      set.add(push);
      push();
      return () => void set.delete(push);
    },
    diff: async (proposalId): Promise<DocDiff | null> => {
      const { d, p } = findProp(proposalId);
      const current = d.versions[d.versions.length - 1]!;
      const base = d.versions[p.baseVersion - 1] ?? null;
      const df = diffDocument({ kind: d.kind, current, proposed: p.text, base });
      return {
        proposalId,
        artifactId: d.id,
        author: p.author,
        status: p.status,
        baseVersion: p.baseVersion,
        currentVersion: d.versions.length,
        contentHash: p.contentHash,
        note: p.note,
        createdAt: p.createdAt,
        expiresAt: p.expiresAt,
        baseAvailable: base !== null,
        rebased: df.rebased,
        coarse: df.coarse,
        items: df.items,
        conflicts: df.conflicts,
      };
    },
    resolve: async ({ proposalId, contentHash, decision, items, expectedVersion }): Promise<DocResolve> => {
      const { d, p } = findProp(proposalId);
      if (p.status !== "open") refuse("PROPOSAL_CLOSED");
      if (contentHash !== p.contentHash) refuse("HASH_MISMATCH");
      if (decision === "reject" || (items !== undefined && items.length === 0)) {
        p.status = "rejected";
        ping(docWatch, d.id);
        return { status: "rejected", version: null, acceptedItems: [], summary: null };
      }
      // Picks are positions in a diff: they must be bound to the version the owner saw.
      if (items !== undefined && expectedVersion === undefined) refuse("VALIDATION_ERROR", "Picks need the version you were shown.");
      if (expectedVersion !== undefined && expectedVersion !== d.versions.length) refuse("VERSION_CHANGED");
      const current = d.versions[d.versions.length - 1]!;
      const res = composeDocument({ kind: d.kind, current, proposed: p.text, base: d.versions[p.baseVersion - 1] ?? null, ...(items ? { items } : {}) });
      if (!res.ok) return refuse("VALIDATION_ERROR", res.error);
      const total = diffDocument({ kind: d.kind, current, proposed: p.text, base: d.versions[p.baseVersion - 1] ?? null }).items.length;
      d.versions.push(res.content);
      p.status = res.appliedItems.length === total ? "accepted" : "partly";
      ping(docWatch, d.id);
      return { status: p.status, version: d.versions.length, acceptedItems: res.appliedItems, summary: `${p.author === "muse" ? "Muse" : p.author}'s suggested edit, accepted by you`, content: res.content };
    },
    undo: async (_roomId, artifactId): Promise<DocUndo> => {
      const d = get(artifactId);
      if (d.versions.length < 2) refuse("NOT_FOUND", "No previous version available to revert to");
      const from = d.versions.length;
      const text = d.versions[from - 2]!;
      d.versions.push(text);
      ping(docWatch, d.id);
      return { currentVersion: d.versions.length, revertedFromVersion: from, restoredVersion: from - 1, content: text };
    },
    markOpened: async (artifactId) => opts.onOpened?.(artifactId),
    watchLedger: (roomId, cb): Unsub => {
      const push = () => cb(ledgers.get(roomId) ?? { roomId, enabled: false, artifactId: null, version: null });
      const set = ledgerWatch.get(roomId) ?? new Set<() => void>();
      ledgerWatch.set(roomId, set);
      set.add(push);
      push();
      return () => void set.delete(push);
    },
    setLedger: async (roomId, enabled): Promise<LedgerState> => {
      const prev = ledgers.get(roomId);
      const artifactId = prev?.artifactId ?? (enabled ? (opts.ledgerId ?? `demo-ledger-${roomId}`) : null);
      const next: LedgerState = { roomId, enabled, artifactId, version: prev?.version ?? (enabled ? 1 : null) };
      ledgers.set(roomId, next);
      if (!enabled && artifactId) opts.onLedgerOff?.(artifactId);
      ping(ledgerWatch, roomId);
      return next;
    },
    demo: { reset: seed },
  };
}

