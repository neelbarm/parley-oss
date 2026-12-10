// Ownership: the task's card in the room — one card per task, patched in place from `tasks.card`.
// Six states: running, waiting on the owner (a checkpoint, the pair cap, nobody holds the next step), budget spent, result ready, stalled
// (a turn that has waited too long: Ping and Hand to…), and ended. At most one primary, and only when the task waits on the owner.
// The sentence is Parley's own words (names in bold); agent text never reaches this card.
import { TASK_COPY, medianGapMs, taskFill, taskFinishChip } from "@parley/core";
import { useMemo } from "react";
import type { TaskCardLine } from "../../data/tasks/types";
import { uiActions, useUi } from "../../app/uiStore";
import { useRoom } from "../../data/RoomContext";
import { CardLoading } from "../artifacts/Card";
import { TaskCard, type TaskCardModel, type TaskStepState } from "../artifacts/TaskCard";
import { gapWords } from "../presence/presenceModel";
import { formatClock } from "../../ui/time";
import { HandToMenu } from "./HandToMenu";
import { boldFirstSentence, emphasize, endedWords, isPingOnlyMode, nameOf } from "./taskWords";
import { useTaskActions } from "./useTaskActions";
import { useTaskCard, useTaskNeeding } from "./useTasks";
import { useRunnerWaitSentence } from "../runner/useRunner";
import { ROUND_WORDS } from "./councilModel";

/** Pure: what the card says and offers, from the card line alone (`stalled` rides on it). */
export function cardStateOf(card: Pick<TaskCardLine, "status" | "waitReason" | "stalled" | "council">): TaskCardModel["state"] {
  switch (card.status) {
    case "waiting_owner":
      return card.waitReason === "budget_turns" || card.waitReason === "budget_writes" ? "spent" : "waiting";
    case "review":
      return "result";
    case "done":
    case "stopped":
    case "expired":
      return "done";
    default:
      return card.stalled ? "stalled" : "running";
  }
}

/** A council's meter: one segment per round (done, open, not yet), from `tasks.card` alone. */
function roundStates(card: TaskCardLine): TaskStepState[] {
  const c = card.council!;
  const over = card.status === "review" || card.status === "done" || card.status === "stopped" || card.status === "expired";
  return ([1, 2, 3] as const).map((r): TaskStepState => (over || r < c.phase || (r === c.phase && c.waitingForRound) ? "done" : r === c.phase ? "doing" : "todo"));
}

/** "Round 2 of 3 · critiques · 1 of 2 in": Parley's line for a council, counts only (no agent words reach the card). */
export function councilCardLine(c: NonNullable<TaskCardLine["council"]>): string {
  return `Round ${c.phase} of 3 · ${ROUND_WORDS[c.phase]} · ${c.answered} of ${c.expected} in`;
}

function stepStates(card: TaskCardLine): TaskStepState[] {
  if (card.steps && card.steps.length > 0) {
    return card.steps.filter((s) => s.status !== "skipped").map((s): TaskStepState => (s.status === "done" ? "done" : s.status === "doing" ? "doing" : "todo"));
  }
  return Array.from({ length: Math.max(0, card.total) }, (_, i) => (i < card.done ? "done" : "todo"));
}

export function TaskRoomCard({ messageId, fallbackText }: { messageId: string; fallbackText: string }) {
  const card = useTaskCard(messageId);
  if (card === undefined) return <CardLoading label="Opening the task" />;
  if (card === null) {
    // The task is gone (swept 30 days after it ended): the room keeps the card's words, as plain text.
    return (
      <div className="c-card task-card is-done" data-task-state="gone">
        <p className="task-now">{fallbackText.split("\n").slice(0, 2).join(" ")}</p>
      </div>
    );
  }
  return <LiveTaskCard card={card} />;
}

/**
 * The lead named by Parley's review sentence ("{name} filed the result of {title}."): the server writes it with the room's display
 * names, which can differ from the defaults (a renamed agent), so both are tried. Null unless exactly one member matches.
 */
export function leadOfCardLine(line: string, members: readonly string[], participants: readonly { handle: string; displayName: string }[]): string | null {
  const head = TASK_COPY.needs.result.split("{title}")[0]!;
  const hits = members.filter((h) => {
    const names = new Set([nameOf(h), participants.find((p) => p.handle === h)?.displayName].filter((n): n is string => Boolean(n)));
    return [...names].some((name) => line.startsWith(taskFill(head, { name })));
  });
  return hits.length === 1 ? hits[0]! : null;
}

