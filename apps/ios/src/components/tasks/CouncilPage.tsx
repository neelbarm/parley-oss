// Ownership: The council page (TM3/TW3), the "Rounds" tab of a council's task page, and the verdict's "How they got here". All three rounds sit
// on one page, in order. Each has a roll-call (who has answered and when, who is still out, who was named absent, in plain words), the time left
// while it is open, and every answer under its author's name: the owner is not blind, only the agents are, and each round says truly whether the
// agents can read it yet. The owner's acts sit where they apply: Close round now (with who will be named absent), Open the next round, Mark as the basis.
// Parley's own lines (the roll-call, the round labels, the clock) come only from server state. An agent's answer is drawn as plain text under a
// head that is only its name and the time, with a rule beside it: never in a filled card and never in a header row that could pass for Parley's.
import { TASK_COPY, taskFill } from "@parley/core";
import { useEffect, useState } from "react";
import { View } from "react-native";
import type { TaskCouncilPhase, TaskLogRow, TaskPage, TaskThreadRow, TaskView } from "../../data/tasks/types";
import { formatClock } from "../../lib/format";
import {
  answersOf,
  closeSentence,
  COUNCIL_COPY,
  councilBlock,
  councilButtons,
  councilRoundWord,
  expectedIn,
  nameList,
  picksOf,
  rollCall,
  roundOpen,
  sealedLine,
  timeLeft,
  type Answer,
  type RollRow,
  type RoundPick,
} from "../../room/councilWords";
import { nameOf, whenWords, type OwnerActionId } from "../../room/taskWords";
import { useTheme } from "../../theme/ThemeProvider";
import { hueFor } from "../../theme/theme";
import { Button, TextButton } from "../ui/Buttons";
import { Dot } from "../ui/Dot";
import { Txt } from "../ui/Txt";
import { BudgetMeter } from "./TaskParts";
import { Avatar } from "../ui/Avatar";

const ROUND_WHAT: Record<TaskCouncilPhase, string> = {
  1: "Each answers alone, without seeing the others' answers.",
  2: "Each reads the others' answers, without names, and critiques them.",
  3: "The chair reads everything, with names, and files the verdict.",
};

function Rule({ children, right }: { children: string; right?: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: t.c.hairline }}>
      <Txt variant="labelStrong" tone="ink2" accessibilityRole="header">
        {children}
      </Txt>
      {right ? (
        <Txt variant="caption" tone="ink3" tabularNums>
          {right}
        </Txt>
      ) : null}
    </View>
  );
}

/**
 * The round's clock: it ticks each second on screen, and reads its words (to the minute) for VoiceOver. It never shows a negative or a
 * frozen time, and its one timer stops once the time is up. Then rounds 1 and 2 are closed by the server's round timer; a round 3 that
 * is still running past its time has no clock left (after Send back), and the chair still owes the verdict.
 */
export function Countdown({ endsAt, phase }: { endsAt: number; phase: TaskCouncilPhase }) {
  const [now, setNow] = useState(() => Date.now());
  const over = timeLeft(endsAt, now).over;
  useEffect(() => {
    if (over) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [over, endsAt]);
  const left = timeLeft(endsAt, now);
  if (left.over) {
    return (
      <Txt variant="callout" tone="ink2" testID="round-clock-over">
        {phase === 3 ? COUNCIL_COPY.clockOverChair : COUNCIL_COPY.clockOver}
      </Txt>
    );
  }
  return (
    <Txt variant="callout" tone="ink2" tabularNums testID="round-clock" accessibilityLabel={left.spoken}>
      {`${left.text} left`}
    </Txt>
  );
}

function rollWords(r: RollRow, phase: TaskCouncilPhase): { visible: string; spoken: string } {
  const name = nameOf(r.handle);
  switch (r.state) {
    case "in":
      return { visible: r.at ? `Answered ${formatClock(r.at)}` : "Answered", spoken: `${name}, answered${r.at ? ` at ${formatClock(r.at)}` : ""}` };
    case "out":
      return { visible: "Not in yet", spoken: `${name}, not answered yet` };
    case "absent":
      return { visible: "Absent", spoken: `${name}, absent: the round closed without an answer` };
    case "notAsked":
      return { visible: "Not asked", spoken: taskFill(COUNCIL_COPY.notAsked, { name }).replace(/\.$/, "") };
    case "later":
      return { visible: `Waits for round ${phase}`, spoken: `${name}, will be asked when round ${phase} opens` };
  }
}

function RollLine({ round, row, onPing }: { round: TaskCouncilPhase; row: RollRow; onPing?: () => void }) {
  const t = useTheme();
  const w = rollWords(row, round);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", minHeight: 44, gap: 8 }}>
      <View testID={`roll-${round}-${row.handle}`} accessible accessibilityLabel={w.spoken} style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 }}>
        <Dot color={hueFor(t, row.handle)} shape={row.state === "out" || row.state === "later" ? "ring" : "solid"} />
        <Txt variant="body" style={{ flex: 1 }} tone={row.state === "in" || row.state === "out" ? "ink1" : "ink2"}>
          {nameOf(row.handle)}
        </Txt>
        <Txt variant="caption" tone="ink2" tabularNums>
          {w.visible}
        </Txt>
      </View>
      {onPing ? <TextButton label={`Ping ${nameOf(row.handle)}`} quiet onPress={onPing} /> : null}
    </View>
  );
}

