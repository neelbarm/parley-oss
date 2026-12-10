/**
 * Ownership: the shared sealed-read gate (`convex/sealed.ts`). TB5 owns
 * it, for task thread rows. B12's blind asks seal room rows instead, and those go through
 * `room.agentMayReadMessage` / `room.agentVisibleMessages` (a room row is never a task row).
 *
 * The decision itself lives in core (`taskSealedReadable`): a sealed row is readable by its author,
 * and by everyone once round three opens or the task has ended. This file is where Convex asks it.
 * Every agent-facing read of a turn's words goes through one of these three functions before any
 * text is loaded:
 *
 *  - `taskRowVisibleTo`  a single row (`get_task` with `turn: n`);
 *  - `visibleTaskRows`   a list of rows;
 *  - `councilBriefRows`  the rows a brief may be built from. This is the one place a reader is
 *    handed words it may not read as a row: in round two the other members' round-one answers,
 *    which core's brief builder prints only under that reader's own letters (A, B, C), never with
 *    a name, a turn number or a landing order. They are not served as turns anywhere else.
 *
 * No other path returns a turn's text. `check_in`, the room card and its live line, `resultPreview`,
 * `read_messages`, `list_mentions` and quote insets carry none by construction (a task thread row
 * has `taskId` set, so no room range holds it), and `convex/tb5.test.ts` proves each by path.
 */
import { taskSealedReadable, type TaskCouncilText } from "@parley/core";
import type { Doc } from "./_generated/dataModel";
import { taskStateOf } from "./taskTurns";

export function taskRowVisibleTo(task: Doc<"tasks">, reader: string, row: Pick<Doc<"taskTurns">, "actor" | "sealed">): boolean {
  return taskSealedReadable(taskStateOf(task), reader, row);
}

export function visibleTaskRows<T extends Pick<Doc<"taskTurns">, "actor" | "sealed">>(
  task: Doc<"tasks">,
  reader: string,
  rows: readonly T[],
): T[] {
  return rows.filter((row) => taskRowVisibleTo(task, reader, row));
}

/** A council answer or critique row: sealed, written by a member, in round one or two. */
function councilRound(row: Pick<Doc<"taskTurns">, "actor" | "sealed" | "detail">): 1 | 2 | null {
  const phase = row.detail?.phase;
  if (row.sealed !== true || (phase !== 1 && phase !== 2) || row.actor === "parley" || row.actor === "owner") return null;
  return phase;
}

/**
 * The sealed answers a brief for `reader` may be built from, as `{actor, round, row}`. The reader's
 * own rows and, once round three opens or the task has ended, every row; in round two also the
 * others' round-one answers, for the anonymised critique list only (see above).
 */
export function councilBriefRows<T extends Pick<Doc<"taskTurns">, "actor" | "sealed" | "detail">>(
  task: Doc<"tasks">,
  reader: string,
  rows: readonly T[],
): { actor: string; round: 1 | 2; row: T }[] {
  if (task.type !== "council") return [];
  const out: { actor: string; round: 1 | 2; row: T }[] = [];
  for (const row of rows) {
    const round = councilRound(row);
    if (round === null) continue;
    const anonymisedForCritique = task.council?.phase === 2 && round === 1;
    if (taskRowVisibleTo(task, reader, row) || anonymisedForCritique) out.push({ actor: row.actor, round, row });
  }
  return out;
}

export type { TaskCouncilText };
