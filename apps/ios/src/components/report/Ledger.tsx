// Ownership: The ledger: one outlined tile holding the rows (12 padding, a hairline between, the label in `body` 500
// at the left, the amount tabular at the right, the note in `label` ink 3 on a second line, an en dash in ink 4 when there is no
// amount), and the Pick callout: the first total row leaves the tile and becomes the highlighted card under it (surface 2, radius 12,
// no outline, the label in `bodyStrong`, the amount in the serif 30/34). Nothing is added up here: the lead wrote the total.
import type { RBlock } from "@parley/core";
import { View } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { radius } from "../../theme/theme";
import { Txt } from "../ui/Txt";
import { AmountLine, PickAmount } from "./FigureBand";

type LedgerBlock = Extract<RBlock, { type: "ledger" }>;
type Row = LedgerBlock["rows"][number];

export function Ledger({ block }: { block: LedgerBlock }) {
  const t = useTheme();
  const pickAt = block.rows.findIndex((r) => r.total && r.amount);
  const pick = pickAt >= 0 ? block.rows[pickAt]! : null;
  const rows = block.rows.filter((_, i) => i !== pickAt);
  const noteOf = (r: Row) => [r.lead, r.note].filter(Boolean).join(" · ");
  return (
    <View testID="ledger" style={{ gap: 10 }}>
      {rows.length ? (
        <View style={{ borderRadius: radius.card, borderWidth: 1, borderColor: t.c.line2, paddingVertical: 4, paddingHorizontal: 16 }}>
          {rows.map((r, i) => (
            <View key={i} testID="ledger-row" style={{ paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderTopColor: t.c.hairline, gap: 2 }}>
              <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
                <Txt variant="body" weight={500} style={{ flexShrink: 1 }}>{r.label}</Txt>
                {r.amount ? <AmountLine amount={r.amount} /> : <Txt variant="body" tone="ink4" accessibilityLabel="no amount">–</Txt>}
              </View>
              {noteOf(r) ? <Txt variant="label" tone="ink3">{noteOf(r)}</Txt> : null}
            </View>
          ))}
        </View>
      ) : null}
      {pick ? (
        <View testID="pick" style={{ borderRadius: radius.card, backgroundColor: t.c.s2, paddingVertical: 14, paddingHorizontal: 16, flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
          <View style={{ flexShrink: 1 }}>
            <Txt variant="bodyStrong">{pick.label}</Txt>
            {noteOf(pick) ? <Txt variant="label" tone="ink3">{noteOf(pick)}</Txt> : null}
          </View>
          <PickAmount amount={pick.amount!} />
        </View>
      ) : null}
    </View>
  );
}
