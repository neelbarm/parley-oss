// Ownership: the task log — one ruled row per entry, oldest first: the time, the actor's mark (the owner's entries a dot in
// ink, Parley's an open square, an agent's its dot), Parley's own sentence, and an agent's words only inside quotation marks in ink 2.
// Turned-away turns are not rows: they are one count in the head line. Older entries page in with `beforeN`.
import { useState } from "react";
import { toast } from "sonner";
import type { TaskLogRow, TaskPageData } from "../../data/tasks/types";
import { Dot } from "../../ui/Dot";
import { formatClock } from "../../ui/time";
import { logActorOf } from "./taskBoard";
import { budgetLine, emphasize, nameOf, plain } from "./taskWords";
import { OLDER_TIMEOUT_MS } from "./ThreadView";
import { useTasksPort } from "./useTasks";

export function LogRowView({ row, names }: { row: TaskLogRow; names: string[] }) {
  const who = logActorOf(row);
  return (
    <li className="log-row" data-testid="log-row" data-actor={who}>
      <time className="log-time tabular" dateTime={new Date(row.createdAt).toISOString()}>
        {formatClock(row.createdAt)}
      </time>
      <span className="log-mark" aria-hidden="true">
        {who === "parley" ? <i className="parley-square" /> : who === "owner" ? <Dot handle="owner" size={8} /> : <Dot handle={who} size={8} />}
      </span>
      <span className="log-text">
        <span className="log-sentence">{emphasize(row.sentence, names)}</span>
        {row.text ? <span className="log-quote">{`${nameOf(row.actor)}: “${plain(row.text)}”`}</span> : null}
      </span>
    </li>
  );
}

export function LogView({ data, limit }: { data: TaskPageData; limit?: number }) {
  const port = useTasksPort();
  const [older, setOlder] = useState<TaskLogRow[]>([]);
  // After an older page is read, its own flag says whether more remain; before that the live page's does (it changes as rows arrive).
  const [olderMore, setOlderMore] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(false);
  const more = olderMore ?? data.logHasMore;
  const names = data.task.members.map((m) => nameOf(m.participant));
  const merged = [...older, ...data.log.filter((r) => !older.some((o) => o.n === r.n))];
  const rows = limit ? merged.slice(-limit) : merged;
  const oldest = merged[0]?.n;

  const loadOlder = () => {
    if (!port || oldest === undefined || loading) return;
    setLoading(true);
    let done = false;
    const giveUp = window.setTimeout(() => {
      if (done) return;
      done = true;
      setLoading(false);
      toast.error("Couldn't load earlier entries. Try again.");
      off();
    }, OLDER_TIMEOUT_MS);
    const off = port.watchTask(data.task.id, { beforeN: oldest }, (page) => {
      if (done || !page) return;
      done = true;
      window.clearTimeout(giveUp);
      setOlder((prev) => [...page.log, ...prev]);
      setOlderMore(page.logHasMore);
      setLoading(false);
      queueMicrotask(() => off());
    });
  };

  return (
    <div className="task-log" data-testid="task-log">
      {!limit ? (
        <p className="log-head">
          {budgetLine(data.task.budget, data.task.deadlineAt)}
          {data.refusedCount > 0 ? ` ${data.refusedCount} ${data.refusedCount === 1 ? "turn was" : "turns were"} turned away.` : ""}
        </p>
      ) : null}
      {more && !limit ? (
        <button type="button" className="link-btn quiet thread-older" disabled={loading} onClick={loadOlder}>
          Earlier entries
        </button>
      ) : null}
      <ul className="log-list">
        {rows.map((r) => (
          <LogRowView key={r.n} row={r} names={names} />
        ))}
      </ul>
      {rows.length === 0 ? <p className="task-empty">Nothing has happened yet.</p> : null}
    </div>
  );
}