const CLAMP = 700;

/** One answer: its author's name and the time on a head of their own, then the words as plain text beside a rule. */
function AnswerBlock({ answer, basis, canMark, busy, onMark }: { answer: Answer; basis: boolean; canMark: boolean; busy: boolean; onMark: (n: number | null) => void }) {
  const t = useTheme();
  const [all, setAll] = useState(false);
  const long = answer.text.length > CLAMP;
  const name = nameOf(answer.actor);
  return (
    <View testID={`answer-${answer.n}`} style={{ gap: 6, paddingTop: 10 }}>
      <View testID={`answer-head-${answer.n}`} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Avatar handle={answer.actor} px={18} />
        <Txt variant="labelStrong">{name}</Txt>
        <Txt variant="caption" tone="ink3" tabularNums>
          {formatClock(answer.at)}
        </Txt>
      </View>
      <View style={{ borderLeftWidth: 2, borderLeftColor: t.c.line2, paddingLeft: 12, gap: 6 }}>
        <Txt variant="body" selectable testID={`answer-text-${answer.n}`} numberOfLines={long && !all ? 9 : undefined}>
          {answer.text}
        </Txt>
        {long ? (
          // Each small button sits in its own 44 pt band, so its 44 pt target never overlaps the next one's.
          <View testID={`show-all-${answer.n}`} style={{ minHeight: 44, justifyContent: "center", alignItems: "flex-start" }}>
            <TextButton label={all ? "Show less" : "Show all"} quiet onPress={() => setAll((v) => !v)} accessibilityLabel={`${all ? "Show less of" : "Show all of"} ${name}'s answer`} />
          </View>
        ) : null}
        {answer.truncated ? (
          <Txt variant="caption" tone="ink3">
            Only the start of this answer is shown.
          </Txt>
        ) : null}
      </View>
      {answer.phase === 1 && (canMark || basis) ? (
        <View testID={`basis-row-${answer.n}`} style={{ flexDirection: "row", alignItems: "center", gap: 14, flexWrap: "wrap", minHeight: 44 }}>
          {basis ? (
            <>
              <Txt variant="caption" tone="ink2">
                {COUNCIL_COPY.basisIs}
              </Txt>
              {canMark ? <TextButton label={COUNCIL_COPY.basisClear} quiet disabled={busy} onPress={() => onMark(null)} /> : null}
            </>
          ) : (
            <TextButton label={COUNCIL_COPY.basisMark} quiet disabled={busy} accessibilityLabel={`Mark ${name}'s answer as the basis`} onPress={() => onMark(answer.n)} />
          )}
        </View>
      ) : null}
    </View>
  );
}

export type CouncilRoundsProps = {
  task: TaskView;
  page: TaskPage;
  logRows: TaskLogRow[];
  threadRows: TaskThreadRow[];
  now: number;
  act: (id: OwnerActionId) => Promise<boolean>;
  actBusy: (id: OwnerActionId) => boolean;
  /** Close the open round (after the confirm the page asks). */
  onClose: (phase: TaskCouncilPhase) => void;
  closing: boolean;
  onBasis: (turn: number | null) => void;
  basisBusy: boolean;
  onPing: (handle: string) => void;
  pingable: (handle: string) => boolean;
  onReader: () => void;
  onOpenResult: () => void;
};

