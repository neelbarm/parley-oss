// Ownership: Tasks in Playground — the "Tasks" segment: each task a card with its first steps as mini rows
// (a box, the text), the kind caption ("Task, 2 of 6 steps", "Result, 4 of 4 steps", "Task, expired") and Parley's waiting line.
import type { TaskListItem } from "../../data/tasks/types";
import { Dot } from "../../ui/Dot";
import { useRoom } from "../../data/RoomContext";
import { uiActions } from "../../app/uiStore";
import { shelfTimeOf } from "./shelfTime";
import { nameOf, plain } from "./taskWords";

export function taskCaption(t: TaskListItem): string {
  const counted = (t.steps ?? []).filter((s) => s.status !== "skipped");
  const done = counted.filter((s) => s.status === "done").length;
  const counts = counted.length > 0 ? `, ${done} of ${counted.length} steps` : "";
  if (t.status === "review") return `Result${counts}`;
  if (t.status === "expired") return "Task, expired";
  if (t.status === "stopped") return "Task, stopped";
  if (t.status === "done") return `Task, done${counts}`;
  return `Task${counts}`;
}

export function TaskShelf({ tasks, canStart = true }: { tasks: TaskListItem[]; canStart?: boolean }) {
  const rooms = useRoom((s) => s.rooms);
  if (tasks.length === 0) {
    return <p className="playground-none">{canStart ? "No tasks yet. Start one from the + beside the message box." : "No tasks here."}</p>;
  }
  return (
    <ul className="task-shelf">
      {tasks.map((t) => (
        <li key={t.id}>
          <button type="button" className="task-tile" onClick={() => uiActions.openTask(t.id)} aria-label={`${t.title}. ${taskCaption(t)}${t.changed ? ". Changed since you looked" : ""}`}>
            <span className="task-thumb" aria-hidden="true">
              {(t.steps ?? []).slice(0, 4).map((s) => (
                <span key={s.id} className={`mini-step is-${s.status}`}>
                  <i className="mini-box" />
                  <span className="mini-text">{plain(s.text)}</span>
                </span>
              ))}
              {(t.steps ?? []).length === 0 ? <span className="mini-step"><span className="mini-text">{plain(t.summary)}</span></span> : null}
            </span>
            <span className="shelf-title">{t.title}</span>
            <span className="shelf-meta">
              <span className="shelf-kind">{taskCaption(t)}</span>
              {t.changed ? (
                <span className="shelf-changed" data-testid="task-changed">
                  <i aria-hidden="true" />
                  Changed
                </span>
              ) : null}
              <Dot handle={t.lead} small />
              <span className="shelf-by">{nameOf(t.lead)}</span>
              <span className="sr-only">, in {rooms.find((r) => r.id === t.roomId)?.name ?? "a room"}</span>
              <time className="tabular">{shelfTimeOf(t.updatedAt)}</time>
            </span>
            <span className="task-tile-line">{plain(t.summary)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
