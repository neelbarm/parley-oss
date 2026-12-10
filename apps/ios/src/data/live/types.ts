// Ownership: What the app knows about live objects (maps, boards, lists) and the one backend contract the demo and the
// live Convex implement: the owner's reads (each a small subscription), the owner's acts (each carries a clientId, so a retry is the same act),
// proposals, requests and the Labs switch. Every view mirrors a `convex/live.ts`, `proposals.ts` or `requests.ts` return; ids are handles
// for the next call only. Node text is untrusted plain text wherever it is drawn.
import type { LiveArtifactKind, LiveDoc, LiveOwnerOp, ParticipantHandle } from "@parley/core";

export type LiveKind = LiveArtifactKind;
export type { LiveDoc, LiveOwnerOp };

export type LiveArtifactInfo = {
  id: string;
  roomId: string;
  roomName: string;
  kind: LiveKind;
  title: string;
  author: ParticipantHandle;
  policy: string;
  ownerOnly: boolean;
  contributors: ParticipantHandle[];
  currentVersion: number;
  /** When the owner last opened it (null: never). The capsule's "since" time is the value read when the owner arrived. */
  ownerSeenAt: number | null;
  lastChangeBy: ParticipantHandle | null;
  lastChangeSummary: string | null;
  createdAt: number;
  updatedAt: number;
};

/** One row of the change log: Parley's own sentence for a version. `hasOps` is false once the version left the 50-version scrub window. */
export type LiveChangeRow = { version: number; author: ParticipantHandle; summary: string; acceptedBy: "owner" | null; createdAt: number; hasOps: boolean };

export type LiveProposalRow = {
  id: string;
  author: ParticipantHandle;
  baseVersion: number;
  /** The exact ops JSON the proposal was stored with (agent wire format); null when the server did not serve it. */
  ops: string | null;
  /** The hash the owner was shown: Accept sends it back, and the server refuses when the proposal changed. */
  contentHash: string;
  note: string | null;
  createdAt: number;
  expiresAt: number;
};

/** What others did since the rings began (`live.get.sinceSeen`). When `complete` is false only `versions` per author is true and `movedFrom` is empty. */
export type LiveSinceAuthor = { author: ParticipantHandle; versions: number; added: number; moved: number; reworded: number; edited: number; ticked: number; unticked: number; removed: number };
export type LiveMovedFrom = { nodeId: string; fromParentId: string | null; fromText: string | null; by: ParticipantHandle };
export type LiveSinceSeen = { since: number; complete: boolean; byAuthor: LiveSinceAuthor[]; movedFrom: LiveMovedFrom[] };

export type LiveObjectView = {
  artifact: LiveArtifactInfo;
  doc: LiveDoc;
  /** The server's sentences for what is in Loose ("Muse added 2 under a branch you removed."). */
  looseSentences: string[];
  /** The newest versions, oldest first. */
  changes: LiveChangeRow[];
  /** The oldest version the scrubber can reach (0 is the empty object before version 1). */
  oldestScrubVersion: number;
  proposals: LiveProposalRow[];
  /** Null (or absent, on an older server) when no ring shows. */
  sinceSeen?: LiveSinceSeen | null;
};

/** A page of the change log; `ops` is core's `LiveChange` JSON for versions inside the scrub window, null before it. */
export type LiveHistoryPage = {
  changes: { version: number; author: ParticipantHandle; summary: string; acceptedBy: "owner" | null; createdAt: number; ops: string | null }[];
  oldestScrubVersion: number;
  isDone: boolean;
};

export type LiveOpResult = { index: number; op: string; route: "direct" | "proposal" | "refused"; code?: string; reason?: string; id?: string; tempId?: string; loose?: boolean };

/** The result of a batch. A replay returns `changed: true` with empty `results`; the stable fields are `version`, `summary` and `idMap`. */
export type LiveBatch = {
  artifactId: string;
  version: number;
  changed: boolean;
  summary: string | null;
  results: LiveOpResult[];
  idMap: { tempId: string; id: string }[];
  loose: string[];
};

export type LiveRestore = { artifactId: string; version: number; restoredFrom: number; summary: string };

export type LiveResolve = { status: "accepted" | "partly" | "rejected" | "stale" | "expired" | string; version: number | null; acceptedItems: number[]; summary: string | null; results: LiveOpResult[] };

