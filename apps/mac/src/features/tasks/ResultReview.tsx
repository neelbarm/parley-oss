// Ownership: the result in review — the reader. The lead's text is the arranged page (hero, section
// chips, tiles, ledger) or "As written"; under the end rule Parley's own card "From the board", never editable; then the fine line.
// A 52 px footer is always on screen: "Not yet accepted…" at the left, Send it back and Accept the result at the right. Accept sends the
// hash of the very text on screen and is off while that text is not on screen. "Take it from here" (`tasks.takeOver`) ends the task
// with the board as it stands, after a confirm. Send it back opens one line of the owner's above the footer buttons.
// FINISH: the owner's finish line sits in the footer above the buttons, so it is on screen when the owner decides; Send it back starts with the lines
// not met and not checked (core's `taskSendBackPrefill`, the owner's words only), which the owner can change.
import { TASK_COPY, TASK_LIMITS, inspectUntrustedText, taskOneLine, taskSendBackPrefill } from "@parley/core";
import { useEffect, useMemo, useState } from "react";
import type { TaskPageData } from "../../data/tasks/types";
import { useRoom } from "../../data/RoomContext";
import { Dot } from "../../ui/Dot";
import { BoardFacts } from "../report/BoardFacts";
import { ReportView, type ReportLayout } from "../report/ReportView";
import { kindLabel } from "../artifacts/kinds";
import { formatClock } from "../../ui/time";
import { basisOpen, isCouncilAnswer, nameList } from "./councilModel";
import { FinishLine } from "./FinishLine";
import { resultSections } from "./taskBoard";
import { nameOf } from "./taskWords";
import type { useTaskActions } from "./useTaskActions";

type Acts = ReturnType<typeof useTaskActions>;
const plain = (t: string) => inspectUntrustedText(t).displayPlainText;

/** The log kinds of a landed agent turn (core's `turnKind`). A pass, a refusal, a ping or a nudge is not a turn taken. */
const TURN_KINDS: ReadonlySet<string> = new Set(["claim", "update", "handoff", "mention", "message", "artifact", "result"]);

/**
 * Who took a turn: `result.credited` from `tasks.get` (the row's `agentTurns`, no extra read). From an older
 * server without it: the lead and every member of this task with a landed turn in the log page (at most 60 rows, so an early member
 * can be missing and gets no dot; the heading keeps their words). A missing dot is allowed; a false one is not.
 */
export function creditedOf(data: TaskPageData): { handle: string; name: string }[] {
  // The server's own list (`agentTurns` on the task row) when it sends one; the log page only for an older server.
  const served = data.task.result?.credited;
  if (served) return served.filter((c) => c.handle !== "owner" && c.handle !== "parley").map((c) => ({ handle: c.handle, name: nameOf(c.handle) }));
  const members = new Set(data.task.members.map((m) => m.participant));
  const handles = new Set<string>();
  if (data.task.result) handles.add(data.task.result.by);
  for (const row of data.log) if (TURN_KINDS.has(row.kind)) handles.add(row.actor);
  return [...handles].filter((h) => h !== "owner" && h !== "parley" && members.has(h)).map((handle) => ({ handle, name: nameOf(handle) }));
}

/** Parley's "Who was absent" line for a council, from `task.council.rounds` (server state): "Duet, in round 1." or "Nobody." */
export function absentWords(data: TaskPageData): string {
  const c = data.task.council;
  if (!c) return "";
  const nameFor = (h: string) => (data.memberInfo ?? []).find((m) => m.participant === h)?.displayName || nameOf(h);
  const parts = c.rounds.filter((r) => r.absent.length > 0).map((r) => `${nameList(r.absent.map(nameFor))}, in round ${r.phase}`);
  return parts.length > 0 ? `${parts.join("; ")}.` : "Nobody.";
}

