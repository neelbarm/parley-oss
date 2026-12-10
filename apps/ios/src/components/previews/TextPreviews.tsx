// Ownership: Previews drawn from a card's own text (DESIGN-V4 §9.6a): CSV mini table (4 × 4, caps header, hairlines,
// "+ 38 rows"), code/JSON first 6 lines in a code sheet, a note's first 3 lines. Agent text is only ever text here.
import type { ArtifactKind } from "@parley/core";
import { View } from "react-native";
import { codeLines, csvMiniTable, markdownLede } from "../../room/artifactPreview";
import { useTheme } from "../../theme/ThemeProvider";
import { Txt } from "../ui/Txt";

export function CsvPreview({ content }: { content: string }) {
  const t = useTheme();
  const table = csvMiniTable(content);
  if (!table.header.length) return null;
  // Columns share the width by what they hold (caps headers run wider), so short columns don't squeeze long ones.
  const weights = table.header.map((h, i) => Math.max(3, h.length * 1.15, ...table.rows.map((r) => (r[i] ?? "").length)));
  const cell = (text: string, i: number, head: boolean) => (
    <Txt
      key={i}
      variant={head ? "caption" : "callout"}
      weight={head || i === 0 ? 500 : undefined}
      tone={head ? "ink3" : i === 0 ? "ink1" : "body"}
      numberOfLines={1}
      tabularNums={!head}
      style={{ flexGrow: weights[i] ?? 1, flexShrink: 1, flexBasis: 0, minWidth: 0 }}
    >
      {text}
    </Txt>
  );
  return (
    <View testID="preview-csv" style={{ padding: 12 }}>
      <View style={{ flexDirection: "row", gap: 10, paddingBottom: 6 }}>{table.header.map((h, i) => cell(h, i, true))}</View>
      {table.rows.map((r, ri) => (
        <View key={ri} style={{ flexDirection: "row", gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: t.c.hairline }}>
          {r.map((c, i) => cell(c, i, false))}
        </View>
      ))}
      {table.more ? (
        <Txt variant="caption" tone="ink3" style={{ paddingTop: 8, borderTopWidth: 1, borderTopColor: t.c.hairline }}>
          {`+ ${table.more} ${table.more === 1 ? "row" : "rows"}`}
        </Txt>
      ) : null}
    </View>
  );
}

/** Single-line text collapses leading spaces on the web; non-breaking spaces keep a code line's indent. */
export function keepIndent(line: string): string {
  return line.replace(/^ +/, (m) => "\u00a0".repeat(m.length));
}

export function CodePreview({ kind, content }: { kind: ArtifactKind; content: string }) {
  const t = useTheme();
  const lines = codeLines(kind, content);
  if (!lines.length) return null;
  return (
    <View testID="preview-code" accessibilityLabel={lines.join("\n")} style={{ paddingVertical: 8 }}>
      {lines.map((l, i) => (
        <View key={i} style={{ flexDirection: "row", minHeight: 20 }}>
          <Txt variant="code" tone="ink3" tabularNums style={{ width: 34, paddingRight: 12, textAlign: "right" }}>
            {i + 1}
          </Txt>
          <Txt variant="code" color={t.c.code.dim} numberOfLines={1} style={{ flex: 1, paddingRight: 12 }}>
            {keepIndent(l) || "\u00a0"}
          </Txt>
        </View>
      ))}
    </View>
  );
}

export function MarkdownPreview({ content, title }: { content: string; title?: string }) {
  const lines = markdownLede(content, 3, title);
  if (!lines.length) return null;
  return (
    <Txt testID="preview-markdown" variant="callout" tone="ink2" numberOfLines={3}>
      {lines.join("\n")}
    </Txt>
  );
}
