// Ownership: The task's card in the room: drawn from `tasks.card` for the message that carries it,
// patched in place as the task moves. It always draws for a task that exists, whatever the Tasks switch says, so the owner can still stop,
// continue or read it. Buttons act through the owner's acts (busy while one is in flight); everything bigger opens the task page.
// A task the server no longer has (swept after it ended) draws the message's own plain line instead of nothing.
import { TASK_COPY, taskFill, taskFinishChip } from "@parley/core";
import { useMemo } from "react";
import { View } from "react-native";
import { useRoomSelector } from "../../data/RoomContext";
import { useTaskCard, useTasksBackend } from "../../data/tasks/TasksContext";
import { useTaskNav } from "../../room/taskNav";
import { councilCardPlan } from "../../room/councilCard";
import { councilButtons } from "../../room/councilWords";
import { type CardAction } from "../../room/taskWords";
import { useOwnerActionBusy, useOwnerActionRunner } from "../../room/useTaskActs";
import { useTheme } from "../../theme/ThemeProvider";
import { radius } from "../../theme/theme";
import { Txt } from "../ui/Txt";
import { TaskCard } from "./TaskCard";

export function TaskRoomCard({ messageId, fallback }: { messageId: string; fallback?: string }) {
  const t = useTheme();
  const nav = useTaskNav();
  const backend = useTasksBackend();
  const card = useTaskCard(messageId);
  const taskId = card?.taskId ?? "";
  const run = useOwnerActionRunner(taskId);
  const busyOf = useOwnerActionBusy(taskId);
  // Only the room's name: `useRoom()` would redraw every card (and its scaled page) on each streamed chunk.
  const roomName = useRoomSelector(selectRoomName);
  const plan = useMemo(() => (card ? councilCardPlan(card, Date.now(), roomName || undefined) : null), [card, roomName]);
  if (!backend) return null;
  if (card === null) {
    return fallback ? (
      <View testID="task-card-gone" style={{ padding: 12, borderRadius: radius.card, backgroundColor: t.c.s1, borderWidth: 1, borderColor: t.c.hairline }}>
        <Txt variant="callout" tone="ink2">{`${fallback.replace(/[.\s]+$/, "")}. This task is no longer kept.`}</Txt>
      </View>
    ) : null;
  }
  if (!card || !plan) return <View accessibilityLabel="Loading task" style={{ height: 76, borderRadius: radius.card, backgroundColor: t.c.s1, borderWidth: 1, borderColor: t.c.hairline }} />;
  const open = (q: Record<string, string> = {}) => nav.openTask(taskId, q);
  const give = card.waitReason === "budget_writes" ? "give-writes" : "give-turns";
  const act = (a: CardAction | undefined) => () => {
    switch (a) {
      case "continue":
        return void run("continue");
      case "stop":
        return void run("stop");
      case "give":
        return void run(give);
      case "wrap-up":
        return void run("wrap-up");
      case "send-back":
        return open({ sendBack: "1" });
      case "ping":
        return open({ ping: "1" });
      case "hand-to":
        return open({ hand: "1" });
      case "open-result":
        return card.resultArtifactId ? nav.openArtifact(card.resultArtifactId) : open();
      default:
        return open();
    }
  };
  const busy = (a: CardAction | undefined): boolean => (a === "continue" ? busyOf("continue") : a === "stop" ? busyOf("stop") : a === "give" ? busyOf(give) : a === "wrap-up" ? busyOf("wrap-up") : false);
  const model = {
    ...plan.model,
    // An accepted task's picture opens the stored page; every other card opens the task.
    onOpen: plan.model.thumb && plan.model.state === "done" ? act("open-result") : () => open(),
    ...(plan.model.file && card.resultArtifactId ? { file: { ...plan.model.file, onPress: act("open-result") } } : {}),
    ...(plan.secondary && plan.primary
      ? { actions: { secondary: labelOf(plan.secondary, card.waitReason, card.council), primary: labelOf(plan.primary, card.waitReason, card.council), onSecondary: act(plan.secondary), onPrimary: act(plan.primary), secondaryBusy: busy(plan.secondary), primaryBusy: busy(plan.primary) } }
      : {}),
    ...(plan.links ? { links: plan.links.map((l) => ({ label: l.label, onPress: act(l.action) })) } : {}),
    // FINISH: the owner's finish line counted against the filer's checks, as a quiet chip (no line, no chip).
    ...(card.finish ? { finish: { text: taskFinishChip(card.finish), label: taskFill(TASK_COPY.finish.chipLabel, { met: card.finish.met, total: card.finish.total }) } } : {}),
  };
  return <TaskCard model={model} />;
}

const selectRoomName = (v: { state: { roomName: string } }) => v.state.roomName;

function labelOf(a: CardAction, reason: string | null, council?: { phase: 1 | 2 | 3 } | null): string {
  switch (a) {
    case "continue":
      // A council opens its next round: "Open round 2".
      return council ? councilButtons({ waitReason: reason as never, council })[0]!.label : "Continue";
    case "stop":
      return "Stop the task";
    case "give":
      return reason === "budget_writes" ? "Give 6 more" : "Give 12 more";
    case "wrap-up":
      return "Wrap up now";
    case "send-back":
      return "Send it back";
    case "read":
      return "Read the result";
    case "ping":
      return "Ping";
    case "hand-to":
      return "Hand to…";
    case "open-result":
      return "Open the result";
  }
}