export function ResultReview({
  data,
  acts,
  sendBackOpen,
  onSendBackOpen,
  layout = "panel",
}: {
  data: TaskPageData;
  acts: Acts;
  sendBackOpen: boolean;
  onSendBackOpen: (open: boolean) => void;
  layout?: ReportLayout;
}) {
  const { task } = data;
  const result = task.result;
  const [note, setNote] = useState("");
  const roomName = useRoom((s) => s.rooms.find((r) => r.id === task.roomId)?.name ?? s.roomName);
  // Keyed by who is credited, not by the log array (a new array on every update), so the page is not re-arranged for nothing.
  const creditKey = creditedOf(data)
    .map((c) => c.handle)
    .join(",");
  const credited = useMemo(() => creditKey.split(",").filter(Boolean).map((handle) => ({ handle, name: nameOf(handle) })), [creditKey]);
  const doneWhen = task.doneWhen ?? [];
  const prefill = taskSendBackPrefill(doneWhen, result?.checks);
  // Opening Send it back with an empty box starts it with what is not met and not checked; the owner's own words are never replaced.
  useEffect(() => {
    if (sendBackOpen && prefill) setNote((n) => (n.trim() ? n : prefill));
  }, [sendBackOpen, prefill]);
  if (!result) return null;
  const sections = resultSections(task.steps, task.budget);
  const readable = result.content !== null;
  const by = { handle: result.by, name: nameOf(result.by) };

  const board = task.council ? (
    <BoardFacts done={[]} open={[]} budget={sections.budget} steps={false} facts={[{ caption: TASK_COPY.result.absentHeading, text: absentWords(data) }]} />
  ) : (
    <BoardFacts done={sections.done} open={sections.open} budget={sections.budget} />
  );

  return (
    <section className="rd-reader" data-testid="task-result" aria-label="Result">
      <div className="rd-scroll">
        {readable ? (
          <ReportView
            text={result.content ?? ""}
            credited={credited}
            by={by}
            status={`Result, in ${roomName} · Not yet accepted`}
            layout={layout}
            fallbackTitle={plain(task.title)}
            board={board}
          />
        ) : (
          <div className="rd-opening">
            <p className="task-empty">Opening the result…</p>
          </div>
        )}

        <div className="rd-after">
          {task.type === "council" ? <HowTheyGotHere data={data} acts={acts} /> : null}
          {data.releaseOnAccept && data.releaseOnAccept.length > 0 ? (
            <div className="task-release" data-testid="task-release">
              <p className="task-release-head">Accepting also shares these with the room:</p>
              <ul className="task-release-list">
                {data.releaseOnAccept.map((r) => (
                  <li key={r.artifactId}>
                    <Dot handle={r.author} small />
                    <span className="task-release-title">{plain(r.title)}</span>
                    <span className="task-release-kind">{kindLabel(r.kind)}, by {nameOf(r.author)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <p className="fine">
            Accepting ends the task. Nothing is sent anywhere; the agents keep what is on the board.{" "}
            <button type="button" className="link-btn quiet task-takeover" disabled={acts.busy} onClick={acts.takeOver}>
              {TASK_COPY.actions.takeOver}
            </button>
          </p>
          <p className="rd-at tabular">Filed by {by.name} at {formatClock(result.at)}.</p>
        </div>
      </div>

      <footer className="rd-foot">
        <FinishLine doneWhen={doneWhen} checks={result.checks} byName={by.name} />
        {sendBackOpen ? (
          <form
            className="rd-sendback"
            onSubmit={(e) => {
              e.preventDefault();
              void acts.run({ op: "sendBack", ...(note.trim() ? { note: note.trim() } : {}) }, `Sent back to ${nameOf(task.lead)}`).then((ok) => ok && (setNote(""), onSendBackOpen(false)));
            }}
          >
            <input className="text-field" autoFocus value={note} maxLength={TASK_LIMITS.noteChars} onChange={(e) => setNote(e.target.value)} placeholder="What should change? (optional)" aria-label="What should change" />
            <button type="submit" className="btn-well" disabled={acts.busy}>
              Send
            </button>
          </form>
        ) : null}
        <div className="rd-foot-row">
          <small>Not yet accepted. Accepting puts this page in {roomName} and the Playground.</small>
          <button type="button" className="btn-well" aria-expanded={sendBackOpen} disabled={acts.busy} onClick={() => onSendBackOpen(!sendBackOpen)}>
            {TASK_COPY.actions.sendBack}
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={!readable || acts.busy}
            onClick={() => void acts.run({ op: "acceptResult", contentHash: result.contentHash, ...(data.releaseHash !== undefined ? { releaseHash: data.releaseHash } : {}) }, "Result accepted")}
          >
            {TASK_COPY.actions.accept}
          </button>
        </div>
      </footer>
    </section>
  );
}

/**
 * "How they got here" (TM3): Parley's compact line per member, drawn from the log, in member order: each one's round-one pick, or
 * "No answer" when it was absent. The pick is agent text: one line, plain, quoted after Parley's own words, so it cannot draw a second
 * line that looks like another member's label. Not a filled card. The owner can still mark one as the basis here, until Accept.
 */
export function HowTheyGotHere({ data, acts }: { data: TaskPageData; acts: Acts }) {
  const council = data.task.council;
  if (!council) return null;
  const nameFor = (h: string) => (data.memberInfo ?? []).find((m) => m.participant === h)?.displayName || nameOf(h);
  const canBasis = basisOpen(data.task.status);
  return (
    <section className="council-how" aria-labelledby="council-how-head" data-testid="council-how">
      <h3 id="council-how-head">How they got here</h3>
      <p className="council-how-sub">Each member's first answer, sealed from the others until round 3. Drawn by Parley from the log.</p>
      <ul role="list">
        {data.task.members.map(({ participant: h }) => {
          const row = data.log.find((r) => r.actor === h && isCouncilAnswer(r, 1));
          const who = nameFor(h);
          const isBasis = row !== undefined && council.basisTurn === row.n;
          return (
            <li key={h} data-basis={isBasis || undefined}>
              <Dot handle={h} small />
              <b>{who}</b>
              {row ? (
                <>
                  <span className="council-how-said">first answered:</span>
                  <q className="council-how-pick">{taskOneLine(plain(row.text ?? ""), 160)}</q>
                  {isBasis ? <span className="council-basis-tag">The basis</span> : null}
                  {canBasis ? (
                    <button
                      type="button"
                      className="link-btn quiet council-basis"
                      disabled={acts.busy}
                      aria-label={isBasis ? `Clear ${who}'s answer as the basis` : `Mark ${who}'s answer as the basis`}
                      onClick={() => void acts.run({ op: "setCouncilBasis", turn: isBasis ? null : row.n }, isBasis ? "Basis cleared" : `${who}'s answer is the basis`)}
                    >
                      {isBasis ? "Clear" : "Mark as the basis"}
                    </button>
                  ) : null}
                </>
              ) : (
                <span className="council-how-said">{TASK_COPY.result.noAnswer} in round 1.</span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
