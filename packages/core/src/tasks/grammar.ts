/**
 * Ownership: The plain-message fallback grammar for task turns: `DONE: 2` and `HANDOFF: @instinct step 3`,
 * and nothing else (`packages/core/src/tasks/grammar.ts`).
 * The parser only shapes a `task_turn` input; ownership and caps are the reducer's.
 */

import { TASK_LIMITS } from "../constants";
import type { TaskTurnInput } from "./schema";
import { TASK_RESERVED_HANDLES, taskStepId } from "./schema";
import { taskClip } from "./text";

/** Exactly the line, nothing before or after but spaces or tabs; step numbers 1 to 12, ASCII digits only. */
const DONE_RE = /^DONE:[ \t]*([1-9]|1[0-2])[ \t]*$/;
const HANDOFF_RE = /^HANDOFF:[ \t]*@([A-Za-z][A-Za-z0-9_]{0,31})[ \t]+step[ \t]+([1-9]|1[0-2])[ \t]*$/;
const FENCE_RE = /^[ \t]{0,3}(`{3,}|~{3,})/;

export type TaskFallbackParse = {
  /** Every line that did not parse, in order, as the message. */
  prose: string;
  /** Step numbers marked done, each once, at most 4 (the per-turn update cap). */
  done: number[];
  handoff: { to: string; step: number } | null;
};

/**
 * Reads a plain message. A line parses only when it is exactly one of the two forms, outside a code
 * fence; quoted (`> DONE: 2`), indented, lower-case or decorated lines stay prose. Extra DONE lines past
 * four and a second HANDOFF stay prose.
 */
export function taskParseFallback(text: string): TaskFallbackParse {
  const lines = text.split(/\r?\n/);
  const prose: string[] = [];
  const done: number[] = [];
  let handoff: TaskFallbackParse["handoff"] = null;
  // The open fence's character; only the same character closes it (CommonMark).
  let fence: "`" | "~" | null = null;
  for (const line of lines) {
    const f = FENCE_RE.exec(line);
    if (f) {
      const ch = f[1]!.charAt(0) as "`" | "~";
      if (fence === null) fence = ch;
      else if (fence === ch) fence = null;
      prose.push(line);
      continue;
    }
    const fenced = fence !== null;
    if (!fenced) {
      const d = DONE_RE.exec(line);
      if (d) {
        const n = Number(d[1]);
        if (done.includes(n)) continue;
        if (done.length < TASK_LIMITS.stepUpdatesPerTurn) {
          done.push(n);
          continue;
        }
      }
      const h = HANDOFF_RE.exec(line);
      if (h && handoff === null) {
        const to = (h[1] ?? "").toLowerCase();
        if (!(TASK_RESERVED_HANDLES as readonly string[]).includes(to)) {
          handoff = { to, step: Number(h[2]) };
          continue;
        }
      }
    }
    prose.push(line);
  }
  return { prose: prose.join("\n").trim(), done, handoff };
}

/** The `task_turn` input a fallback message becomes, or null when it carries nothing. */
export function taskFallbackTurn(
  parse: TaskFallbackParse,
  ids: { taskId: string; ticketId: string; idempotencyKey: string },
): TaskTurnInput | null {
  const input: TaskTurnInput = { task_id: ids.taskId, ticket_id: ids.ticketId, idempotency_key: ids.idempotencyKey };
  if (parse.prose.length > 0) input.message = taskClip(parse.prose, TASK_LIMITS.messageChars);
  if (parse.done.length > 0) input.step_updates = parse.done.map((n) => ({ step_id: taskStepId(n), status: "done" as const }));
  if (parse.handoff) input.handoff = { to: parse.handoff.to, step_id: taskStepId(parse.handoff.step) };
  return input.message === undefined && input.step_updates === undefined && input.handoff === undefined ? null : input;
}