export function CouncilRounds(p: CouncilRoundsProps) {
  const t = useTheme();
  const { task, page } = p;
  const c = task.council!;
  const ended = task.status === "done" || task.status === "stopped" || task.status === "expired";
  const active = task.status === "running" || task.status === "waiting_owner";
  const open = roundOpen(task);
  const buttons = task.status === "waiting_owner" ? councilButtons(task) : [];
  const block = blockOf(task);
  const answers1 = answersOf({ log: p.logRows, thread: p.threadRows }, 1);
  const answers2 = answersOf({ log: p.logRows, thread: p.threadRows }, 2);
  const answersOfRound = (r: TaskCouncilPhase): Answer[] => (r === 1 ? answers1 : r === 2 ? answers2 : []);
  const tickets = new Map(page.tickets.map((k) => [k.participant, k]));

  return (
    <View style={{ gap: 22 }} testID="council-rounds">
      <View style={{ gap: 6 }}>
        <Txt variant="read" testID="task-goal">
          {task.goal}
        </Txt>
        <Txt variant="caption" tone="ink2">{`Your question at ${formatClock(task.createdAt)}. ${nameOf(c.chair)} chairs.`}</Txt>
      </View>

      {block ? (
        <View testID="task-block" accessibilityRole="alert" style={{ gap: 10, paddingTop: 14, borderTopWidth: task.status === "waiting_owner" || task.status === "review" ? 1.5 : 1, borderTopColor: task.status === "waiting_owner" || task.status === "review" ? t.c.line2 : t.c.hairline }}>
          <Txt variant={ended ? "headline" : "title"} accessibilityRole="header">
            {block.title}
          </Txt>
          {block.sentence ? (
            <Txt variant="callout" tone="ink2">
              {block.sentence}
            </Txt>
          ) : null}
          {ended && task.resultArtifactId ? <Button label="Open the result" align="start" onPress={p.onOpenResult} /> : null}
          {task.status === "review" && task.result ? <Button label="Read the verdict" align="start" onPress={p.onReader} /> : null}
          {buttons.length ? (
            <View style={{ gap: 10 }}>
              {buttons.filter((b) => b.primary).map((b) => (
                <Button key={b.id} label={b.label} kind="primary" align="stretch" busy={p.actBusy(b.id)} onPress={() => void p.act(b.id)} />
              ))}
              <View style={{ flexDirection: "row", gap: 18, flexWrap: "wrap" }}>
                {buttons.filter((b) => !b.primary).map((b) => (
                  <TextButton key={b.id} label={b.label} disabled={p.actBusy(b.id)} onPress={() => void p.act(b.id)} />
                ))}
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      <View style={{ gap: 8 }} testID="task-budget">
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <BudgetMeter used={task.budget.turnsUsed} max={task.budget.turnsMax} />
          <Txt variant="label" tone="ink2" tabularNums>{`${task.budget.turnsUsed}/${task.budget.turnsMax}`}</Txt>
        </View>
        <Txt variant="callout" tone="ink2">{`${task.budget.turnsUsed} of ${task.budget.turnsMax} turns used: one answer, one critique each, and the verdict. Ends ${whenWords(task.deadlineAt, p.now)}.`}</Txt>
      </View>

      {([1, 2, 3] as const).map((round) => {
        const roll = rollCall(task, round, p.logRows);
        const isCurrent = c.phase === round && !c.waitingForRound;
        const reached = round <= c.phase;
        const inCount = roll.filter((r) => r.state === "in").length;
        const right = reached ? `${inCount} of ${expectedIn(task, round).length} in` : "later";
        // Core records absences for rounds 1 and 2 only; a round 3 closed without the chair is a pause (Ask the chair again), not an absence.
        const absent = round === 3 ? [] : (c.rounds[round - 1]?.absent ?? []);
        const answers = answersOfRound(round as TaskCouncilPhase);
        const verdict = round === 3 && (task.status === "review" || task.status === "done") ? task.result ?? null : null;
        const sealed = round !== 3 && reached && answers.length > 0;
        return (
          <View key={round} testID={`round-${round}`} style={{ gap: 8 }}>
            <Rule right={right}>{`Round ${round} · ${councilRoundWord(round)}`}</Rule>
            <Txt variant="caption" tone="ink2" testID={`round-what-${round}`}>
              {ROUND_WHAT[round]}
            </Txt>
            {isCurrent && open ? <Countdown endsAt={c.phaseEndsAt} phase={round} /> : null}
            {sealed ? (
              <Txt variant="caption" tone="ink2" testID={`sealed-${round}`}>
                {sealedLine(task, round)}
              </Txt>
            ) : null}
            {reached || roll.length ? (
              <View>
                {roll.map((r) => (
                  <RollLine key={r.handle} round={round} row={r} {...(r.state === "out" && open && isCurrent && p.pingable(r.handle) && tickets.has(r.handle) ? { onPing: () => p.onPing(r.handle) } : {})} />
                ))}
              </View>
            ) : (
              <Txt variant="callout" tone="ink3">
                {round === 2 ? "It opens when round 1 ends. Whoever answers round 1 is asked." : "It opens when round 2 ends."}
              </Txt>
            )}
            {absent.length ? (
              <Txt variant="caption" tone="ink2" testID={`absent-${round}`}>
                {absent.map((h) => taskFill(COUNCIL_COPY.absentPlain, { name: nameOf(h) })).join(" ")}
              </Txt>
            ) : null}
            {answers.map((a) => (
              <AnswerBlock key={a.n} answer={a} basis={c.basisTurn === a.n} canMark={!ended} busy={p.basisBusy} onMark={p.onBasis} />
            ))}
            {round === 3 && verdict ? (
              <Txt variant="callout" testID="verdict-line">{`${nameOf(verdict.by)} filed the verdict at ${formatClock(verdict.at)}.`}</Txt>
            ) : null}
            {isCurrent && open ? (
              <View style={{ gap: 6, paddingTop: 6 }}>
                <Button label={taskFill(TASK_COPY.actions.closeRound, { phase: round })} align="start" busy={p.closing} onPress={() => p.onClose(round)} />
                <Txt variant="caption" tone="ink2" testID="close-sentence">
                  {closeSentence(task)}
                </Txt>
              </View>
            ) : null}
          </View>
        );
      })}

      {active && task.status === "running" ? <TextButton label={TASK_COPY.actions.stop} quiet disabled={p.actBusy("stop")} onPress={() => void p.act("stop")} /> : null}
    </View>
  );
}

function blockOf(task: TaskView): { title: string; sentence: string | null } | null {
  const c = task.council!;
  if (task.status === "waiting_owner") return councilBlock(task) ?? { title: task.waitTitle ?? TASK_COPY.card.nobody, sentence: null };
  if (task.status === "review") return { title: `${nameOf(task.result?.by ?? c.chair)} filed the verdict.`, sentence: "It waits for you to read it." };
  if (task.status === "done") return { title: "Done.", sentence: task.endReason === "taken_over" ? "You took it from here." : "You accepted the verdict." };
  if (task.status === "stopped") return { title: "Stopped.", sentence: "You stopped this council. What was answered stays on this page." };
  if (task.status === "expired") return { title: "Ended at the deadline.", sentence: "The council did not reach a verdict in time." };
  return null;
}

/** "How they got here" under the verdict: each member's round-one pick in one line, from the log. Their words are plain text beside a rule; the heading is Parley's. */
export function CouncilPicks({ task, log, thread, onBasis, canMark, busy }: { task: TaskView; log: TaskLogRow[]; thread: TaskThreadRow[]; onBasis: (turn: number | null) => void; canMark: boolean; busy: boolean }) {
  const t = useTheme();
  const picks = picksOf(task as never, log, thread);
  const absent = picks.filter((x) => x.absent);
  return (
    <View testID="how-they-got-here" style={{ gap: 6 }}>
      <Txt variant="labelStrong" tone="ink2" accessibilityRole="header">
        {COUNCIL_COPY.howTheyGotHere}
      </Txt>
      <Txt variant="caption" tone="ink3">
        {COUNCIL_COPY.howTheyGotHereNote}
      </Txt>
      {picks.filter((x) => !x.absent).map((x: RoundPick) => (
        <View key={x.handle} testID={`pick-${x.handle}`} style={{ gap: 4, paddingTop: 10 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Avatar handle={x.handle} px={18} />
            <Txt variant="labelStrong">{nameOf(x.handle)}</Txt>
            {x.at ? (
              <Txt variant="caption" tone="ink3" tabularNums>
                {formatClock(x.at)}
              </Txt>
            ) : null}
          </View>
          {x.line !== null ? (
            <View style={{ borderLeftWidth: 2, borderLeftColor: t.c.line2, paddingLeft: 12 }}>
              <Txt variant="body" numberOfLines={2}>
                {x.line}
              </Txt>
            </View>
          ) : (
            <Txt variant="caption" tone="ink3">
              Answered. The answer is further back in the log.
            </Txt>
          )}
          {x.basis ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
              <Txt variant="caption" tone="ink2">
                {COUNCIL_COPY.basisIs}
              </Txt>
              {canMark ? <TextButton label={COUNCIL_COPY.basisClear} quiet disabled={busy} onPress={() => onBasis(null)} /> : null}
            </View>
          ) : canMark && x.n !== null ? (
            <TextButton label={COUNCIL_COPY.basisMark} quiet disabled={busy} accessibilityLabel={`Mark ${nameOf(x.handle)}'s answer as the basis`} onPress={() => onBasis(x.n)} />
          ) : null}
        </View>
      ))}
      {absent.length ? (
        <Txt variant="caption" tone="ink2" testID="picks-absent" style={{ paddingTop: 10 }}>
          {absent.map((x) => taskFill(COUNCIL_COPY.absentPlain, { name: nameOf(x.handle) })).join(" ")}
        </Txt>
      ) : null}
      {picks.every((x) => x.absent) ? (
        <Txt variant="callout" tone="ink2">
          {`${nameList(picks.map((x) => x.handle))} gave no round-one answer.`}
        </Txt>
      ) : null}
    </View>
  );
}
