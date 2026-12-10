// Ownership: the hero's figures: the first key figure large in the display face with its qualifier and label on one
// baseline, then up to three fact chips (30 high, outlined, not buttons). A figure is here because the lead wrote it.
import type { Amount } from "@parley/core";
import { amountLine, figureLabel } from "./reportModel";

export type BandFigure = { label: string; lead?: string | undefined; amount: Amount; note?: string | undefined };

export function HeadlineFigure({ figure }: { figure: BandFigure }) {
  const { amount } = figure;
  return (
    <div className="rd-hfig" role="group" aria-label={figureLabel(figure)}>
      {figure.lead ? <span className="rd-hfig-q">{figure.lead}</span> : null}
      {amount.qualifier ? <span className="rd-hfig-q">{amount.qualifier}</span> : null}
      <span className="rd-hfig-v">{amount.figure}</span>
      {amount.unit || figure.note ? <span className="rd-hfig-q">{[amount.unit, figure.note].filter(Boolean).join(" ")}</span> : null}
      <span className="rd-hfig-l">{figure.label}</span>
    </div>
  );
}

export function FactChips({ figures }: { figures: readonly BandFigure[] }) {
  if (figures.length === 0) return null;
  return (
    <div className="rd-chips">
      {figures.map((f, i) => (
        <span key={i} className="rd-chip" aria-label={figureLabel(f)}>
          <small>{f.label}</small>
          {amountLine(f.amount, { lead: f.lead, note: f.note })}
        </span>
      ))}
    </div>
  );
}

/** The first figure is the headline, the next three are chips; more than four never reach the hero (they stay in As written). */
export function FigureBand({ figures }: { figures: readonly BandFigure[] }) {
  const [head, ...rest] = figures.slice(0, 4);
  if (!head) return null;
  return (
    <>
      <HeadlineFigure figure={head} />
      <FactChips figures={rest.slice(0, 3)} />
    </>
  );
}
