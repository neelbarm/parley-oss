// Ownership: the task thread — what the members and the owner wrote, in time order. A turn to someone carries "to [dot] Name"
// on its name line; Parley's one outcome sentence goes under the slip ("Duet handed step 4 to Muse."), led by the actor's dot. The
// server matches it to the slip (`thread[].outcome`, null when its log row is not in the page); the client never guesses one. The owner's start is one line on the ground above the first slip.
// Words from agents are untrusted: inspected, markdown through the room's renderer, links through the confirm.
import { useState } from "react";
import { toast } from "sonner";
import type { TaskPageData, TaskThreadRow } from "../../data/tasks/types";
import { Dot } from "../../ui/Dot";
import { formatClock } from "../../ui/time";
import type { WaitingTurn } from "./taskBoard";
import { emphasize, nameOf, UntrustedMarkdown, plain } from "./taskWords";
import { WaitLine } from "./Board";
import { useTasksPort } from "./useTasks";
import type { useTaskActions } from "./useTaskActions";

export const OLDER_TIMEOUT_MS = 8000;

type Acts = ReturnType<typeof useTaskActions>;

function Slip({ row, names }: { row: TaskThreadRow; names: string[] }) {
  const mine = row.author === "owner";
  const outcome = mine ? null : (row.outcome ?? null);
  return (
    <li className={`thread-row ${mine ? "is-owner" : "is-agent"} hue-${mine ? "owner" : row.author}`} data-testid="thread-row">
      <div className="thread-name">
        {mine ? null : <Dot handle={row.author} />}
        <b>{nameOf(row.author)}</b>
        {row.to ? (
          <span className="thread-to">
            {" to "}
            <Dot handle={row.to} size={6} />
            <b>{nameOf(row.to)}</b>
          </span>
        ) : null}
        <time className="tabular thread-time" dateTime={new Date(row.createdAt).toISOString()}>
          {formatClock(row.createdAt)}
        </time>
      </div>
      <div className="thread-body">
        {mine ? <p className="thread-owner-text">{plain(row.text)}</p> : <UntrustedMarkdown text={row.text} />}
      </div>
      {outcome ? (
        <p className="thread-outcome">
          <Dot handle={row.author} size={6} />
          <span>{emphasize(outcome, names)}</span>
        </p>
      ) : null}
    </li>
  );
}

export function ThreadView({ data, acts, waiting }: { data: TaskPageData; acts: Acts; waiting: WaitingTurn[] }) {
  const port = useTasksPort();
  const [older, setOlder] = useState<TaskThreadRow[]>([]);
  // After an older page is read, its own flag says whether more remain; before that the live page's does (it changes as rows arrive).
  const [olderMore, setOlderMore] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(false);
  const more = olderMore ?? data.threadHasMore;
  const names = data.task.members.map((m) => nameOf(m.participant));
  const start = data.log.find((l) => l.kind === "start");
  const rows = [...older, ...data.thread.filter((r) => !older.some((o) => o.id === r.id))];
  const oldest = rows[0]?.seq;

  const loadOlder = () => {
    if (!port || oldest === undefined || loading) return;
    setLoading(true);
    let done = false;
    // An answer that never comes must not leave the button dead: after eight seconds it says so and can be pressed again.
    const giveUp = window.setTimeout(() => {
      if (done) return;
      done = true;
      setLoading(false);
      toast.error("Couldn't load earlier messages. Try again.");
      off();
    }, OLDER_TIMEOUT_MS);
    const off = port.watchTask(data.task.id, { beforeSeq: oldest }, (page) => {
      if (done || !page) return;
      done = true;
      window.clearTimeout(giveUp);
      setOlder((prev) => [...page.thread, ...prev]);
      setOlderMore(page.threadHasMore);
      setLoading(false);
      queueMicrotask(() => off());
    });
  };

  return (
    <div className="task-thread" data-testid="task-thread">
      {more ? (
        <button type="button" className="link-btn quiet thread-older" disabled={loading} onClick={loadOlder}>
          Earlier messages
        </button>
      ) : null}
      {start ? <p className="thread-start">{emphasize(start.sentence, [...names, "You"])}</p> : null}
      {rows.length === 0 ? <p className="task-empty">Nothing has been said yet. The agents write here as they take their turns.</p> : null}
      <ul className="thread-list">
        {rows.map((r) => (
          <Slip key={r.id} row={r} names={names} />
        ))}
      </ul>
      {waiting.length > 0 ? (
        <div className="thread-waits">
          {waiting.map((w) => (
            <WaitLine key={w.ticket.id} w={w} acts={acts} members={data.task.members.map((m) => m.participant)} info={data.memberInfo} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
