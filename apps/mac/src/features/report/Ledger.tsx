// Ownership: a ledger: one outlined tile of rows (label at the left, amount tabular at the right, a note under), and
// the total row leaves it to become the Pick callout. A row with no amount shows an en dash in ink 4. Nothing here adds anything up.
import type { Amount, RBlock } from "@parley/core";

type LedgerBlock = Extract<RBlock, { type: "ledger" }>;
type Row = LedgerBlock["rows"][number];

function Amt({ amount, none }: { amount: Amount | undefined; none?: boolean }) {
  if (!amount) return <span className={`rd-amt ${none ? "is-none" : ""}`}>–</span>;
  return (
    <span className="rd-amt tabular">
      {amount.qualifier ? <span className="rd-amt-q">{amount.qualifier} </span> : null}
      {amount.figure}
      {amount.unit ? <span className="rd-amt-q"> {amount.unit}</span> : null}
    </span>
  );
}

export function Ledger({ block }: { block: LedgerBlock }) {
  // The last total row leaves the ledger as the callout (one per section at most); any earlier one stays a row.
  const totalAt = (() => {
    for (let i = block.rows.length - 1; i >= 0; i -= 1) if (block.rows[i]!.total) return i;
    return -1;
  })();
  const rows = block.rows.filter((_, i) => i !== totalAt);
  const total: Row | null = totalAt >= 0 ? block.rows[totalAt]! : null;
  return (
    <>
      {rows.length > 0 ? (
        <div className="rd-ledger">
          {rows.map((r, i) => (
            <div key={i} className="rd-row">
              <span className="rd-key">{r.label}</span>
              <Amt amount={r.amount} none />
              {r.lead || r.note ? <span className="rd-note">{[r.lead, r.note].filter(Boolean).join(" ")}</span> : null}
            </div>
          ))}
        </div>
      ) : null}
      {total ? (
        <div className="rd-pick">
          <span className="rd-pick-k">{total.label}</span>
          <span className="rd-pick-a tabular">
            {total.amount?.qualifier ? <span className="rd-amt-q">{total.amount.qualifier} </span> : null}
            {total.amount ? total.amount.figure : "–"}
            {total.amount?.unit ? <span className="rd-amt-q"> {total.amount.unit}</span> : null}
          </span>
          {total.lead || total.note ? <span className="rd-note">{[total.lead, total.note].filter(Boolean).join(" ")}</span> : null}
        </div>
      ) : null}
    </>
  );
}
