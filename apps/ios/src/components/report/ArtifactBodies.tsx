// Ownership: The json and csv bodies of the artifact reader. json is never raw by default: lines of key (`label` ink 3) and
// value (`callout` ink 1) in one outlined tile, with "As written" showing the mono source. csv is the table, numbers right-aligned.
import { useState } from "react";
import { View } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { radius } from "../../theme/theme";
import { CodeBlock } from "../markdown/CodeBlock";
import { PressableScale } from "../ui/PressableScale";
import { Txt } from "../ui/Txt";
import { Table } from "../viewer/Blocks";
import { jsonLines, numericColumns } from "./artifactReader";

export function JsonBody({ source }: { source: string }) {
  const t = useTheme();
  const [written, setWritten] = useState(false);
  const lines = jsonLines(source);
  const pretty = (() => {
    try {
      return JSON.stringify(JSON.parse(source), null, 2);
    } catch {
      return source;
    }
  })();
  return (
    <View style={{ gap: 14 }}>
      {lines && lines.length ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Txt variant="caption" tone="ink3" style={{ flex: 1 }}>{written ? "The source, as written." : "Shown as lines of key and value."}</Txt>
          <PressableScale accessibilityRole="button" testID="json-as-written" accessibilityLabel={written ? "Arranged" : "As written"} onPress={() => setWritten((w) => !w)} minHit={44} visualSize={{ height: 20 }}>
            <Txt variant="label" tone="ink2" style={{ textDecorationLine: "underline", textDecorationColor: t.c.line2 }}>{written ? "Arranged" : "As written"}</Txt>
          </PressableScale>
        </View>
      ) : null}
      {written || !lines || !lines.length ? (
        <CodeBlock code={pretty} info="json" all />
      ) : (
        <View testID="json-lines" style={{ borderRadius: radius.card, borderWidth: 1, borderColor: t.c.line2, paddingVertical: 4, paddingHorizontal: 16 }}>
          {lines.map((l, i) => (
            <View key={i} style={{ paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderTopColor: t.c.hairline, gap: 2 }}>
              <Txt variant="label" tone="ink3">{l.key}</Txt>
              <Txt variant="callout" tone="ink1" selectable>{l.value}</Txt>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

export function CsvBody({ rows }: { rows: string[][] }) {
  const [head, ...rest] = rows;
  if (!head) return <Txt variant="body" tone="ink2">Empty table</Txt>;
  const body = rest.map((r) => head.map((_, i) => r[i] ?? ""));
  return <Table headers={head} rows={body} numeric={numericColumns(head, body)} />;
}
