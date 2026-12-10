// Ownership: The hero's numbers: the headline figure (the first key figure: qualifier in `lede` ink 2, the value in the
// serif at 46/48 with lining tabular numerals, the label in `label` ink 3, all on one baseline) and up to three fact chips (30 high,
// radius 8, a `line.strong` outline, no fill, not buttons). Also the amount as it reads in a ledger row and in the Pick callout.
import type { Amount, Figure } from "@parley/core";
import { View } from "react-native";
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

export function FactChips({ figures }: { figures: BandFigure[] }) {
  const t = useTheme();
  if (!figures.length) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {figures.slice(0, 3).map((f, i) => (
        <View
          key={i}
          testID="fact-chip"
          accessible
          accessibilityLabel={`${f.label}, ${spokenAmount(f.amount)}${f.note ? `, ${f.note}` : ""}`}
          style={{ flexDirection: "row", alignItems: "baseline", gap: 7, minHeight: 30, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.small, borderWidth: 1, borderColor: t.c.line2 }}
        >
          <Txt variant="caption" tone="ink3" importantForAccessibility="no">{f.label}</Txt>
          <Txt variant="label" tone="ink1" tabularNums importantForAccessibility="no">{[amountText(f.amount), f.note].filter(Boolean).join(" ")}</Txt>
        </View>
      ))}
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
