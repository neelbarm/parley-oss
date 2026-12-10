// Ownership: tolerant Zod readers for the Tasks owner API (`convex/tasks.ts`). Display fields fall back; the facts a state is
// drawn from (status, ids, counts) must parse or the row is dropped, so a garbled row never reads as a claim.
import { previewSchema, TASK_END_REASONS, TASK_STATUSES, TASK_STEP_STATUSES, TASK_TYPES, TASK_WAIT_REASONS } from "@parley/core";
import { z } from "zod";

const status = z.enum(TASK_STATUSES);
const waitReason = z.enum(TASK_WAIT_REASONS).nullable().catch(null);
const type = z.enum(TASK_TYPES).catch("work");
const member = z.object({ participant: z.string(), role: z.string().optional().catch(undefined) }).passthrough();
const budget = z.object({
  turnsMax: z.number(),
  turnsUsed: z.number(),
  writesMax: z.number(),
  writesUsed: z.number(),
  perAgentMax: z.number().catch(10),
});
const step = z
  .object({
    id: z.string(),
    text: z.string(),
    owner: z.string().nullable().catch(null),
    status: z.enum(TASK_STEP_STATUSES).catch("todo"),
    note: z.string().optional().catch(undefined),
    noteBy: z.string().optional().catch(undefined),
    textBy: z.string().optional().catch(undefined),
    addedBy: z.string().catch(""),
    updatedBy: z.string().catch(""),
    updatedAt: z.number().catch(0),
  })
  .passthrough();

const finishCheck = z.object({ n: z.number().int(), met: z.boolean(), note: z.string().optional().catch(undefined) }).transform((c) => (c.note !== undefined ? c : { n: c.n, met: c.met }));

export const taskCardSchema = z
  .object({
    taskId: z.string(),
    title: z.string(),
    status,
    waitReason,
    line: z.string().catch(""),
    done: z.number().catch(0),
    total: z.number().catch(0),
    budget,
    deadlineAt: z.number().catch(0),
    resultArtifactId: z.string().nullable().catch(null),
    steps: z.array(z.object({ id: z.string(), status: z.enum(TASK_STEP_STATUSES).catch("todo") }).passthrough()).catch([]),
    members: z.array(z.string()).catch([]),
    holder: z.string().nullable().catch(null),
    resultAt: z.number().nullable().catch(null),
    // Tolerant: a preview that does not parse is no preview (the card falls back to the file row), never a broken card.
    resultPreview: previewSchema.nullable().catch(null),
    stalled: z.object({ participant: z.string(), since: z.number().catch(0) }).passthrough().nullable().catch(null),
    // FINISH: counts only. Absent (an older server) or garbled is no chip, never a wrong one.
    finish: z.object({ total: z.number(), met: z.number(), unchecked: z.number() }).passthrough().nullable().catch(null).default(null),
    council: z.object({
      phase: z.union([z.literal(1), z.literal(2), z.literal(3)]),
      phaseEndsAt: z.number(),
      answered: z.number().catch(0),
      expected: z.number().catch(0),
      askEachRound: z.boolean().catch(false),
      waitingForRound: z.boolean().catch(false),
    }).passthrough().nullable().catch(null),
  })
  .passthrough()
  .nullable();

/** One row of `tasks.list`. The list is read row by row (`parseRows`), so one garbled row never hides the others. */
export const taskListRowSchema = z
    .object({
      id: z.string(),
      roomId: z.string(),
      title: z.string(),
      type,
      status,
      waitReason,
      members: z.array(member).catch([]),
      lead: z.string().catch(""),
      summary: z.string().catch(""),
      budget,
      deadlineAt: z.number().catch(0),
      updatedAt: z.number().catch(0),
      endedAt: z.number().nullable().catch(null),
      resultArtifactId: z.string().nullable().catch(null),
      steps: z.array(z.object({ id: z.string(), text: z.string().catch(""), status: z.enum(TASK_STEP_STATUSES).catch("todo") }).passthrough()).catch([]),
      ownerSeenAt: z.number().nullable().catch(null),
      changed: z.boolean().catch(false),
    })
    .passthrough();

export const needingRowSchema = z
    .object({
      taskId: z.string(),
      roomId: z.string(),
      title: z.string(),
      kind: z.enum(["result", "waiting", "stalled"]),
      status,
      waitReason,
      sentence: z.string(),
      participant: z.string().nullable().catch(null),
      stepId: z.string().nullable().catch(null),
      at: z.number().catch(0),
    })
    .passthrough();

/** Reads a list one row at a time: a row that does not parse is left out, the rest stay. Not an array: the whole answer is dropped. */
export function parseRows<S extends z.ZodType>(schema: S, raw: unknown): Array<z.infer<S>> | null {
  if (!Array.isArray(raw)) return null;
  const out: Array<z.infer<S>> = [];
  for (const row of raw) {
    const p = schema.safeParse(row);
    if (p.success) out.push(p.data);
  }
  return out;
}

