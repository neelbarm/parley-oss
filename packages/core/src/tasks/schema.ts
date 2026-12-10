/**
 * Ownership: Task enums, wire schemas (`task_turn`, the runner relay result, the create sheet) and the
 * plain state types the pure task module works on (`packages/core/src/tasks/schema.ts`).
 */

import type { Presentation } from "../present/report";
import { z } from "zod";
import { INLINE_ARTIFACT_KINDS, TASK_LIMITS } from "../constants";
import { liveAgentOpsSchema } from "../live/schema";
import { taskDoneWhenSchema, taskFinishChecksSchema } from "./finish";

export const TASK_TYPES = ["work", "council"] as const;
export type TaskType = (typeof TASK_TYPES)[number];

export const TASK_STATUSES = ["draft", "running", "waiting_owner", "review", "done", "stopped", "expired"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_STEP_STATUSES = ["todo", "doing", "blocked", "done", "skipped"] as const;
export type TaskStepStatus = (typeof TASK_STEP_STATUSES)[number];

export const TASK_TICKET_REASONS = ["start", "handoff", "mention", "owner", "council", "revise"] as const;
export type TaskTicketReason = (typeof TASK_TICKET_REASONS)[number];

export const TASK_TICKET_STATUSES = ["open", "used", "passed", "expired", "cancelled"] as const;
export type TaskTicketStatus = (typeof TASK_TICKET_STATUSES)[number];

export const TASK_TURN_KINDS = [
  "start",
  "claim",
  "update",
  "handoff",
  "mention",
  "message",
  "artifact",
  "pass",
  "result",
  "accept",
  "revise",
  "nudge",
  "ping",
  "refused",
  "budget",
  "checkpoint",
  "extend",
  "stall",
  "stop",
  "expire",
  "phase",
] as const;
export type TaskTurnKind = (typeof TASK_TURN_KINDS)[number];

export const TASK_VIAS = ["mcp", "rest", "paste", "app", "runner", "engine"] as const;
export type TaskVia = (typeof TASK_VIAS)[number];

/** Why a task waits on the owner (`waiting_owner`). */
export const TASK_WAIT_REASONS = [
  "budget_turns",
  "budget_writes",
  "checkpoint",
  "pair",
  "agent_budget",
  "daily",
  "nobody",
  "blocked",
  "refusals",
  "round",
] as const;
export type TaskWaitReason = (typeof TASK_WAIT_REASONS)[number];

export const TASK_END_REASONS = ["accepted", "taken_over", "stopped", "expired"] as const;
export type TaskEndReason = (typeof TASK_END_REASONS)[number];

export const TASK_COUNCIL_PHASES = [1, 2, 3] as const;
export type TaskCouncilPhase = (typeof TASK_COUNCIL_PHASES)[number];

/**
 * A member handle. Not `ParticipantHandle`: runners (claude, codex, gemini, copilot) join in TB6, and
 * membership of the task is the check, not a closed list here.
 */
export const TASK_RESERVED_HANDLES = ["owner", "parley", "everyone", "host_owner"] as const;
export const taskHandleSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,31}$/, "a handle is lower-case letters, digits and underscores")
  .refine((h) => !(TASK_RESERVED_HANDLES as readonly string[]).includes(h), "reserved handle");

/** Step ids are "s1" to "s12": the step's number, stable because steps are never deleted. */
export const taskStepIdSchema = z.string().regex(/^s(?:[1-9]|1[0-2])$/, "step ids are s1 to s12");

export function taskStepId(n: number): string {
  return `s${n}`;
}

export function taskStepNumber(id: string): number {
  return Number(id.slice(1));
}

const stepTextSchema = z.string().min(1).max(TASK_LIMITS.stepTextChars);
const noteSchema = z.string().min(1).max(TASK_LIMITS.noteChars);

