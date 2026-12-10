// Ownership: the block at the top of the board when the task waits on the owner — a title and one sentence, one capsule,
// two text buttons. Nothing turns red. Announced as an alert once, when it appears. Where nobody holds the next step (nobody, blocked,
// an agent's own turns spent, three refusals) the capsule is Hand to… and Continue is the text button; a checkpoint's is Continue.
import { TASK_COPY } from "@parley/core";
import type { TaskPageData } from "../../data/tasks/types";
import { HandToMenu } from "./HandToMenu";
import { HAND_FIRST_REASONS, pauseReason } from "./taskBoard";
import type { useTaskActions } from "./useTaskActions";

type Acts = ReturnType<typeof useTaskActions>;

export function PausedBlock({ data, acts }: { data: TaskPageData; acts: Acts }) {
  const { task } = data;
  if (task.status !== "waiting_owner") return null;
  const spent = task.waitReason === "budget_turns" || task.waitReason === "budget_writes";
  const handFirst = task.waitReason !== null && HAND_FIRST_REASONS.has(task.waitReason);
  const reason = pauseReason(data.log);
  const kind = task.waitReason === "budget_writes" ? "writes" : "turns";
  const members = task.members.map((m) => m.participant);
  return (
    <section className="task-paused" role="alert" data-testid="task-paused">
      <h3 className="t-title task-paused-title">{task.waitTitle ?? TASK_COPY.card.nobody}</h3>
      {reason ? <p className="task-paused-sentence">{reason}</p> : null}
      <div className="task-paused-acts">
        {spent ? (
          <>
            <button type="button" className="btn-primary" disabled={acts.busy} onClick={() => void acts.giveMore(kind)}>
              {kind === "writes" ? "Give 6 more" : TASK_COPY.actions.giveMore}
            </button>
            <button type="button" className="link-btn" disabled={acts.busy} onClick={() => void acts.wrapUp()}>
              {TASK_COPY.actions.wrapUp}
            </button>
          </>
        ) : handFirst ? (
          <>
            <HandToMenu variant="primary" members={members} info={data.memberInfo} disabled={acts.busy} onPick={(p) => void acts.handTo(p)} />
            <button type="button" className="link-btn" disabled={acts.busy} onClick={() => void acts.continueTask()}>
              {TASK_COPY.actions.continue}
            </button>
          </>
        ) : (
          <button type="button" className="btn-primary" disabled={acts.busy} onClick={() => void acts.continueTask()}>
            {TASK_COPY.actions.continue}
          </button>
        )}
        <button type="button" className="link-btn" onClick={acts.stop}>
          {TASK_COPY.actions.stop}
        </button>
      </div>
    </section>
  );
}
