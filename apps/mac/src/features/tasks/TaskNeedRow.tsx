// Ownership: a task's row in Today's Needs you, at most one per task: a result to read, a turn that
// waits too long (Ping, Hand to…), a pause (Continue, or Give 12 more and Wrap up). The sentence is Parley's, written by the server;
// a row with no single agent is led by the task icon in ink 2.
import { TASK_COPY, taskFill } from "@parley/core";
import type { TaskNeedingRow } from "../../data/tasks/types";
import { uiActions } from "../../app/uiStore";
import { useRoom } from "../../data/RoomContext";
import { Dot } from "../../ui/Dot";
import { Icon } from "../../ui/icons";
import { formatClock } from "../../ui/time";
import { HandToMenu } from "./HandToMenu";
import { HAND_FIRST_REASONS } from "./taskBoard";
import { emphasize, nameOf } from "./taskWords";
import { useTaskActions } from "./useTaskActions";
import { useTaskList } from "./useTasks";

export function TaskNeedRow({ row }: { row: TaskNeedingRow }) {
  const acts = useTaskActions(row.taskId);
  const rooms = useRoom((s) => s.rooms);
  const list = useTaskList(true);
  const members = list?.find((t) => t.id === row.taskId)?.members.map((m) => m.participant) ?? [];
  const room = rooms.find((r) => r.id === row.roomId)?.name ?? "a room";
  const names = [...members.map(nameOf), ...(row.participant ? [nameOf(row.participant)] : [])];
  const spent = row.waitReason === "budget_turns" || row.waitReason === "budget_writes";
  return (
    <div className="need" data-testid="task-need" data-kind={row.kind}>
      <span className="need-lead">{row.participant ? <Dot handle={row.participant} /> : <Icon name="list-checks" size={16} className="need-task-icon" />}</span>
      <div className="need-tx">
        <p className="need-sentence">{emphasize(row.sentence, names)}</p>
        <p className="need-meta">
          in {room}, {formatClock(row.at)}
        </p>
        <div className="need-do is-text">
          {row.kind === "result" ? (
            <button type="button" className="btn-well btn-compact" onClick={() => uiActions.openTask(row.taskId)}>
              Read it
            </button>
          ) : null}
          {row.kind === "stalled" && row.participant ? (
            <>
              <button type="button" className="btn-well btn-compact" onClick={() => acts.pingOrNudge(row.participant!)}>
                {taskFill(TASK_COPY.actions.pingName, { name: nameOf(row.participant) })}
              </button>
              <HandToMenu members={members} stepId={row.stepId} exclude={row.participant} disabled={acts.busy} onPick={(p) => void acts.handTo(p, row.stepId ?? undefined)} />
            </>
          ) : null}
          {row.kind === "waiting" && spent ? (
            <>
              <button type="button" className="btn-well btn-compact" disabled={acts.busy} onClick={() => void acts.giveMore(row.waitReason === "budget_writes" ? "writes" : "turns")}>
                {row.waitReason === "budget_writes" ? "Give 6 more" : TASK_COPY.actions.giveMore}
              </button>
              <button type="button" className="link-btn" disabled={acts.busy} onClick={() => void acts.wrapUp()}>
                {TASK_COPY.actions.wrapUp}
              </button>
            </>
          ) : null}
          {row.kind === "waiting" && !spent && row.waitReason && HAND_FIRST_REASONS.has(row.waitReason) ? (
            <>
              <HandToMenu variant="well" members={members} disabled={acts.busy} onPick={(p) => void acts.handTo(p)} />
              <button type="button" className="link-btn" disabled={acts.busy} onClick={() => void acts.continueTask()}>
                {TASK_COPY.actions.continue}
              </button>
            </>
          ) : null}
          {row.kind === "waiting" && !spent && !(row.waitReason && HAND_FIRST_REASONS.has(row.waitReason)) ? (
            <button type="button" className="btn-well btn-compact" disabled={acts.busy} onClick={() => void acts.continueTask()}>
              {TASK_COPY.actions.continue}
            </button>
          ) : null}
          {row.kind !== "result" ? (
            <button type="button" className="link-btn quiet" onClick={() => uiActions.openTask(row.taskId)}>
              Open the task
            </button>
          ) : null}
        </div>
      </div>
      {acts.confirmNode}
    </div>
  );
}
