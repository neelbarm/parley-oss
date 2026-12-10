/**
 * Ownership: Live kinds (map, board, list) schemas, caps and refusal codes for the pure live engine
 * (`packages/core/src/live/schema.ts`): `Node`, the caps and `Op`.
 */

import { z } from "zod";
import {
  ARTIFACT_POLICIES,
  LIVE_ARTIFACT_KINDS,
  PARTICIPANT_HANDLES,
  SCHEMA_V2_LIMITS,
  type LiveArtifactKind,
  type ParticipantHandle,
} from "../constants";

/** Caps per live kind. Depth 1 is a node whose `parentId` is null. */
export type LiveKindCaps = {
  /** Deepest allowed node depth (1 = top level). */
  readonly maxDepth: number;
  /** Most nodes at depth 1 that are containers (board columns, list sections). Null: no separate cap. */
  readonly maxContainers: number | null;
  /** Most items (map: every node; board: cards; list: rows). */
  readonly maxItems: number;
  /** Longest node text, in UTF-16 code units (the same measure as every other cap in core). */
  readonly textChars: number;
};

export const LIVE_CAPS: Readonly<Record<LiveArtifactKind, LiveKindCaps>> = {
  map: { maxDepth: 6, maxContainers: null, maxItems: 300, textChars: 80 },
  board: { maxDepth: 2, maxContainers: 8, maxItems: 200, textChars: 120 },
  // Sections have no spec cap; 20 keeps the doc small (the ledger uses 5).
  list: { maxDepth: 2, maxContainers: 20, maxItems: 300, textChars: 200 },
};

/** Limits shared by every live kind. */
export const LIVE_LIMITS = {
  /** At most 20 ops and 12 adds per agent call. */
  agentOpsPerBatch: 20,
  agentAddsPerBatch: 12,
  /** Owner batches are larger (pasting many lines); restores are not batches and are not capped. */
  ownerOpsPerBatch: 300,
  /** Matches the proposal note cap. */
  noteChars: SCHEMA_V2_LIMITS.proposalNoteChars,
  summaryChars: SCHEMA_V2_LIMITS.liveChangeSummaryChars,
  /** Versions whose ops are kept for scrubbing. */
  scrubVersions: 50,
  tempIdChars: 40,
  nodeIdChars: 64,
} as const;

/** The five fixed sections of a room ledger, in order. */
export const LEDGER_SECTION_TITLES = [
  "Purpose",
  "Decisions",
  "Who is doing what",
  "Open questions",
  "Facts to remember",
] as const;

export const liveKindSchema = z.enum(LIVE_ARTIFACT_KINDS);
export const livePolicySchema = z.enum(ARTIFACT_POLICIES);
export type LivePolicy = z.infer<typeof livePolicySchema>;

const DAY_KEY_RE = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
export const liveDueSchema = z.string().regex(DAY_KEY_RE, "due must be a day key YYYY-MM-DD");

/**
 * One node, the same shape as `liveNodeValidator` in `convex/schema.ts`, plus `via`.
 * `via: "owner"` marks a node the owner placed on someone else's behalf (a node added from a slip: `author`
 * is the speaker, the owner dot is drawn). B8 must widen the Convex validator before storing it.
 */
export const liveNodeSchema = z
  .object({
    id: z.string().min(1).max(LIVE_LIMITS.nodeIdChars),
    parentId: z.string().min(1).max(LIVE_LIMITS.nodeIdChars).nullable(),
    order: z.number().finite(),
    text: z.string(),
    note: z.string().optional(),
    author: z.enum(PARTICIPANT_HANDLES),
    createdV: z.number().int().nonnegative(),
    editedBy: z.enum(PARTICIPANT_HANDLES).optional(),
    /**
     * B9 C1: who wrote the text now, and who wrote the note now, kept apart. `editedBy` is only the
     * last editor of either, so a note edit by the owner must not relabel an agent's reworded text
     * (nor the reverse). Absent on nodes from before this field: see `liveTextBy` and `liveNoteBy`.
     */
    textBy: z.enum(PARTICIPANT_HANDLES).optional(),
    noteBy: z.enum(PARTICIPANT_HANDLES).optional(),
    editedV: z.number().int().nonnegative().optional(),
    done: z.boolean().optional(),
    due: liveDueSchema.optional(),
    via: z.literal("owner").optional(),
  })
  .strict();
export type LiveNode = z.infer<typeof liveNodeSchema>;

/**
 * Who wrote a legacy node's words (no `textBy` or `noteBy`): `editedBy` covered both its text and its
 * note, so any agent's hand makes both agent text (never label an agent's words human).
 */
function legacyWriter(n: LiveNode): ParticipantHandle {
  if (n.author !== "owner") return n.author;
  if (n.editedBy !== undefined && n.editedBy !== "owner") return n.editedBy;
  return n.editedBy ?? n.author;
}

/** Who wrote the node's text as it stands (B9 C1). */
export function liveTextBy(n: LiveNode): ParticipantHandle {
  return n.textBy ?? legacyWriter(n);
}

/** Who wrote the node's note as it stands (B9 C1). */
export function liveNoteBy(n: LiveNode): ParticipantHandle {
  return n.noteBy ?? legacyWriter(n);
}

/** Why a node sits in the Loose tray. */
export const LIVE_LOOSE_REASONS = ["parent_removed"] as const;
export type LiveLooseReason = (typeof LIVE_LOOSE_REASONS)[number];

