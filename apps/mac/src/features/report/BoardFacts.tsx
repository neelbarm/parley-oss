// Ownership: "From the board": Parley's own card under the end rule — surface 1, elevation, the Parley square, a
// 36 px header "From the board / Written by Parley", the step rows, the budget footer. Inter only. This is the one card on the reader:
// the lead's tiles are outlines, this is filled, so agent text can never pass for Parley's.
import { TASK_COPY } from "@parley/core";
import { Dot } from "../../ui/Dot";
import { nameOf } from "../tasks/taskWords";

export type BoardRow = { n: number; owner: string | null; text: string; note?: string | null };

/**
 * `steps: false` for a council (it has no board: TB5 writes no "What was done" or "Left open" for it); `facts` are more of Parley's own
 * lines from server state (a council's "Who was absent").
 */
export function BoardFacts({
  done,
  open,
  budget,
  steps = true,
  facts = [],
}: {
  done: readonly BoardRow[];
  open: readonly BoardRow[];
  budget: string;
  steps?: boolean;
  facts?: readonly { caption: string; text: string }[];
}) {
  const row = (r: BoardRow, muted?: boolean) => (
    <div key={`${muted ? "o" : "d"}${r.n}`} className={`rd-brow ${muted ? "is-open" : ""}`}>
      <span className="rd-brow-n tabular">{r.n}</span>
      <span className="rd-brow-t">
        {r.text}
        {r.note ? <span className="rd-brow-note">{r.note}</span> : null}
      </span>
      {r.owner && r.owner !== "owner" ? (
        <span className="rd-brow-w">
          <Dot handle={r.owner} small />
          {nameOf(r.owner)}
        </span>
      ) : null}
    </div>
  );
  return (
    <section className="c-card rd-facts" aria-label={TASK_COPY.present.fromBoard} data-testid="board-facts">
      <div className="rd-fhead">
        <i className="rd-sq" aria-hidden="true" />
        <b>{TASK_COPY.present.fromBoard}</b>
        <span className="rd-fhead-end">{TASK_COPY.present.writtenByParley}</span>
      </div>
      {steps ? (
        <>
          <p className="rd-fcap">What was done</p>
          {done.length === 0 ? <p className="rd-fnone">{TASK_COPY.result.noneDone}</p> : done.map((r) => row(r))}
          <p className="rd-fcap">Left open</p>
          {open.length === 0 ? <p className="rd-fnone">{TASK_COPY.result.nothingOpen}</p> : open.map((r) => row(r, true))}
        </>
      ) : null}
      {facts.map((f) => (
        <div key={f.caption}>
          <p className="rd-fcap">{f.caption}</p>
          <p className="rd-fnone">{f.text}</p>
        </div>
      ))}
      <p className="rd-ffoot tabular">{budget}</p>
    </section>
  );
}
