// Ownership: A task's row on the Playground shelf: the 72 x 48 thumbnail is four step lines with their boxes, the
// title in `body` 500, the kind caps ("Task, 2 of 6 steps", "Result, 4 of 4 steps", "Task, expired") with the lead's dot, the room, and the
// time at the right, with a small dot when the task moved after the owner last opened it. Steps come from `tasks.list`; a task with none yet
// shows its summary sentence under the caps.
import { View } from "react-native";
import type { TaskListItem } from "../../data/tasks/types";
import { formatStamp } from "../../lib/format";
import { doneCount, nameOf } from "../../room/taskWords";
import { useTheme } from "../../theme/ThemeProvider";
import { hueFor, radius } from "../../theme/theme";
import { Dot } from "../ui/Dot";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";

/** A council has no board: its caps name the round ("Council, round 2 of 3") from `tasks.list`'s `council`, or just "Council" on an older server. */
function councilCaps(item: Pick<TaskListItem, "status" | "council">): string {
  const c = item.council ?? null;
  switch (item.status) {
    case "review":
      return "Verdict";
    case "waiting_owner":
      return c?.waitingForRound ? `Council, round ${Math.min(c.phase + 1, 3)} is ready` : "Council, paused for you";
    case "done":
      return "Council, done";
    case "stopped":
      return "Council, stopped";
    case "expired":
      return "Council, expired";
    default:
      return c ? `Council, round ${c.phase} of 3` : "Council";
  }
}

/** A council's miniature: its three rounds; the open one is "doing", one closed for the owner's tap is done, a filed or accepted verdict is all three. */
export function councilThumb(item: Pick<TaskListItem, "status"> & Partial<Pick<TaskListItem, "council">>): ("done" | "doing" | "todo")[] {
  const phase = item.council?.phase ?? 0;
  return ([1, 2, 3] as const).map((p) =>
    item.status === "review" || item.status === "done" || p < phase ? "done" : p === phase && item.status === "running" ? "doing" : p === phase && item.council?.waitingForRound ? "done" : "todo",
  );
}

const isCouncil = (item: Partial<Pick<TaskListItem, "type" | "council">>) => item.type === "council" || Boolean(item.council);

export function taskCaps(item: Pick<TaskListItem, "status" | "steps" | "waitReason"> & Partial<Pick<TaskListItem, "type" | "council">>): string {
  if (isCouncil(item)) return councilCaps(item);
  const steps = item.steps ?? [];
  const total = steps.filter((s) => s.status !== "skipped").length;
  const done = steps.filter((s) => s.status === "done").length;
  const count = total ? `${done} of ${total} steps` : "";
  switch (item.status) {
    case "review":
      return ["Result", count].filter(Boolean).join(", ");
    case "waiting_owner":
      return "Task, paused for you";
    case "done":
      return "Task, done";
    case "stopped":
      return "Task, stopped";
    case "expired":
      return "Task, expired";
    default:
      return ["Task", count].filter(Boolean).join(", ");
  }
}

function TaskThumb({ steps }: { steps: NonNullable<TaskListItem["steps"]> }) {
  const t = useTheme();
  return (
    <View testID="task-thumb" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: 72, height: 48, borderRadius: radius.chip, backgroundColor: t.c.thumb.ground, borderWidth: 1, borderColor: t.c.hairline, paddingHorizontal: 8, justifyContent: "center", gap: 4.5 }}>
      {(steps.length ? steps.slice(0, 4) : [{ text: "", status: "todo" as const }, { text: "", status: "todo" as const }, { text: "", status: "todo" as const }]).map((s, i) => (
        <View key={i} style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: s.status === "done" ? t.c.thumb.ink : "transparent", borderWidth: s.status === "done" ? 0 : 1, borderColor: s.status === "doing" ? t.c.thumb.ink : t.c.thumb.faint }} />
          <View style={{ height: 2, borderRadius: 1, width: [34, 40, 28, 36][i % 4], backgroundColor: s.status === "done" ? t.c.thumb.faint : t.c.thumb.ink, opacity: s.status === "done" ? 0.7 : 0.9 }} />
        </View>
      ))}
    </View>
  );
}

export function TaskShelfRow({ item, roomName, last, onOpen }: { item: TaskListItem; roomName: string; last: boolean; onOpen: (item: TaskListItem) => void }) {
  const t = useTheme();
  const caps = taskCaps(item);
  const council = isCouncil(item);
  // A council's miniature is its three rounds; its summary ("No steps yet.") is a board's sentence, so it is not shown.
  const steps = council ? councilThumb(item).map((status) => ({ text: "", status })) : (item.steps ?? []).filter((s) => s.status !== "skipped");
  const line = !council && item.status === "running" && steps.length === 0 ? item.summary : null;
  void doneCount;
  return (
    <PressableScale
      testID={`task-row-${item.title}`}
      accessibilityRole="button"
      accessibilityLabel={`${item.title}, ${caps}, in ${roomName}${item.changed ? ", changed since you looked" : ""}`}
      onPress={() => onOpen(item)}
      minHit={44}
      pressedStyle={{ backgroundColor: t.c.pressed }}
      style={{ minHeight: 64, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8, borderBottomWidth: last ? 0 : 1, borderBottomColor: t.c.hairline }}
    >
      <TaskThumb steps={steps} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt variant="body" weight={500} numberOfLines={1}>
          {item.title}
        </Txt>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Txt variant="label" weight={400} tone="ink3" numberOfLines={1} style={{ flexShrink: 1 }}>
            {caps}
          </Txt>
          <Dot color={hueFor(t, item.lead)} px={6} />
          <Txt variant="label" weight={400} tone="ink3" numberOfLines={1}>
            {nameOf(item.lead)}
          </Txt>
        </View>
        {line ? (
          <Txt variant="caption" tone="ink3" numberOfLines={1}>
            {line}
          </Txt>
        ) : null}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        {item.changed ? <View testID="task-changed" style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: t.c.ink1 }} /> : null}
        <Txt variant="caption" tone="ink3" tabularNums>
          {formatStamp(item.updatedAt)}
        </Txt>
      </View>
    </PressableScale>
  );
}
