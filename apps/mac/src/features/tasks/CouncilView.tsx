// Ownership: the council page (TM3). The question, then the three rounds in order. Each round has
// Parley's head (round label, its state: time left, closed, not open yet), a roll-call that names every member it asks (answered and
// when, still out, named absent), and, for rounds 1 and 2, every answer with its author's name: the owner is not blind, only the agents are
// sealed from each other. The owner's acts: Close round now (names who will be absent), Open next round (`waitingForRound`), Continue when
// the council waits on the owner for anything else, and Mark as the basis on a round-one answer until Accept. Every head, label and count
// is drawn from server state; agent words are plain text in an outlined column, never in a filled card or a Parley-looking row.
import { TASK_COPY, inspectUntrustedText, taskFill } from "@parley/core";
import { useEffect, useState } from "react";
import type { TaskPageData } from "../../data/tasks/types";
import { Dot } from "../../ui/Dot";
import { formatClock } from "../../ui/time";
import { ROUND_NAMES, answeredAt, basisOpen, councilRounds, nameList, timeLeft, type CouncilRound } from "./councilModel";
import { isPingOnlyMode, nameOf } from "./taskWords";
import type { useTaskActions } from "./useTaskActions";

type Acts = ReturnType<typeof useTaskActions>;
const plain = (text: string) => inspectUntrustedText(text).displayPlainText;

/** The clock, once every 30 s while a round is open (no motion: the words change in place). */
function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [ticking]);
  return now;
}

export function CouncilView({ data, acts, onReadVerdict }: { data: TaskPageData; acts: Acts; onReadVerdict?: () => void }) {
  const rounds = councilRounds(data);
  const council = data.task.council;
  const now = useNow(rounds?.some((r) => r.state === "open") ?? false);
  if (!rounds || !council) return null;
  const { task } = data;
  // The owner's names for them (a renamed agent), from the task's own member rows; the defaults otherwise.
  const nameFor = (h: string) => (data.memberInfo ?? []).find((m) => m.participant === h)?.displayName || nameOf(h);
  const names = (hs: string[]) => nameList(hs.map(nameFor));
  const pingOnly = (h: string) => isPingOnlyMode((data.memberInfo ?? []).find((m) => m.participant === h)?.mode);
  const paused = task.status === "waiting_owner" && !council.waitingForRound;

  return (
    <section className="council-view" data-testid="council-view" aria-label="Council">
      <div className="task-goal-block council-question">
        <p className="task-goal-text" data-testid="task-goal">
          {plain(task.goal)}
        </p>
        <p className="task-byline">
          Your question at {formatClock(task.createdAt)}. {nameFor(council.chair)} chairs.
          {council.askEachRound ? " Each round waits for your tap." : ""}
        </p>
      </div>

      {paused ? (
        <section className="task-paused" role="alert" data-testid="council-paused">
          <h3 className="t-title task-paused-title">{task.waitTitle ?? TASK_COPY.card.nobody}</h3>
          <div className="task-paused-acts">
            <button type="button" className="btn-primary" disabled={acts.busy} onClick={() => void acts.continueTask()}>
              {TASK_COPY.actions.continue}
            </button>
            <button type="button" className="link-btn" onClick={acts.stop}>
              {TASK_COPY.actions.stop}
            </button>
          </div>
        </section>
      ) : null}

      <ol className="council-rounds" role="list">
        {rounds.map((round) => (
          <Round
            key={round.phase}
            round={round}
            data={data}
            acts={acts}
            now={now}
            nameFor={nameFor}
            names={names}
            pingOnly={pingOnly}
            {...(onReadVerdict ? { onReadVerdict } : {})}
          />
        ))}
      </ol>
    </section>
  );
}

