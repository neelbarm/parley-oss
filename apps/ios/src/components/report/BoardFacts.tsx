// Ownership: Parley's card under the end rule: unlike every tile above it, a surface 1 fill with elevation, the 36 px header
// with the Parley square, "From the board" and "Written by Parley", a row per step the board shows done (its number, the step, the owner's dot
// and name), what is left open, and the budget as one footer sentence. Inter only. Written from the board's rows, never from the lead's text.
import { TASK_COPY } from "@parley/core";
import { View } from "react-native";
import { type ResultSections, nameOf } from "../../room/taskWords";
import { useTheme } from "../../theme/ThemeProvider";
import { hueFor } from "../../theme/theme";
import { Card } from "../ui/Card";
import { Dot } from "../ui/Dot";
import { Txt } from "../ui/Txt";

export function BoardFacts({ sections, children }: { sections: ResultSections; children?: React.ReactNode }) {
  const t = useTheme();
  const rowStyle = { flexDirection: "row" as const, alignItems: "center" as const, gap: 12, paddingHorizontal: 12, paddingVertical: 11, borderTopWidth: 1, borderTopColor: t.c.hairline };
  return (
    <Card testID="board-facts" style={{ borderRadius: 12 }}>
      <View style={{ height: 36, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12 }}>
        <View style={{ width: 11, height: 11, borderRadius: 3, borderWidth: 1.5, borderColor: t.c.ink2 }} />
        <Txt variant="label" weight={600} style={{ flex: 1 }} accessibilityRole="header">{TASK_COPY.present.fromBoard}</Txt>
        <Txt variant="caption" tone="ink3">{TASK_COPY.present.writtenByParley}</Txt>
      </View>
      {sections.done.length === 0 ? (
        <View style={rowStyle}>
          <Txt variant="callout" tone="ink2">{TASK_COPY.result.noneDone}</Txt>
        </View>
      ) : null}
      {sections.done.map((d) => (
        <View key={d.step} testID={`board-row-${d.step}`} style={rowStyle}>
          <Txt variant="caption" tone="ink3" tabularNums style={{ width: 12 }}>{d.step}</Txt>
          <View style={{ flex: 1 }}>
            <Txt variant="body">{d.text}</Txt>
            {d.note ? <Txt variant="caption" tone="ink2">{`${nameOf(d.noteBy)}: ${d.note}`}</Txt> : null}
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            {d.owner && d.owner !== "owner" ? <Dot color={hueFor(t, d.owner)} px={7} /> : <Dot color={t.c.ink3} px={7} />}
            <Txt variant="label" tone="ink2">{d.owner ? nameOf(d.owner) : "Nobody"}</Txt>
          </View>
        </View>
      ))}
      {sections.open.length ? (
        <View style={rowStyle}>
          <Txt variant="caption" tone="ink3" style={{ width: 52 }}>Left open</Txt>
          <View style={{ flex: 1 }}>
            {sections.open.map((d) => (
              <Txt key={d.step} variant="callout">{`Step ${d.step}, ${d.text} (${d.state}).`}</Txt>
            ))}
          </View>
        </View>
      ) : null}
      <View style={rowStyle}>
        <Txt variant="caption" tone="ink3" testID="board-budget" style={{ flex: 1 }}>{sections.budget}</Txt>
      </View>
      {children}
    </Card>
  );
}