/** Same shape as `liveLooseValidator`; `reason` is one of `LIVE_LOOSE_REASONS`. */
export const liveLooseSchema = z
  .object({ nodeId: z.string().min(1), reason: z.string().min(1), version: z.number().int().nonnegative() })
  .strict();
export type LiveLoose = z.infer<typeof liveLooseSchema>;

/**
 * The versioned state of a live object: the `liveDocs` fields the engine owns.
 * Loose nodes keep `parentId: null` and are listed in `loose`; they are never part of the tree.
 */
export const liveDocSchema = z
  .object({
    kind: liveKindSchema,
    version: z.number().int().nonnegative(),
    nodes: z.array(liveNodeSchema),
    unseen: z.array(z.string()),
    loose: z.array(liveLooseSchema),
  })
  .strict();
export type LiveDoc = z.infer<typeof liveDocSchema>;

const tempIdSchema = z.string().trim().min(1).max(LIVE_LIMITS.tempIdChars);
const refSchema = z.string().trim().min(1).max(LIVE_LIMITS.nodeIdChars);

/**
 * Agent ops, the `edit_artifact` wire format. Strict: an agent cannot name an
 * author, an id for a new node, or a version. `parent_id` may be a stored id or a `temp_id` from an
 * earlier add in the same batch; null is the top level. `after_id` omitted appends, null puts it first.
 */
export const liveAgentAddOpSchema = z
  .object({
    op: z.literal("add"),
    temp_id: tempIdSchema,
    parent_id: refSchema.nullable(),
    after_id: refSchema.nullable().optional(),
    text: z.string(),
    note: z.string().optional(),
    due: liveDueSchema.optional(),
  })
  .strict();

export const liveAgentEditOpSchema = z
  .object({
    op: z.literal("edit"),
    id: refSchema,
    text: z.string().optional(),
    note: z.string().nullable().optional(),
    due: liveDueSchema.nullable().optional(),
    done: z.boolean().optional(),
  })
  .strict();

export const liveAgentMoveOpSchema = z
  .object({
    op: z.literal("move"),
    id: refSchema,
    parent_id: refSchema.nullable(),
    after_id: refSchema.nullable().optional(),
  })
  .strict();

export const liveAgentRemoveOpSchema = z.object({ op: z.literal("remove"), id: refSchema }).strict();

export const liveAgentOpSchema = z.discriminatedUnion("op", [
  liveAgentAddOpSchema,
  liveAgentEditOpSchema,
  liveAgentMoveOpSchema,
  liveAgentRemoveOpSchema,
]);
export type LiveAgentOp = z.infer<typeof liveAgentOpSchema>;

/** An agent batch: at most 20 ops, at most 12 of them adds. */
export const liveAgentOpsSchema = z
  .array(liveAgentOpSchema)
  .min(1)
  .max(LIVE_LIMITS.agentOpsPerBatch)
  .refine((ops) => ops.filter((o) => o.op === "add").length <= LIVE_LIMITS.agentAddsPerBatch, {
    message: `at most ${LIVE_LIMITS.agentAddsPerBatch} adds per batch`,
  });

/**
 * Owner ops: the agent ops, plus on `add` an optional `author` (a node added from a slip is the
 * speaker's, placed by the owner: `via: "owner"`) and `section` (a list section rather than a row).
 * A `move` of a loose node re-attaches it; a `remove` of a loose node discards it.
 */
export const liveOwnerAddOpSchema = liveAgentAddOpSchema
  .extend({ author: z.enum(PARTICIPANT_HANDLES).optional(), section: z.boolean().optional() })
  .strict();

export const liveOwnerOpSchema = z.discriminatedUnion("op", [
  liveOwnerAddOpSchema,
  liveAgentEditOpSchema,
  liveAgentMoveOpSchema,
  liveAgentRemoveOpSchema,
]);
export type LiveOwnerOp = z.infer<typeof liveOwnerOpSchema>;
export type LiveOp = LiveOwnerOp;

export const liveOwnerOpsSchema = z.array(liveOwnerOpSchema).min(1).max(LIVE_LIMITS.ownerOpsPerBatch);

/** Where the router sent an op. */
export type LiveRoute = "direct" | "proposal" | "refused";

/** Why an op was refused, or why it became a proposal. */
export const LIVE_REFUSAL_CODES = [
  "GONE",
  "INVALID_TEXT",
  "TEXT_TOO_LONG",
  "NOTE_TOO_LONG",
  "CAP_ITEMS",
  "CAP_CONTAINERS",
  "CAP_DEPTH",
  "SHAPE",
  "CYCLE",
  "UNKNOWN_PARENT",
  "PARENT_REFUSED",
  "DUPLICATE_TEMP_ID",
  "EMPTY_EDIT",
  "LOOSE",
  "TOO_MANY_OPS",
  "TOO_MANY_ADDS",
] as const;
export type LiveRefusalCode = (typeof LIVE_REFUSAL_CODES)[number];

export const LIVE_PROPOSAL_REASONS = [
  "NOT_OWNED",
  "REWORDED",
  "CONTAINER",
  "PROPOSE_ONLY",
  "PARENT_PROPOSED",
  "OTHERS_BELOW",
] as const;
export type LiveProposalReason = (typeof LIVE_PROPOSAL_REASONS)[number];

/** Who is acting. Host routes as an agent. `owner` may change anything. */
export type LiveActor = ParticipantHandle;

export function isLiveOwner(actor: ParticipantHandle): actor is "owner" {
  return actor === "owner";
}
