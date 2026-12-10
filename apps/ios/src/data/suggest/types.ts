// Ownership: What the app knows about suggested edits on a document and the room ledger and the one backend contract
// the demo and the live Convex implement: the open content proposals of one document (a subscription while it is open), its diff (one action
// per proposal and head version), the owner's resolve, the one-step Undo, and the ledger's state and switch. Every shape mirrors
// `convex/proposals.ts` and `convex/ledger.ts`. Text in a diff is an agent's: untrusted, drawn as plain text.
import type { DiffConflict, DiffItem, ParticipantHandle } from "@parley/core";
import type { Unsub } from "../live/types";

export type { Unsub };

/** An open suggested version of a document (`proposals.listForArtifact`, kind "content"). */
export type DocProposalRow = {
  id: string;
  artifactId: string;
  author: ParticipantHandle;
  baseVersion: number;
  /** The hash the owner was shown: a resolve sends it back, and the server refuses when it moved. */
  contentHash: string;
  note: string | null;
  createdAt: number;
  expiresAt: number;
};

/** `proposals.getDocumentDiff`: against the CURRENT version, whatever version the proposal was made on. */
export type DocDiff = {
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
  /** The change was too large to align exactly, so blocks were paired by position or adjacent changes grouped. */
  coarse: boolean;
  items: DiffItem[];
  conflicts: DiffConflict[];
};

export type DocResolve = {
  status: "accepted" | "partly" | "rejected" | "stale" | "expired" | string;
  version: number | null;
  acceptedItems: number[];
  summary: string | null;
  /** Demo only: the text of the version written, because the demo room has no server to read it back from. */
  content?: string;
};

export type DocUndo = { currentVersion: number; revertedFromVersion: number; restoredVersion: number; /** Demo only. */ content?: string };

export type LedgerState = { roomId: string; enabled: boolean; artifactId: string | null; version: number | null };

export type SuggestBackend = {
  mode: "demo" | "live";
  /** The open content proposals of one document, oldest first. Only while the document is open. */
  watchOpen: (artifactId: string, cb: (rows: DocProposalRow[]) => void) => Unsub;
  /** One read per proposal and head version; null when the proposal is not a content proposal or its text is gone. */
  diff: (proposalId: string) => Promise<DocDiff | null>;
  /** One write: the picks the owner held, the hash and the version the owner was shown. Refusals come as `LiveError` with the server's own sentence and code. */
  resolve: (i: { proposalId: string; contentHash: string; decision: "accept" | "reject"; items?: number[]; expectedVersion?: number }) => Promise<DocResolve>;
  /** Undo after an accept: a new version with the text of the one before (never a rewrite of history). */
  undo: (roomId: string, artifactId: string) => Promise<DocUndo>;
  /** The owner opened a document: `playground.markOpened`, so it comes off the table. One call per open. */
  markOpened: (artifactId: string) => Promise<void>;
  watchLedger: (roomId: string, cb: (s: LedgerState | null) => void) => Unsub;
  setLedger: (roomId: string, enabled: boolean) => Promise<LedgerState>;
  /** Demo only: documents' versions and the ledger's room, so a screen can be shot. */
  demo?: { reset: () => void };
};
