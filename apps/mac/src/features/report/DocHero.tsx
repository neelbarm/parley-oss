// Ownership: the title-only hero a document opens under: the author's dot and name, the kind and place, the title in the
// display face; a table adds Parley's own row and column count as chips (Inter). The hero is dark in both themes and holds nothing loaded.
import { PARTICIPANT_DEFAULTS } from "@parley/core";
import { ReportHero } from "./ReportView";
import type { BandFigure } from "./FigureBand";

export function DocHero({ author, where, title, chips }: { author: string; where: string; title: string; chips?: readonly BandFigure[] }) {
  const name = (PARTICIPANT_DEFAULTS as Record<string, { displayName: string } | undefined>)[author]?.displayName ?? author;
  return (
    <div className="rd-doc rd-doc-hero" data-testid="doc-hero">
      <ReportHero by={{ handle: author, name }} status={where} title={title} figures={[]} {...(chips ? { chips } : {})} />
    </div>
  );
}