function LiveTaskCard({ card }: { card: TaskCardLine }) {
  const act = useTaskActions(card.taskId);
  const participants = useRoom((s) => s.participants);
  const roomName = useRoom((s) => s.roomName);
  const presence = useRoom((s) => s.presence);
  // The card says who holds the move, which turn is stalled and every step's state; only the stalled turn's step comes from Needs you.
  // A council's card never draws the stalled state (it keeps its round line), so it never subscribes to Needs you: `tasks.card` alone.
  const needing = useTaskNeeding(card.stalled != null && !card.council);
  const stalledRow = card.stalled ? (needing?.find((r) => r.taskId === card.taskId && r.kind === "stalled") ?? null) : null;
  const memberHandles = useMemo(() => card.members ?? [], [card.members]);
  // A stalled turn held by a seat the Mac's runner serves waits on the Mac: core's queued sentence, never "online".
  const queued = useRunnerWaitSentence(card.council ? "" : (card.stalled?.participant ?? ""));
  // The reader for this very result is open beside the room: the card's primary becomes a quiet "Open" (one primary per surface).
  const paneShowsIt = useUi((u) => u.openTask?.id === card.taskId);

  const model = useMemo<TaskCardModel>(() => {
    const state = cardStateOf(card);
    const names = memberHandles.map(nameOf);
    const members = memberHandles.map((handle) => ({ handle }));
    const open = () => uiActions.openTask(card.taskId);
    const council = card.council ?? null;
    const steps = council ? roundStates(card) : stepStates(card);
    const turns = `${card.budget.turnsUsed} of ${card.budget.turnsMax} turns`;
    const base = {
      title: card.title,
      steps,
      now: emphasize(card.line, names) as TaskCardModel["now"],
      members,
      footer: turns,
      ...(council ? { meterLabel: `Round ${Math.min(council.phase, 3)} of 3` } : {}),
      // FINISH: the owner's finish line counted against the filer's checks, as a quiet chip (no line, no chip).
      ...(card.finish ? { finish: { text: taskFinishChip(card.finish), label: taskFill(TASK_COPY.finish.chipLabel, { met: card.finish.met, total: card.finish.total }) } } : {}),
    };
    const busy = act.busy;
    // The round once, in the body; the header says what kind of task it is. No holder dot: the line is Parley's, not an agent's.
    const councilRunning = (): TaskCardModel => ({ ...base, state: "running", meta: "Council", now: [councilCardLine(council!)] });
    switch (state) {
      case "waiting":
        return {
          ...base,
          state,
          meta: "Paused for you",
          now: boldFirstSentence(card.line) as TaskCardModel["now"],
          actions: {
            secondary: TASK_COPY.actions.stop,
            primary: council?.waitingForRound ? "Open next round" : TASK_COPY.actions.continue,
            onSecondary: act.stop,
            onPrimary: () => void act.continueTask(),
            disabled: busy,
          },
        };
      case "spent":
        return {
          ...base,
          state,
          meta: turns,
          now: boldFirstSentence(card.line) as TaskCardModel["now"],
          actions: {
            secondary: TASK_COPY.actions.wrapUp,
            primary: card.waitReason === "budget_writes" ? "Give 6 more" : TASK_COPY.actions.giveMore,
            onSecondary: () => void act.wrapUp(),
            onPrimary: () => void act.giveMore(card.waitReason === "budget_writes" ? "writes" : "turns"),
            disabled: busy,
          },
          footer: "Or stop the task from its page",
        };
      case "result": {
        const meta = council ? "Council verdict" : `${card.done} of ${card.total} steps`;
        const actions = {
          secondary: TASK_COPY.actions.sendBack,
          primary: paneShowsIt ? "Open" : TASK_COPY.actions.readResult,
          onSecondary: () => uiActions.openTask(card.taskId, { intent: "send-back" }),
          onPrimary: open,
          ...(paneShowsIt ? { primaryQuiet: true } : {}),
        };
        // `tasks.card` has no result author: the lead is the one member the card's own sentence names. With no sure match (an
        // unknown name, or two members of one name) the card is the file row as before; it never guesses whose text it shows.
        const lead = leadOfCardLine(card.line, memberHandles, participants);
        const preview = lead ? card.resultPreview : null;
        if (!preview || !lead) return { ...base, state, meta, file: { title: `Result of ${card.title}`, kind: "Waiting for you" }, actions };
        const room = roomName;
        // Parley's own line above the card: "Muse filed the result at 4:19 PM. It waits for you."
        const said = card.resultAt ? taskFill(TASK_COPY.card.review, { name: nameOf(lead), time: formatClock(card.resultAt) }) : card.line;
        return {
          ...base,
          state,
          meta,
          holder: lead,
          now: emphasize(said, [nameOf(lead)]) as TaskCardModel["now"],
          actions,
          thumb: {
            preview,
            by: { handle: lead, name: nameOf(lead) },
            status: `Result, in ${room} · Not yet accepted`,
            fallbackTitle: card.title,
            onOpen: open,
            openLabel: `${paneShowsIt ? "Open" : "Read"} the result of ${card.title}`,
            meta: council ? meta : `Result · ${meta}`,
          },
        };
      }
      case "stalled": {
        // A council moves by rounds (Hand to… is refused): its card keeps the round line; the page has Ping and Close round.
        if (council) return councilRunning();
        const who = card.stalled?.participant ?? "";
        const name = nameOf(who);
        const pingOnly = who ? isPingOnly(presence, who) || isPingOnlyMode(participants.find((p) => p.handle === who)?.mode) : false;
        const since = card.stalled ? formatClock(card.stalled.since) : "";
        const gap = who ? usualGap(presence, who) : null;
        const sentence = queued
          ? queued
          : pingOnly
            ? taskFill(TASK_COPY.waiting.pingOnly, { name })
            : `${taskFill(TASK_COPY.waiting.since, { name, time: since })}${gap ? ` ${taskFill(TASK_COPY.waiting.usualGap, { gap })}` : ""}`;
        return {
          ...base,
          state,
          meta: queued ? "waiting for your Mac" : `waiting on ${name}`,
          holder: who,
          now: emphasize(sentence, [name]) as TaskCardModel["now"],
          textActions: [
            { label: taskFill(TASK_COPY.actions.pingName, { name }), onClick: () => act.pingOrNudge(who) },
            {
              label: TASK_COPY.actions.handTo,
              node: <HandToMenu members={memberHandles} stepId={stalledRow?.stepId} exclude={who} disabled={busy} onPick={(p) => void act.handTo(p, stalledRow?.stepId ?? undefined)} />,
            },
          ],
        };
      }
      case "done":
        return {
          ...base,
          state,
          meta: endedWords(card.status),
          icon: card.status === "done" ? "circle-check" : "list-checks",
          now: [card.line],
          // After Accept the result is a document in the room: the card links to it, in the normal viewer.
          ...(card.resultArtifactId
            ? { file: { title: `Result of ${card.title}`, kind: "Open it", onOpen: () => uiActions.openArtifact(card.resultArtifactId!) } }
            : {}),
        };
      default:
        if (council) return councilRunning();
        return { ...base, state: "running", meta: `${card.done} of ${card.total} steps`, ...(card.holder ? { holder: card.holder } : {}) };
    }
  }, [card, memberHandles, stalledRow, presence, participants, act.busy, queued, paneShowsIt, roomName]);

  return (
    <div className="task-card-wrap">
      <TaskCard model={model} />
      {model.thumb ? null : (
        <button type="button" className="task-open link-btn quiet" onClick={() => uiActions.openTask(card.taskId)}>
          Open the task
        </button>
      )}
      {act.confirmNode}
    </div>
  );
}

function isPingOnly(presence: ReturnType<typeof useRoom<import("../../data/types").RoomPresence | null>>, who: string): boolean {
  return presence?.facts.find((f) => f.participant === who)?.mode === "ping" || presence?.facts.find((f) => f.participant === who)?.mode === "paste";
}

function usualGap(presence: ReturnType<typeof useRoom<import("../../data/types").RoomPresence | null>>, who: string): string | null {
  const gaps = presence?.facts.find((f) => f.participant === who)?.readGapsMs ?? [];
  const m = medianGapMs(gaps);
  return m === null ? null : gapWords(m);
}