export type LiveRequestRow = {
  requestId: string;
  target: string;
  kind: "expand" | "critique";
  nodeId: string | null;
  note: string | null;
  status: "open" | "fulfilled" | "expired" | "cancelled" | string;
  createdAt: number;
  expiresAt: number;
  fulfilledAt: number | null;
  /** The agent's usual gap between check-ins, when the server can say; null says "not often enough to say when". */
  usualGapMs?: number | null;
};

export type LiveCreateInput = {
  roomId?: string;
  kind: LiveKind;
  title: string;
  ops?: LiveOwnerOp[];
  originMessageId?: string;
  clientId: string;
};

/** What the Playground shelf draws for a live object: the stored shape (24 nodes at most) and its change line. */
export type LiveShelfEntry = {
  id: string;
  roomId: string;
  roomName: string;
  kind: LiveKind;
  title: string;
  author: ParticipantHandle;
  contributors: ParticipantHandle[];
  updatedAt: number;
  version: number;
  shape: LiveShape;
  /** Changes by others since the owner last looked (the shelf's "N new"). */
  changesSinceSeen?: number;
  /** The room's ledger (a list whose slug is "ledger"). */
  slug?: string;
  openProposals?: number;
  lastChangeAt?: number | null;
  lastChangeBy?: ParticipantHandle | null;
  ownerSeenAt?: number | null;
};

export type LiveShape = { version: number; items: number; containers: number; loose: number; unseen: number; nodes: { depth: number; parent: number; author: ParticipantHandle; unseen: boolean; text: string; done?: boolean }[] };

/** A refusal in the server's own sentence plus its code; a transport failure has a null code. */
export class LiveError extends Error {
  readonly code: string | null;
  constructor(message: string, code: string | null) {
    super(message);
    this.name = "LiveError";
    this.code = code;
  }
}

export type Unsub = () => void;

export type LiveBackend = {
  mode: "demo" | "live";
  /** Labs: may new maps, boards and lists be made? Off refuses creating only; existing objects still open and edit. */
  watchEnabled: (cb: (on: boolean) => void) => Unsub;
  setEnabled: (on: boolean) => Promise<boolean>;
  watchObject: (artifactId: string, cb: (v: LiveObjectView | null) => void) => Unsub;
  watchRequests: (artifactId: string, cb: (rows: LiveRequestRow[]) => void) => Unsub;
  create: (input: LiveCreateInput) => Promise<LiveBatch>;
  edit: (artifactId: string, baseVersion: number, ops: LiveOwnerOp[], clientId: string) => Promise<LiveBatch>;
  /** Opening an object (and each new version while it is open): it leaves the table. Rings stay. */
  markOpened: (artifactId: string) => Promise<void>;
  /** Mark seen (all) or selecting nodes (some): clears rings. Only the full one is a turn-gate touch. */
  markSeen: (artifactId: string, nodeIds?: string[]) => Promise<void>;
  reattach: (artifactId: string, nodeIds: string[], parentId: string | null, clientId: string) => Promise<LiveBatch>;
  discardLoose: (artifactId: string, nodeIds: string[] | undefined, clientId: string) => Promise<LiveBatch>;
  restore: (artifactId: string, version: number, clientId: string) => Promise<LiveRestore>;
  history: (artifactId: string, beforeVersion?: number) => Promise<LiveHistoryPage>;
  /** Accept (with the picks the owner held, or all) or reject. One write; the new version is credited to the proposer. */
  resolveProposal: (proposalId: string, contentHash: string, decision: "accept" | "reject", items?: number[]) => Promise<LiveResolve>;
  createRequest: (input: { artifactId: string; target: string; kind: "expand" | "critique"; nodeId?: string }) => Promise<{ requestId: string; created: boolean; expiresAt: number }>;
  cancelRequest: (requestId: string) => Promise<void>;
  /** "Ask about it": a message in the object's room about a node, which unlocks one batch per agent. */
  askAbout: (input: { roomId: string; artifactId: string; nodeId: string | null; text: string; clientId: string }) => Promise<void>;
  /** Playground: every live object the demo holds (the live shelf reads `playground.list`). Demo only. */
  demo?: {
    shelf: () => LiveShelfEntry[];
    /** The ledger was switched off: its open proposals are withdrawn (the server does the same). */
    withdrawOpen: (artifactId: string) => void;
    /** Documents the owner opened (they are not live objects): id to when. */
    opened: () => ReadonlyMap<string, number>;
    /** An agent's batch lands (the demo has no runners): used by tests and the `?state=live-arrive` seed. */
    agentBatch: (artifactId: string, author: ParticipantHandle, ops: import("@parley/core").LiveAgentOp[], note?: string) => void;
    reset: () => void;
  };
};
