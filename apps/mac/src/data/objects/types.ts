// Ownership: the live-objects port (maps, boards and lists) — what the Mac app needs from `convex/live.ts`, `proposals.ts`,
// `requests.ts` and `playground.ts`. The live backend talks to Convex; the demo backend runs the real core engine in memory.
// Node text, notes, proposal notes and sentences are agent text: plain, untrusted, never markdown.
import type { LiveArtifactKind, LiveDoc, LiveNode, LiveOp, LiveShape, ParticipantHandle } from "@parley/core";

export type LiveKind = LiveArtifactKind;

export type LiveArtifactMeta = {
  id: string;
  roomId: string;
  roomName: string;
  kind: LiveKind;
  title: string;
  author: ParticipantHandle;
  ownerOnly: boolean;
  contributors: ParticipantHandle[];
  currentVersion: number;
  /** When the owner last looked (before this open marks it): the "since 9:10" time. Null: never. */
  ownerSeenAt: number | null;
  lastChangeBy: ParticipantHandle | null;
  lastChangeSummary: string | null;
  createdAt: number;
  updatedAt: number;
};

export type LiveChangeRow = {
  version: number;
  author: ParticipantHandle;
  /** The server's sentence about the version. Agent text: render as plain text. */
  summary: string;
  acceptedBy: "owner" | null;
  createdAt: number;
  hasOps: boolean;
};

/** An open proposal: the ops as the stored JSON (what the owner is shown) and the hash that must come back with the owner's answer. */
export type LiveProposalView = {
  id: string;
  author: ParticipantHandle;
  baseVersion: number;
  /** Parsed items; empty when the stored JSON could not be read (then the proposal cannot be answered item by item). */
  items: LiveProposalItem[];
  opsJson: string | null;
  contentHash: string;
  note: string | null;
  createdAt: number;
  expiresAt: number;
};

export type LiveProposalItem = {
  index: number;
  op: "add" | "edit" | "move" | "remove";
  /** The node this item is about (null for an add at the top level). */
  targetId: string | null;
  text?: string;
  note?: string | null;
  done?: boolean;
  parentId?: string | null;
};

/** What others did since the rings began (`live.get.sinceSeen`). When `complete` is false only `versions` per author is true and `movedFrom` is empty. */
export type LiveSinceAuthor = { author: ParticipantHandle; versions: number; added: number; moved: number; reworded: number; edited: number; ticked: number; unticked: number; removed: number };
export type LiveMovedFrom = { nodeId: string; fromParentId: string | null; fromText: string | null; by: ParticipantHandle };
export type LiveSinceSeen = { since: number; complete: boolean; byAuthor: LiveSinceAuthor[]; movedFrom: LiveMovedFrom[] };

export type LiveObjectData = {
  artifact: LiveArtifactMeta;
  doc: LiveDoc;
  looseSentences: string[];
  changes: LiveChangeRow[];
  /** The oldest version the owner can scrub to (can be 0, the empty object before version 1). */
  oldestScrubVersion: number;
  proposals: LiveProposalView[];
  /** Null (or absent, on an older server) when no ring shows. */
  sinceSeen?: LiveSinceSeen | null;
};

export type LiveOpResultView = {
  index: number;
  op: string;
  route: "direct" | "proposal" | "refused";
  code?: string | undefined;
  reason?: string | undefined;
  id?: string | undefined;
  tempId?: string | undefined;
  loose?: boolean | undefined;
};

export type LiveBatchResult = {
  artifactId: string;
  version: number;
  changed: boolean;
  summary: string | null;
  results: LiveOpResultView[];
  idMap: Record<string, string>;
  loose: string[];
};

export type LiveRestoreResult = { artifactId: string; version: number; restoredFrom: number; summary: string };

export type LiveHistoryChange = {
  version: number;
  author: ParticipantHandle;
  summary: string;
  acceptedBy: "owner" | null;
  createdAt: number;
  /** The stored `LiveChange` JSON, inside the scrub window; null past it. */
  ops: string | null;
};

export type LiveHistory = { changes: LiveHistoryChange[]; oldestScrubVersion: number; isDone: boolean };

export type LiveProposalResult = {
  status: "accepted" | "partly" | "rejected" | "stale" | "expired" | "withdrawn" | string;
  version: number | null;
  acceptedItems: number[];
  summary: string | null;
};

export type LiveRequestRow = {
  requestId: string;
  target: ParticipantHandle;
  kind: "expand" | "critique";
  nodeId: string | null;
  note: string | null;
  status: "open" | "fulfilled" | "expired" | "cancelled" | string;
  createdAt: number;
  expiresAt: number;
  fulfilledAt: number | null;
  /** The median gap between the target's check-ins (`requests.listForArtifact`); null or absent: not known. */
  usualGapMs?: number | null;
};

/** What the shelf needs to draw a live kind: the stored shape (at most 24 nodes) and the server's change line facts. */
export type LiveShelfEntry = {
  id: string;
  /** "document": any other kind with suggestions waiting (it has no shape; the shelf says only that suggestions wait). */
  kind: LiveKind | "document";
  shape: LiveShape | null;
  changedSinceSeen: boolean;
  openProposals: number;
  lastChangeSummary: string | null;
  lastChangeBy: ParticipantHandle | null;
  lastChangeAt: number | null;
  ownerSeenAt: number | null;
  /** Changes by others since the owner last opened it (`playground.list`'s `changesSinceSeen`): the shelf's "N new". */
  changesSinceSeen?: number;
};

