// Ownership: The hero's numbers: the headline figure (the first key figure: qualifier in `lede` ink 2, the value in the
// serif with lining tabular numerals, the label in `label` ink 3, all on one baseline) and, from v7,
// the stat grid in place of the chips: up to three cells, each a label (11 Inter 500, ink 3, sentence case) over a value (20 Inter
// 600, tabular), two to a row, one outer 1 px line and no inner borders. Cells are facts, not buttons. Also the amount as it reads in a ledger row and in the Pick callout.
import type { Amount, Figure } from "@parley/core";
import { useState } from "react";
import { useWindowDimensions, View, type LayoutChangeEvent } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { radius } from "../../theme/theme";
import { Txt } from "../ui/Txt";
import { amountText, lining, serif, spokenAmount } from "./serif";

export type BandFigure = Pick<Figure, "label" | "amount" | "note">;

export function HeadlineFigure({ figure, size = 46 }: { figure: BandFigure; size?: number }) {
  const a = figure.amount;
  const after = [a.unit, figure.note].filter(Boolean).join(", ");
  return (
    <View testID="headline-figure" accessible accessibilityLabel={`${figure.label}, ${spokenAmount(a)}${figure.note ? `, ${figure.note}` : ""}`} style={{ flexDirection: "row", alignItems: "baseline", flexWrap: "wrap", columnGap: 10, rowGap: 2 }}>
      {a.qualifier ? <Txt variant="lede" tone="ink2" importantForAccessibility="no">{a.qualifier}</Txt> : null}
      <Txt importantForAccessibility="no" style={[serif(size, size + 2, -1), lining, { flexShrink: 0 }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
        {a.figure}
      </Txt>
      <Txt variant="label" tone="ink3" importantForAccessibility="no">{after ? `${figure.label}, ${after}` : figure.label}</Txt>
    </View>
  );
}

/** v7 fix round: a value over about 12 characters steps down from 20 to 16 px; one that still will not sit on one line in half the grid
 * takes the whole row. The grid's own width is measured; the text width is estimated (Inter 600 runs about 0.58 em a glyph), and the
 * value may shrink to 75% to fit rather than ever be cut with "…". */
const STAT_SHORT = 12;
const statSize = (v: string) => (v.length > STAT_SHORT ? 16 : 20);
const statFits = (v: string, room: number) => v.length * statSize(v) * 0.58 <= room;

export function FactChips({ figures }: { figures: BandFigure[] }) {
  const t = useTheme();
  const { width } = useWindowDimensions();
  // Before the first layout, the window less the hero's 16 px gutters; then the grid's measured width.
  const [gridW, setGridW] = useState(() => width - 32);
  if (!figures.length) return null;
  const shown = figures.slice(0, 3);
  // Half the grid, less its 1 px edge and each cell's 14 px sides.
  const half = (gridW - 2) / 2 - 28;
  return (
    <View testID="stat-grid" onLayout={(e: LayoutChangeEvent) => { const w = Math.round(e.nativeEvent.layout.width); setGridW((p) => (p === w ? p : w)); }} style={{ flexDirection: "row", flexWrap: "wrap", borderWidth: 1, borderColor: t.c.line2, borderRadius: radius.card, paddingVertical: 4, backgroundColor: t.isDark ? "rgba(255, 255, 255, 0.02)" : t.c.ground }}>
      {shown.map((f, i) => {
        const value = amountText(f.amount);
        const full = shown.length === 1 || !statFits(value, half);
        const px = statSize(value);
        return (
          <View
            key={i}
            testID="fact-chip"
            accessible
            accessibilityLabel={`${f.label}, ${spokenAmount(f.amount)}${f.note ? `, ${f.note}` : ""}`}
            style={{ width: full ? "100%" : "50%", paddingHorizontal: 14, paddingVertical: 10, gap: 3 }}
          >
            <Txt variant="micro" tone="ink3" importantForAccessibility="no" numberOfLines={1}>
              {f.label}
            </Txt>
            <Txt variant="title" tabularNums importantForAccessibility="no" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={{ fontSize: px, lineHeight: px + 5, letterSpacing: px === 20 ? -0.4 : -0.24 }}>
              {value}
            </Txt>
            {f.note ? (
              // The unit or span under the value (C: the value stays one short line).
              <Txt variant="caption" tone="ink3" importantForAccessibility="no" numberOfLines={1}>
                {f.note}
              </Txt>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

/** An amount at the right of a ledger row: qualifier and unit in ink 2, the figure in ink 1, one line (Dynamic Type keeps it whole). */
export function AmountLine({ amount, size = "body" }: { amount: Amount; size?: "body" }) {
  return (
    <Txt variant={size} tone="ink2" tabularNums numberOfLines={1} accessibilityLabel={spokenAmount(amount)} style={{ textAlign: "right", flexShrink: 0 }}>
      {amount.qualifier ? <Txt variant="callout" tone="ink2">{`${amount.qualifier} `}</Txt> : null}
      <Txt variant={size} tone="ink1" tabularNums>{amount.figure}</Txt>
      {amount.unit ? <Txt variant="callout" tone="ink2">{` ${amount.unit}`}</Txt> : null}
    </Txt>
  );
}

/** The Pick amount: serif 30/34 with the qualifier small before it. */
export function PickAmount({ amount }: { amount: Amount }) {
  return (
    <View accessible accessibilityLabel={spokenAmount(amount)} style={{ flexDirection: "row", alignItems: "baseline", gap: 6, flexShrink: 0 }}>
      {amount.qualifier ? <Txt variant="label" tone="ink2" importantForAccessibility="no">{amount.qualifier}</Txt> : null}
      <Txt importantForAccessibility="no" style={[serif(30, 34, -0.5), lining]} numberOfLines={1}>{amount.figure}</Txt>
      {amount.unit ? <Txt variant="label" tone="ink2" importantForAccessibility="no">{amount.unit}</Txt> : null}
    </View>
  );
}
