// Ownership: FINISH in the reader — the owner's finish line ("Done when") above Accept and Send it back. Each line is the owner's words with Parley's
// word for its state: Met, Not met or Not checked, an icon and a word (never a colour alone). The filer's note is its own words: plain
// text, one or two lines, after a label naming it, never in a filled card or a Parley-styled head. Parley's closing line says whose
// checks these are, and that the owner should still read the result.
import { TASK_COPY, inspectUntrustedText, taskFill, taskFinishRows, taskOneLine, type TaskFinishCheck, type TaskFinishState } from "@parley/core";
import { useId } from "react";
import { Icon, type IconName } from "../../ui/icons";

const ICON: Record<TaskFinishState, IconName> = { met: "circle-check", unmet: "circle-x", unchecked: "circle-dashed" };
const WORD: Record<TaskFinishState, string> = { met: TASK_COPY.finish.met, unmet: TASK_COPY.finish.unmet, unchecked: TASK_COPY.finish.unchecked };
const plain = (t: string) => taskOneLine(inspectUntrustedText(t).displayPlainText, 200);

export function FinishLine({ doneWhen, checks, byName }: { doneWhen: readonly string[]; checks: readonly TaskFinishCheck[] | undefined; byName: string }) {
  const headId = useId();
  if (doneWhen.length === 0) return null;
  const rows = taskFinishRows(doneWhen, checks);
  const any = (checks ?? []).length > 0;
  return (
    <section className="finish" aria-labelledby={headId} data-testid="finish-line">
      <h3 id={headId} className="finish-head">
        {TASK_COPY.finish.heading}
      </h3>
      <ol className="finish-rows">
        {rows.map((r) => (
          <li key={r.n} className="finish-row" data-state={r.state}>
            <span className="finish-state">
              <Icon name={ICON[r.state]} size={14} />
              <span className="finish-word" data-testid="finish-word">
                {WORD[r.state]}
              </span>
            </span>
            <span className="finish-body">
              <span className="finish-text">{plain(r.text)}</span>
              {r.note ? (
                <span className="finish-note" data-testid="finish-note">
                  <span className="finish-note-by">{taskFill(TASK_COPY.finish.noteBy, { name: byName })}</span> {plain(r.note)}
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
      <p className="finish-fine">{taskFill(any ? TASK_COPY.finish.checkedBy : TASK_COPY.finish.notChecked, { name: byName })}</p>
    </section>
  );
}
