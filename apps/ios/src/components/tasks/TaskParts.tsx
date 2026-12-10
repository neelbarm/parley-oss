// Ownership: The small drawn parts of the task page: the eight-part budget meter, a step's box and row,
// Parley's open-square mark and one ruled head. Agent words (a step's text, its note) go through `Txt` only: plain text, never markup.
import type { TaskStep } from "@parley/core";
import { View } from "react-native";
import { nameOf, stepNo, STATUS_WORD } from "../../room/taskWords";
import { useTheme } from "../../theme/ThemeProvider";
import { hueFor } from "../../theme/theme";
import { Icon } from "../icons/Icon";
import { Dot } from "../ui/Dot";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";

void STATUS_WORD;

/** Eight parts, 9 wide and 4 high, 3 apart: the share of turns used, rounded up so any use shows (no colour, no percentage). */
export function BudgetMeter({ used, max }: { used: number; max: number }) {
  const t = useTheme();
  const lit = max <= 0 ? 0 : used <= 0 ? 0 : Math.min(8, Math.max(1, Math.round((used / max) * 8)));
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={`${used} of ${max} turns used`} accessibilityValue={{ min: 0, max, now: Math.min(used, max) }} style={{ flexDirection: "row", gap: 3 }}>
      {Array.from({ length: 8 }, (_, i) => (
        <View key={i} style={{ width: 9, height: 4, borderRadius: 2, backgroundColor: i < lit ? t.c.ink1 : t.c.line2 }} />
      ))}
    </View>
  );
}

/** Parley's own mark in the log: a small open square, never a speaker's dot. */
export function ParleyMark() {
  const t = useTheme();
  return <View testID="parley-mark" style={{ width: 8, height: 8, borderRadius: 2, borderWidth: 1.5, borderColor: t.c.ink3 }} />;
}

/** Who a log row or a note is by: the owner's dot is ink 1, Parley's an open square, an agent's its own colour. */
export function ActorMark({ actor, px = 7 }: { actor: string; px?: number }) {
  const t = useTheme();
  if (actor === "parley") return <ParleyMark />;
  if (actor === "owner") return <Dot color={t.c.ink1} px={px} />;
  return <Dot color={hueFor(t, actor)} px={px} />;
}

/** The step's round box: done is a filled ink box with a tick, doing a ring in its owner's colour with a dot, blocked a short bar. */
export function StepBox({ step, onToggle, disabled }: { step: TaskStep; onToggle?: () => void; disabled?: boolean }) {
  const t = useTheme();
  const hue = step.owner && step.owner !== "owner" ? hueFor(t, step.owner) : t.c.ink3;
  const inner =
    step.status === "done" ? (
      <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: t.c.ink1, alignItems: "center", justifyContent: "center" }}>
        <Icon name="check" size={12} color={t.c.s1} stroke={2.4} />
      </View>
    ) : step.status === "doing" ? (
      <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: hue, alignItems: "center", justifyContent: "center" }}>
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: hue }} />
      </View>
    ) : step.status === "blocked" ? (
      <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: t.c.ink3, alignItems: "center", justifyContent: "center" }}>
        <View style={{ width: 8, height: 1.5, backgroundColor: t.c.ink3 }} />
      </View>
    ) : (
      <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: step.status === "skipped" ? t.c.line2 : t.c.line2 }} />
    );
  const label = step.status === "done" ? `Step ${stepNo(step.id)} is done` : `Mark step ${stepNo(step.id)} done`;
  if (!onToggle || disabled || step.status === "done" || step.status === "skipped") {
    return <View style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">{inner}</View>;
  }
  return (
    <PressableScale accessibilityRole="checkbox" accessibilityLabel={label} accessibilityState={{ checked: false }} onPress={onToggle} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
      {inner}
    </PressableScale>
  );
}

/** The one-line meta at a step's right: "being done", "blocked", "stalled", "skipped"; nothing for a step still to do. */
export function stepMeta(step: TaskStep, stalled: boolean): string {
  if (step.status === "done") return "";
  if (step.status === "skipped") return "skipped";
  if (stalled) return "stalled";
  if (step.status === "doing") return "being done";
  if (step.status === "blocked") return "blocked";
  return step.owner ? "" : "nobody yet";
}

export function NoteLine({ step }: { step: TaskStep }) {
  if (!step.note) return null;
  const by = step.noteBy ?? "";
  return (
    <Txt variant="caption" tone="ink2" style={{ marginTop: 2 }} testID={`note-${step.id}`}>
      <Txt variant="caption" weight={600} tone="ink1">
        {`Note from ${nameOf(by || step.updatedBy)}: `}
      </Txt>
      {step.note}
    </Txt>
  );
}