export const taskPageSchema = z
  .object({
    task: z
      .object({
        id: z.string(),
        roomId: z.string(),
        type,
        status,
        waitReason,
        waitTitle: z.string().nullable().catch(null),
        title: z.string(),
        goal: z.string().catch(""),
        // FINISH: the owner's lines; a line that is not text is left out, and an older server's missing list is none.
        doneWhen: z.array(z.unknown()).catch([]).default([]).transform((xs) => xs.filter((x): x is string => typeof x === "string")),
        members: z.array(member).catch([]),
        lead: z.string().catch(""),
        steps: z.array(step).catch([]),
        budget,
        checkpointEvery: z.number().nullable().catch(null),
        agentTurnsSinceOwner: z.number().catch(0),
        summary: z.string().catch(""),
        deadlineAt: z.number().catch(0),
        startedAt: z.number().nullable().catch(null),
        createdAt: z.number().catch(0),
        updatedAt: z.number().catch(0),
        endedAt: z.number().nullable().catch(null),
        endReason: z.enum(TASK_END_REASONS).nullable().catch(null),
        cardMessageId: z.string().nullable().catch(null),
        resultArtifactId: z.string().nullable().catch(null),
        resultMessageId: z.string().nullable().catch(null),
        ownerSeenAt: z.number().nullable().catch(null),
        changed: z.boolean().catch(false),
        result: z
          .object({
            contentHash: z.string(),
            by: z.string(),
            at: z.number().catch(0),
            content: z.string().nullable().catch(null),
            // Absent from a server before the reader shipped: the page then credits from its log rows.
            credited: z.array(z.object({ handle: z.string(), name: z.string() })).optional().catch(undefined),
            // FINISH: each check read on its own; a garbled one is dropped (its item reads as not checked).
            checks: z
              .array(z.unknown())
              .catch([])
              .default([])
              .transform((xs) => xs.flatMap((x) => {
                const p = finishCheck.safeParse(x);
                return p.success ? [p.data] : [];
              })),
          })
          .passthrough()
          .nullable()
          .catch(null),
        council: z.object({
          phase: z.union([z.literal(1), z.literal(2), z.literal(3)]),
          chair: z.string(),
          phaseStartedAt: z.number(),
          phaseEndsAt: z.number(),
          askEachRound: z.boolean().catch(false),
          waitingForRound: z.boolean().catch(false),
          rounds: z.array(z.object({
            phase: z.union([z.literal(1), z.literal(2), z.literal(3)]),
            answered: z.array(z.string()).catch([]),
            absent: z.array(z.string()).catch([]),
          }).passthrough()).catch([]),
          basisTurn: z.number().nullable().catch(null),
        }).passthrough().nullable().catch(null),
        version: z.number().catch(0),
      })
      .passthrough(),
    tickets: z
      .array(
        z
          .object({
            id: z.string(),
            participant: z.string(),
            reason: z.string().catch("start"),
            stepId: z.string().nullable().catch(null),
            from: z.string().nullable().catch(null),
            note: z.string().nullable().catch(null),
            stallStage: z.number().catch(0),
            createdAt: z.number().catch(0),
            nudgedAt: z.number().nullable().catch(null),
          })
          .passthrough(),
      )
      .catch([]),
    logHasMore: z.boolean().catch(false),
    refusedCount: z.number().catch(0),
    log: z
      .array(
        z
          .object({
            n: z.number(),
            actor: z.string(),
            kind: z.string(),
            sentence: z.string().catch(""),
            text: z.string().nullable().catch(null),
            to: z.string().nullable().catch(null),
            stepId: z.string().nullable().catch(null),
            messageId: z.string().nullable().catch(null),
            createdAt: z.number().catch(0),
            // TB5: a council answer or critique is sealed from the other agents until round 3 (never from the owner).
            sealed: z.boolean().catch(false),
            phase: z.union([z.literal(1), z.literal(2), z.literal(3)]).nullable().catch(null),
          })
          .passthrough(),
      )
      .catch([]),
    releaseOnAccept: z
      .array(z.object({ artifactId: z.string(), title: z.string().catch(""), kind: z.string().catch("file"), author: z.string().catch("host") }).passthrough())
      .optional()
      .catch(undefined),
    releaseHash: z.string().optional().catch(undefined),
    memberInfo: z
      .array(
        z
          .object({ participant: z.string(), displayName: z.string().catch(""), mode: z.string().catch("poller"), usualGapMs: z.number().nullable().catch(null) })
          .passthrough(),
      )
      .catch([]),
    thread: z
      .array(
        z
          .object({
            id: z.string(),
            seq: z.number(),
            author: z.string(),
            authorType: z.enum(["human", "agent"]).catch("agent"),
            text: z.string().catch(""),
            to: z.string().nullable().catch(null),
            outcome: z.string().nullable().catch(null),
            createdAt: z.number().catch(0),
          })
          .passthrough(),
      )
      .catch([]),
    threadHasMore: z.boolean().catch(false),
  })
  .passthrough()
  .nullable();

export const actResultSchema = z
  .object({ taskId: z.string(), status, waitReason, deduped: z.boolean().catch(false) })
  .passthrough();

export const enabledSchema = z.object({ enabled: z.boolean() }).passthrough();
export const keepSchema = z.object({ keepFromAgents: z.boolean() }).passthrough().nullable();
export const pingTextSchema = z.object({ text: z.string(), hasTurn: z.boolean().catch(false) }).passthrough().nullable();