export type LiveCreateInput = {
  roomId?: string;
  kind: LiveKind;
  title: string;
  ops?: LiveOp[];
  originMessageId?: string;
  clientId: string;
};

export type LiveEditInput = { artifactId: string; baseVersion: number; ops: LiveOp[]; clientId: string };

export type LiveProposalAnswer = {
  proposalId: string;
  contentHash: string;
  decision: "accept" | "reject";
  /** Item indexes the owner accepted. Omitted: all. Empty: nothing, which is a reject. */
  items?: number[];
  /** A document's head version as the diff showed it. Required by the server whenever `items` picks some of a document's changes. */
  expectedVersion?: number;
};

export type LiveRequestInput = {
  artifactId: string;
  target: ParticipantHandle;
  kind: "expand" | "critique";
  nodeId?: string;
  note?: string;
};

/** One row of `proposals.listForArtifact`: a proposal's metadata, never its text. At most 50, newest first. */
export type ProposalListRow = {
  proposalId: string;
  artifactId: string;
  author: ParticipantHandle;
  baseVersion: number;
  kind: "ops" | "content";
  contentHash: string;
  /** Agent text: plain. */
  note: string | null;
  status: "open" | "accepted" | "partly" | "rejected" | "stale" | "withdrawn" | "expired" | string;
  acceptedItems: number[] | null;
  createdAt: number;
  resolvedAt: number | null;
  expiresAt: number;
};

/** One changed block of a suggested document, from `proposals.getDocumentDiff` (core's `DiffItem`). The texts are agent text: plain. */
export type DocDiffItem = {
  index: number;
  op: "replace" | "add" | "remove";
  unitKind: string;
  beforeText: string | null;
  afterText: string | null;
  conflict: boolean;
  conflictReason: string | null;
};

/** `proposals.getDocumentDiff`: a proposed document set against the version the owner has now. `currentVersion` and `contentHash` ride back with the owner's answer. */
export type DocumentDiff = {
  proposalId: string;
  artifactId: string;
  author: ParticipantHandle;
  status: string;
  baseVersion: number;
  currentVersion: number;
  contentHash: string;
  note: string | null;
  createdAt: number;
  expiresAt: number;
  baseAvailable: boolean;
  rebased: boolean;
  /** The change was too large to align exactly, so some items group several changes. */
  coarse: boolean;
  items: DocDiffItem[];
};

/** `ledger.setEnabled`: the room's ledger list (null while off) and its head version. */
export type LedgerState = { roomId: string; enabled: boolean; artifactId: string | null; version: number | null };

export interface ObjectsPort {
  /** `live.kindsEnabled`: whether new maps, boards and lists may be made. Existing ones always open. */
  watchEnabled(cb: (on: boolean) => void): () => void;
  setEnabled(on: boolean): Promise<void>;
  /** The head, its change sentences, Loose and open proposals. `null` when it is gone or not live. */
  watchObject(artifactId: string, cb: (data: LiveObjectData | null) => void): () => void;
  watchRequests(artifactId: string, cb: (rows: LiveRequestRow[]) => void): () => void;
  /** Shapes for the shelf, one subscription (`playground.list`). */
  watchShelf(cb: (entries: LiveShelfEntry[]) => void): () => void;
  create(input: LiveCreateInput): Promise<LiveBatchResult>;
  edit(input: LiveEditInput): Promise<LiveBatchResult>;
  /** Mark seen (all rings) or selecting nodes (those rings only). */
  markSeen(artifactId: string, nodeIds?: string[]): Promise<void>;
  /** The owner opened it: it leaves the table. */
  markOpened(artifactId: string): Promise<void>;
  restore(input: { artifactId: string; version: number; clientId: string }): Promise<LiveRestoreResult>;
  reattach(input: { artifactId: string; nodeIds: string[]; parentId: string | null; clientId: string }): Promise<LiveBatchResult>;
  discardLoose(input: { artifactId: string; nodeIds?: string[]; clientId: string }): Promise<LiveBatchResult>;
  history(artifactId: string, beforeVersion?: number): Promise<LiveHistory>;
  resolveProposal(answer: LiveProposalAnswer): Promise<LiveProposalResult>;
  createRequest(input: LiveRequestInput): Promise<{ requestId: string; created: boolean; expiresAt: number }>;
  cancelRequest(requestId: string): Promise<void>;
  /** One artifact's proposals with this status (`proposals.listForArtifact`): documents' open suggestions, a ledger's withdrawn ones. */
  watchProposals(artifactId: string, status: "open" | "withdrawn", cb: (rows: ProposalListRow[]) => void): () => void;
  /** A suggested document's changes against its head (`proposals.getDocumentDiff`, an action). `null` when it is not a document proposal or its text is gone. */
  documentDiff(proposalId: string): Promise<DocumentDiff | null>;
  /** Switches a room's ledger on or off (`ledger.setEnabled`). */
  setLedger(roomId: string, enabled: boolean): Promise<LedgerState>;
}

export type { LiveDoc, LiveNode, LiveOp, LiveShape };
