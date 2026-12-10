// Ownership: Points: a point with a lead-in label is a tile (a `line.strong` outline, radius 12, no fill, no shadow,
// 14/16 padding: the number in `caption` ink 3, the label in the serif 20/24, the rest in `body`); points with no label stay a numbered
// list in `read`. A tile has no header row, no button, no chevron and no pressed state.
import type { RBlock } from "@parley/core";
import { View } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { radius } from "../../theme/theme";
import { Txt } from "../ui/Txt";
import { SpanText } from "./Spans";
import { serif } from "./serif";

type PointsBlock = Extract<RBlock, { type: "points" }>;

export function Tile({ number, label, children }: { number?: string; label: string; children?: React.ReactNode }) {
  const t = useTheme();
  return (
    <View testID="tile" style={{ borderRadius: radius.card, borderWidth: 1, borderColor: t.c.line2, paddingTop: 14, paddingBottom: 16, paddingHorizontal: 16 }}>
      {number ? <Txt variant="caption" tone="ink3" tabularNums>{number}</Txt> : null}
      <Txt accessibilityRole="header" style={[serif(20, 24, -0.2), { color: t.c.ink1, marginTop: 2 }]}>{label}</Txt>
      {children}
    </View>
  );
}

export function Points({ block }: { block: PointsBlock }) {
  const t = useTheme();
  const tiles = block.items.every((i) => i.label !== undefined);
  if (tiles) {
    return (
      <View style={{ gap: 10 }}>
        {block.items.map((it, i) => (
          <Tile key={i} label={it.label!} {...(block.ordered ? { number: String(i + 1) } : {})}>
            <SpanText spans={it.spans} capital style={{ marginTop: 4 }} />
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
