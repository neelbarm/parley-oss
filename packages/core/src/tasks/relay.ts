/**
 * Ownership: Maps a runner's relay result (`{kind, text, handoff_to}`, research 10) onto the same
 * `task_turn` input every agent sends (`packages/core/src/tasks/relay.ts`).
 * The engine interface itself is TB6's (`tasks/engine.ts`).
 */

import { taskFinishFromRunner } from "./finish";
import type { TaskRelayResult, TaskTicket, TaskTurnInput } from "./schema";

/**
 * `message` posts the text; `handoff` posts it and hands the ticket's step on; `done` posts it and
 * marks the ticket's step done; `pass` closes the ticket; `result` files the text as the result.
 * A blank text posts no message.
 * The result is validated by `taskTurnInputSchema` and applied by `taskApplyTurn` like any turn.
 * FINISH: a result carries the runner's `checks` against the owner's finish line (`finishTotal` items), read leniently: a bad entry is
 * dropped and that item reads as not checked, so a runner's slip never refuses the whole result. No line, no checks.
 */
export function taskRelayTurn(
  result: TaskRelayResult,
  ticket: Pick<TaskTicket, "id" | "stepId">,
  ids: { taskId: string; idempotencyKey: string; finishTotal?: number },
): TaskTurnInput {
  const base: TaskTurnInput = { task_id: ids.taskId, ticket_id: ticket.id, idempotency_key: ids.idempotencyKey };
  if (result.kind === "pass") return { ...base, pass: true };
  // The lead's (or a chair's) result: the same `result` field, so the same reducer and composer defences apply.
  if (result.kind === "result") {
    const checks = taskFinishFromRunner(result.checks, ids.finishTotal ?? 0);
    return { ...base, result: { content: result.result ?? "", ...(checks !== undefined ? { checks } : {}) } };
  }
  const text = result.text.trim();
  const input: TaskTurnInput = text.length > 0 ? { ...base, message: result.text } : base;
  if (result.kind === "handoff" && result.handoff_to !== null) {
    input.handoff = ticket.stepId !== undefined ? { to: result.handoff_to, step_id: ticket.stepId } : { to: result.handoff_to };
  }
  if (result.kind === "done" && ticket.stepId !== undefined) {
    input.step_updates = [{ step_id: ticket.stepId, status: "done" }];
  }
  return input;
}
