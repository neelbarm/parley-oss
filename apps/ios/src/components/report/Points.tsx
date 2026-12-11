// Ownership: Points (v7): points with a lead-in label are numbered table rows inside
// one outer 1 px line — the ordinal in JetBrains Mono ink 4 ("01"), the label in the serif 18/24, the rest in `callout` ink 2 under it, a
// 1 px line between rows, every point shown. Points with no label stay a numbered list in `read`. A row has no button and no pressed state.
import type { RBlock } from "@parley/core";
import { View } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { radius } from "../../theme/theme";
import { Txt } from "../ui/Txt";
import { SpanText } from "./Spans";
import { serif } from "./serif";

type PointsBlock = Extract<RBlock, { type: "points" }>;

export function Tile({ number, label, children, first }: { number?: string; label: string; children?: React.ReactNode; first?: boolean }) {
  const t = useTheme();
  return (
    <View testID="tile" style={{ flexDirection: "row", gap: 12, paddingVertical: 13, paddingHorizontal: 14, borderTopWidth: first ? 0 : 1, borderTopColor: t.c.hairline }}>
      {number ? (
        <Txt variant="code" tone="ink4" tabularNums style={{ width: 20, fontSize: 12, lineHeight: 24 }} importantForAccessibility="no">
          {number.padStart(2, "0")}
        </Txt>
      ) : null}
      <View style={{ flex: 1 }}>
        <Txt accessibilityRole="header" style={[serif(18, 24, -0.15), { color: t.c.ink1 }]}>{label}</Txt>
        {children}
      </View>
    </View>
  );
}

export function Points({ block }: { block: PointsBlock }) {
  const t = useTheme();
  const tiles = block.items.every((i) => i.label !== undefined);
  if (tiles) {
    return (
      <View style={{ borderWidth: 1, borderColor: t.c.line2, borderRadius: radius.card, overflow: "hidden", backgroundColor: t.c.s1 }}>
        {block.items.map((it, i) => (
          <Tile key={i} first={i === 0} label={it.label!} {...(block.ordered ? { number: String(i + 1) } : {})}>
            <SpanText spans={it.spans} capital variant="callout" style={{ marginTop: 2, color: t.c.inkBody }} />
          </Tile>
        ))}
      </View>
    );
  }
  return (
    <View style={{ gap: 10 }}>
      {block.items.map((it, i) => (
        <View key={i} style={{ flexDirection: "row", gap: 10 }}>
          <Txt variant="read" tone="ink3" tabularNums style={{ width: block.ordered ? 22 : 12 }}>{block.ordered ? `${i + 1}.` : "•"}</Txt>
          <Txt variant="read" tone="body" style={{ flex: 1, color: t.c.inkBody }}>
            {it.label ? <Txt variant="read" weight={600} tone="ink1">{`${it.label}. `}</Txt> : null}
            <SpanText spans={it.spans} variant="read" capital={Boolean(it.label)} />
          </Txt>
        </View>
      ))}
    </View>
  );
}