/** `task_turn`. Strict: members, lead, goal, budget, deadline and type cannot be named. */
export const taskTurnInputSchema = z
  .object({
    task_id: z.string().min(1).max(128),
    ticket_id: z.string().min(1).max(128),
    message: z.string().min(1).max(TASK_LIMITS.messageChars).optional(),
    to: taskHandleSchema.optional(),
    claim_step_id: taskStepIdSchema.optional(),
    step_updates: z
      .array(
        z
          .object({
            step_id: taskStepIdSchema,
            status: z.enum(["todo", "doing", "blocked", "done"]).optional(),
            note: noteSchema.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(TASK_LIMITS.stepUpdatesPerTurn)
      .optional(),
    add_steps: z
      .array(z.object({ text: stepTextSchema, owner: taskHandleSchema.optional() }).strict())
      .min(1)
      .max(TASK_LIMITS.stepsAddedPerTurn)
      .optional(),
    handoff: z
      .object({ to: taskHandleSchema, step_id: taskStepIdSchema.optional(), note: noteSchema.optional() })
      .strict()
      .optional(),
    artifact: z
      .object({
        title: z.string().min(1).max(200),
        kind: z.enum(INLINE_ARTIFACT_KINDS),
        content: z.string().min(1),
      })
      .strict()
      .optional(),
    edit_artifact: z
      .object({
        artifact_id: z.string().min(1).max(128),
        base_version: z.number().int().nonnegative(),
        ops: liveAgentOpsSchema,
      })
      .strict()
      .optional(),
    // FINISH: `checks` is the filer's word on each item of the owner's finish line (`done_when`); strict, and checked against the task too.
    result: z.object({ content: z.string().min(1), checks: taskFinishChecksSchema.optional() }).strict().optional(),
    /** The dry run: with `result`, answers how it would be arranged and files nothing. */
    check: z.literal(true).optional(),
    pass: z.literal(true).optional(),
    idempotency_key: z.string().min(1).max(TASK_LIMITS.idempotencyKeyChars),
  })
  .strict();
export type TaskTurnInput = z.infer<typeof taskTurnInputSchema>;

/** The create sheet. Ranges are checked by `taskValidateCreate`. */
export const taskCreateInputSchema = z
  .object({
    title: z.string().min(1).max(TASK_LIMITS.titleChars),
    goal: z.string().min(1).max(TASK_LIMITS.goalChars),
    type: z.enum(TASK_TYPES),
    members: z
      .array(z.object({ participant: taskHandleSchema, role: z.string().min(1).max(TASK_LIMITS.roleChars).optional() }).strict())
      .min(TASK_LIMITS.membersMin)
      .max(TASK_LIMITS.membersMax),
    lead: taskHandleSchema.optional(),
    turnsMax: z.number().int().optional(),
    writesMax: z.number().int().optional(),
    checkpointEvery: z.number().int().nullable().optional(),
    deadlineMs: z.number().int().optional(),
    askEachRound: z.boolean().optional(),
    steps: z
      .array(z.object({ text: stepTextSchema, owner: taskHandleSchema.optional() }).strict())
      .max(TASK_LIMITS.stepsMax)
      .optional(),
    /** FINISH: the owner's finish line, 0 to 5 lines (trimmed, 1 to 140 characters each). Stored on the task once, never in `TaskState`. */
    doneWhen: taskDoneWhenSchema.optional(),
  })
  .strict();
export type TaskCreateInput = z.infer<typeof taskCreateInputSchema>;

export type TaskMember = { participant: string; role?: string };

export type TaskStep = {
  id: string;
  text: string;
  /** A member, "owner" (the owner's own step), or null (unowned). */
  owner: string | null;
  status: TaskStepStatus;
  note?: string;
  /** Who wrote `note` (TB1 addition; TB2 stores it). Absent on a note of unknown origin: treated as an agent's. */
  noteBy?: string;
  /** Who last wrote `text` (TB1 addition). Absent means `addedBy`. */
  textBy?: string;
  addedBy: string;
  updatedBy: string;
  updatedAt: number;
};

export type TaskBudget = {
  turnsMax: number;
  turnsUsed: number;
  writesMax: number;
  writesUsed: number;
  perAgentMax: number;
};

/** A hand-off or mention dropped at a cap, kept so the owner's Continue or Give more can resume it. */
export type TaskHeldChain = {
  participant: string;
  from: string;
  reason: "handoff" | "mention";
  stepId?: string;
  note?: string;
};

export type TaskCouncilState = {
  phase: TaskCouncilPhase;
  chair: string;
  phaseStartedAt: number;
  phaseEndsAt: number;
  askEachRound: boolean;
  /** Members who filed a turn in each phase, in the order they landed. */
  answered: { 1: string[]; 2: string[]; 3: string[] };
  /** Named absent when a phase closed without them. */
  absent: { 1: string[]; 2: string[] };
  /** Per reader: label ("A", "B", ...) to the member whose answer it stands for. Set when phase 2 opens. */
  labels: Record<string, Record<string, string>>;
};

/**
 * The part of a `tasks` row the pure rules read and write. Fields after `attachedArtifactIds` are not
 * in the task table; TB2 stores them on the row.
 */
export type TaskState = {
  type: TaskType;
  status: TaskStatus;
  waitReason: TaskWaitReason | null;
  title: string;
  goal: string;
  members: TaskMember[];
  lead: string;
  steps: TaskStep[];
  budget: TaskBudget;
  /** Agent turns in a row before the checkpoint; null is "run to the end". */
  checkpointEvery: number | null;
  agentTurnsSinceOwner: number;
  createdAt: number;
  startedAt: number | null;
  deadlineAt: number;
  attachedArtifactIds: string[];
  council: TaskCouncilState | null;
  /** "a>b" to hand-offs plus mentions since the owner's last action. */
  pairCounts: Record<string, number>;
  /** Turns each member has taken in this task. */
  agentTurns: Record<string, number>;
  lastTurnAt: number | null;
  lastTurnBy: Record<string, number>;
  /** `taskMessageKey` of every message filed in this task (the duplicate rule, 5.6). */
  messageKeys: string[];
  held: TaskHeldChain | null;
  /** Extra turns the owner's Wrap up or Send back gave the lead (or chair) alone, above `perAgentMax`. */
  leadExtraTurns: number;
  /** The last log number written (`taskTurns.n`). */
  logN: number;
};

export type TaskTicket = {
  id: string;
  participant: string;
  reason: TaskTicketReason;
  stepId?: string;
  /** A member or "owner". */
  from?: string;
  note?: string;
  /** Hand-offs merged into this ticket because the member already held one (5.3). */
  more?: { from: string; stepId?: string; note?: string }[];
  hop: number;
  status: TaskTicketStatus;
  refusals: number;
  /** The refusal rate limit (review C2): when the current period opened, and refusals logged in it. */
  refusalWindowStart?: number;
  refusalWindowCount?: number;
  /** A `revise` ticket: how the text that was sent back is arranged, and what is missing. */
  presentation?: Presentation | undefined;
  createdAt: number;
};

/** A ticket to write; the caller assigns the id. */
export type TaskNewTicket = Omit<TaskTicket, "id" | "status" | "refusals" | "createdAt" | "refusalWindowStart" | "refusalWindowCount">;

/** One `taskTurns` row; the caller adds `taskId` and `createdAt`. */
export type TaskLogEntry = {
  n: number;
  actor: string;
  via?: TaskVia;
  kind: TaskTurnKind;
  stepId?: string;
  to?: string;
  /** Agent words (at most 280) or the refusal code; drawn quoted and attributed, never as Parley's sentence. */
  text?: string;
  code?: string;
  sealed?: true;
  /** Parley's own detail for its sentence (counts, reasons). */
  detail?: {
    reason?: TaskWaitReason;
    turns?: number;
    writes?: number;
    phase?: TaskCouncilPhase;
    /** Steps finished by this turn (or, on `expire`, steps done in all). */
    done?: number;
    total?: number;
    absent?: string[];
    /** The turn made or edited something (one write). */
    wrote?: true;
    /** Pause rows: the hand-off or mention that was held, so the sentence never reads live state. */
    from?: string;
    /** Which of the owner's actions an `extend`, `revise` or `accept` row records. */
    act?: "continue" | "turns" | "writes" | "deadline" | "wrap_up" | "send_back" | "take_over" | "accept";
  };
};

/**
 * The runner relay result (research 10, TS0): one JSON object, every field required, `handoff_to`
 * nullable. `done` marks the ticket's step done; `pass` is "nothing to add"; `result` files the
 * result (the lead, or a council's chair in round 3) through the same composer as every agent's.
 */
export const taskRelayResultSchema = z
  .object({
    kind: z.enum(["message", "handoff", "done", "pass", "result"]),
    text: z.string().max(TASK_LIMITS.messageChars),
    handoff_to: taskHandleSchema.nullable(),
    // The result rides in its own field, so the 50 KB cap never applies to a message (review N-c).
    // It is checked again in bytes by the reducer.
    result: z.string().max(TASK_LIMITS.resultBytes).nullable(),
    // FINISH: read leniently (`taskFinishFromRunner`); absent from the installed Mac app's older schema.
    // No length cap here: a runner's slip must never refuse its result. The output cap bounds it; the read keeps the first 20.
    checks: z.array(z.unknown()).nullable().optional(),
  })
  .strict()
  .refine((r) => (r.kind === "result") === (r.result !== null), {
    message: "result is set exactly when kind is result",
  });
export type TaskRelayResult = z.infer<typeof taskRelayResultSchema>;

/** The same shape as a JSON Schema, for `--json-schema` / `--output-schema` (strict: all required). */
export const TASK_RELAY_JSON_SCHEMA = {
  type: "object",
  properties: {
    kind: { type: "string", enum: ["message", "handoff", "done", "pass", "result"] },
    text: { type: "string", maxLength: TASK_LIMITS.messageChars },
    handoff_to: { type: ["string", "null"] },
    result: { type: ["string", "null"], maxLength: TASK_LIMITS.resultBytes },
    checks: {
      type: ["array", "null"],
      items: {
        type: "object",
        properties: {
          n: { type: "integer" },
          met: { type: "boolean" },
          note: { type: ["string", "null"], maxLength: TASK_LIMITS.checkNoteChars },
        },
        required: ["n", "met", "note"],
        additionalProperties: false,
      },
    },
  },
  required: ["kind", "text", "handoff_to", "result", "checks"],
  additionalProperties: false,
} as const;
