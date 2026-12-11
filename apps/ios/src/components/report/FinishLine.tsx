// Ownership: FINISH in the reader (iPhone and the web) — the owner's finish line ("Done when") above Send it back and Accept. Each line is the owner's
// words after Parley's word for its state: Met, Not met or Not checked, an icon and a word (never a colour alone). The filer's note is its
// own words: plain text, at most two lines, after a label naming it, never in a filled card or a Parley-styled head. Parley's closing line
// says whose checks these are, and that the owner should still read the result.
// `collapsible` (the reader's dock, FINISH review): one line by default, the count and the first line not met ("1 of 3 done · Not met:
// …") with a chevron; a tap opens the list in place, the owner's lines whole. The board view's sheet shows the list open, as before.
import { TASK_COPY, inspectUntrustedText, taskFill, taskFinishRows, taskFinishSummary, taskOneLine, type TaskFinishCheck, type TaskFinishState } from "@parley/core";
import { useState } from "react";
import { ScrollView, View, useWindowDimensions } from "react-native";
import { PressableScale } from "../ui/PressableScale";
import { useTheme } from "../../theme/ThemeProvider";
import { Icon, type AnyIconName } from "../icons/Icon";
import { Txt } from "../ui/Txt";

const ICON: Record<TaskFinishState, AnyIconName> = { met: "circle-check", unmet: "circle-x", unchecked: "circle-dashed" };
const WORD: Record<TaskFinishState, string> = { met: TASK_COPY.finish.met, unmet: TASK_COPY.finish.unmet, unchecked: TASK_COPY.finish.unchecked };
const plain = (t: string) => taskOneLine(inspectUntrustedText(t).displayPlainText, 200);

export function FinishLine({ doneWhen, checks, byName, collapsible }: { doneWhen: readonly string[] | undefined; checks: readonly TaskFinishCheck[] | undefined; byName: string; collapsible?: boolean }) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const { height } = useWindowDimensions();
  if (!doneWhen || doneWhen.length === 0) return null;
  const rows = taskFinishRows(doneWhen, checks);
  const any = (checks ?? []).length > 0;
  // v7 status colour carries meaning (A 1): Met green, Not met red, Not checked grey; the word is always there too.
  const tone = (s: TaskFinishState) => (s === "met" ? t.c.success : s === "unmet" ? t.c.danger : t.c.ink3);
  const tint = (s: TaskFinishState) => (s === "met" ? t.c.successTint : s === "unmet" ? t.c.dangerTint : t.c.s2);
  const summary = taskFinishSummary(doneWhen.map(plain), checks);
  const head = collapsible ? (
    <PressableScale
      testID="finish-summary"
      accessibilityRole="button"
      accessibilityLabel={`${TASK_COPY.finish.heading}: ${summary}`}
      accessibilityHint={open ? TASK_COPY.finish.collapse : TASK_COPY.finish.expand}
      accessibilityState={{ expanded: open }}
      onPress={() => setOpen((o) => !o)}
      pressedStyle={{ opacity: 0.6 }}
      style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 }}
    >
      {/* Closed, the line is the count and what is left, as the owner's example reads; the heading is spoken, and shown once open. */}
      {open ? (
        <Txt variant="labelStrong" tone="ink2">
          {TASK_COPY.finish.heading}
        </Txt>
      ) : null}
      <Txt variant="label" tone="ink2" numberOfLines={1} style={{ flex: 1 }}>
        {summary}
      </Txt>
      <View style={open ? { transform: [{ rotate: "180deg" }] } : undefined}>
        <Icon name="chevron-down" size={16} color={t.c.ink2} />
      </View>
    </PressableScale>
  ) : (
    <Txt variant="labelStrong" tone="ink2" accessibilityRole="header">
      {TASK_COPY.finish.heading}
    </Txt>
  );
  if (collapsible && !open) {
    return (
      <View testID="finish-line" style={{ marginVertical: -6 }}>
        {head}
      </View>
    );
  }
  return (
    <View testID="finish-line" style={{ gap: 6, ...(collapsible ? { marginTop: -6 } : null) }}>
      {head}
      {/* Open in the dock, the list scrolls inside 40% of the window, so five long lines never push the buttons off screen. */}
      <ScrollView testID="finish-rows" scrollEnabled={Boolean(collapsible)} style={collapsible ? { flexGrow: 0, maxHeight: Math.round(height * 0.4) } : { flexGrow: 0 }} contentContainerStyle={{ gap: 6 }}>
      {rows.map((r) => {
        const text = plain(r.text);
        return (
          <View key={r.n} style={{ gap: 2, paddingVertical: 4 }}>
            <View testID={`finish-row-${r.n}`} accessible accessibilityLabel={`${WORD[r.state]}: ${text}`} style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
              <View testID="finish-icon" style={{ paddingTop: 2 }}>
                <Icon name={ICON[r.state]} size={16} color={tone(r.state)} />
              </View>
              <Txt variant="callout" weight={500} {...(collapsible ? {} : { numberOfLines: 2 })} style={{ flex: 1 }}>
                {text}
              </Txt>
              <View style={{ height: 20, paddingHorizontal: 7, borderRadius: 10, justifyContent: "center", backgroundColor: tint(r.state) }}>
                <Txt variant="micro" color={r.state === "unchecked" ? t.c.ink2 : tone(r.state)} numberOfLines={1}>
                  {WORD[r.state]}
                </Txt>
              </View>
            </View>
            {r.note ? (
              <Txt testID="finish-note" variant="caption" tone="ink3" numberOfLines={2} style={{ marginLeft: 26 }}>
                <Txt variant="caption" tone="ink3">
                  {taskFill(TASK_COPY.finish.noteBy, { name: byName })}
                </Txt>
                {` ${plain(r.note)}`}
              </Txt>
            ) : null}
          </View>
        );
      })}
      </ScrollView>
      <Txt variant="caption" tone="ink3">
        {taskFill(any ? TASK_COPY.finish.checkedBy : TASK_COPY.finish.notChecked, { name: byName })}
      </Txt>
    </View>
  );
}