function Round({
  round,
  data,
  acts,
  now,
  nameFor,
  names,
  pingOnly,
  onReadVerdict,
}: {
  round: CouncilRound;
  data: TaskPageData;
  acts: Acts;
  now: number;
  nameFor: (h: string) => string;
  names: (hs: string[]) => string;
  pingOnly: (h: string) => boolean;
  onReadVerdict?: () => void;
}) {
  const council = data.task.council!;
  const { phase, state } = round;
  const { task } = data;
  const headId = `council-round-${phase}`;
  const clock =
    state === "open"
      ? timeLeft(council.phaseEndsAt, now)
      : state === "upcoming"
        ? "Not open yet"
        : state === "ready"
          ? "Closed"
          : state === "paused"
            ? "Paused"
            : phase === 3 && round.answered.length > 0
              ? "Filed"
              : "Closed";
  const count = state === "upcoming" ? null : `${round.answered.length} of ${round.expected.length} in`;
  const sealedLine =
    phase === 3 || round.entries.length === 0
      ? null
      : council.phase === 3 || task.status === "review" || task.status === "done" || task.status === "stopped" || task.status === "expired"
        ? "Sealed from the agents until round 3. You saw every answer with its name."
        : phase === 1 && council.phase === 2
          ? "Sealed: in round 2 the agents see these under letters, without names. You see every name."
          : "Sealed: the agents cannot read these until round 3. You see every answer with its name.";
  const canBasis = phase === 1 && basisOpen(task.status);

  return (
    <li className="council-round" data-state={state} data-phase={phase} aria-labelledby={headId}>
      <header className="council-round-head">
        <div className="council-round-title">
          <p className="council-round-kicker">Round {phase} of 3</p>
          <h3 id={headId}>{ROUND_NAMES[phase]}</h3>
        </div>
        <p className="council-round-state tabular" data-testid={`council-state-${phase}`}>
          {count ? <span>{count}</span> : null}
          {count ? " " : null}
          <span>{clock}</span>
        </p>
      </header>

      <RollCall round={round} data={data} acts={acts} nameFor={nameFor} pingOnly={pingOnly} />

      {state !== "open" && state !== "upcoming" && round.absent.length > 0 ? (
        <p className="council-absent" data-testid={`council-absent-${phase}`}>
          {names(round.absent)} {round.absent.length === 1 ? "was" : "were"} absent: no answer in this round.
        </p>
      ) : null}
      {state === "closed" && phase < 3 && round.out.length > 0 ? (
        <p className="council-absent">{names(round.out)} did not answer.</p>
      ) : null}

      {sealedLine ? <p className="council-sealed">{sealedLine}</p> : null}
      {canBasis && round.entries.length > 0 ? (
        <p className="council-sealed">Mark one answer as the basis the room continues from. The verdict card names it when you accept.</p>
      ) : null}

      {round.entries.length > 0 ? (
        <div className="council-answers">
          {round.entries.map((e) => {
            const isBasis = council.basisTurn === e.n;
            const who = nameFor(e.actor);
            return (
              <article className="council-answer" key={e.n} aria-label={`${who}'s ${phase === 1 ? "answer" : "critique"}`} data-basis={isBasis || undefined}>
                <p className="council-answer-by">
                  <Dot handle={e.actor} small />
                  <b>{who}</b>
                  <span>
                    {phase === 1 ? "answered" : "wrote a critique"} at {formatClock(e.at)}
                  </span>
                  {isBasis ? <span className="council-basis-tag">The basis</span> : null}
                </p>
                <p className="council-answer-text">{plain(e.text)}</p>
                {e.cut ? <p className="council-cut">Shortened here. The whole answer is in the Thread.</p> : null}
                {canBasis ? (
                  <button
                    type="button"
                    className="link-btn quiet council-basis"
                    disabled={acts.busy}
                    aria-label={isBasis ? `Clear ${who}'s answer as the basis` : `Mark ${who}'s answer as the basis`}
                    onClick={() => void acts.run({ op: "setCouncilBasis", turn: isBasis ? null : e.n }, isBasis ? "Basis cleared" : `${who}'s answer is the basis`)}
                  >
                    {isBasis ? "Clear the basis" : "Mark as the basis"}
                  </button>
                ) : null}
              </article>
            );
          })}
        </div>
      ) : null}

      {phase === 3 && round.answered.length > 0 && data.task.result ? (
        <p className="council-verdict-line">
          {nameFor(data.task.result.by)} filed the verdict at {formatClock(data.task.result.at)}.
          {task.status === "review" && onReadVerdict ? (
            <button type="button" className="link-btn council-read" onClick={onReadVerdict}>
              Read the verdict
            </button>
          ) : null}
        </p>
      ) : null}

      {state === "open" && phase < 3 ? (
        <div className="council-actions">
          <button
            type="button"
            className="btn-well"
            disabled={acts.busy}
            aria-describedby={`council-close-note-${phase}`}
            onClick={() => void acts.run({ op: "closeCouncilRound" }, `Round ${phase} closed`)}
          >
            {taskFill(TASK_COPY.actions.closeRound, { phase })}
          </button>
          <span className="council-close-note" id={`council-close-note-${phase}`}>
            {round.out.length > 0
              ? `${names(round.out)} will be named absent, and round ${phase + 1} opens.`
              : `Round ${phase + 1} opens now.`}
          </span>
        </div>
      ) : null}
      {state === "ready" ? (
        <div className="council-actions">
          <button type="button" className="btn-primary" disabled={acts.busy} onClick={() => void acts.continueTask()}>
            Open next round
          </button>
          <span className="council-close-note">Round {phase + 1} is ready. It waits for your tap.</span>
        </div>
      ) : null}
    </li>
  );
}

function RollCall({
  round,
  data,
  acts,
  nameFor,
  pingOnly,
}: {
  round: CouncilRound;
  data: TaskPageData;
  acts: Acts;
  nameFor: (h: string) => string;
  pingOnly: (h: string) => boolean;
}) {
  const { phase, state } = round;
  if (state === "upcoming") {
    const who = phase === 2 ? "Those who answered round 1 critique the others' answers." : `${nameFor(data.task.council!.chair)} writes the verdict from every answer and critique.`;
    return <p className="council-none">{who}</p>;
  }
  return (
    <ul className="council-rollcall" role="list" aria-label={`Round ${phase} roll-call`}>
      {round.expected.map((h) => {
        const at = round.answered.includes(h) ? answeredAt(data, phase, h) : null;
        const did = round.answered.includes(h);
        const absent = round.absent.includes(h);
        const words = did
          ? `${phase === 3 ? "filed" : "in"}${at ? ` at ${formatClock(at)}` : ""}`
          : absent
            ? "absent"
            : state === "open"
              ? phase === 3
                ? "writing"
                : "still out"
              : "no answer";
        return (
          <li key={h} className="council-person" data-did={did || undefined} data-absent={absent || undefined}>
            <Dot handle={h} small />
            <b>{nameFor(h)}</b> <span>{words}</span>
            {!did && !absent && state === "open" && pingOnly(h) ? (
              <button type="button" className="link-btn quiet council-ping" disabled={acts.busy} onClick={() => acts.pingOrNudge(h)}>
                {taskFill(TASK_COPY.actions.pingName, { name: nameFor(h) })}
              </button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
