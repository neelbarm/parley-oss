// Ownership: the card for a map, board or list in the thread — header, the miniature drawn
// from the stored shape, a footer of totals and what is new, and the author dots. The title opens it in the main pane.
import { liveName } from "@parley/core";
import type { ArtifactSummary } from "../../data/types";
import type { IconName } from "../../ui/icons";
import { CardFooter, CardHeader } from "../artifacts/Card";
import { openArtifactWithTransition } from "../artifacts/openArtifact";
import { LiveThumb, shapeTotals } from "./LiveThumb";
import { KIND_TITLE, newCountWords, plain, type LiveKindName } from "./liveModel";
import { useLiveShelf } from "./useLiveObject";

const ICON: Record<LiveKindName, IconName> = { map: "network", board: "square-kanban", list: "list" };

export function LiveCard({ a }: { a: ArtifactSummary }) {
  const kind = a.kind as LiveKindName;
  const shapes = useLiveShelf();
  const entry = shapes[a.id];
  const open = () => openArtifactWithTransition(a.id);
  const shape = entry?.shape ?? null;
  const unseen = shape?.unseen ?? 0;
  // The server's count of what others changed since the owner opened it; the rings' count only when it sent none.
  const fresh = newCountWords(entry?.changesSinceSeen) ?? (unseen > 0 ? `${unseen} new` : "");
  const foot = [shapeTotals(kind, shape), fresh, entry && entry.openProposals > 0 ? `${entry.openProposals} ${entry.openProposals === 1 ? "suggestion waits" : "suggestions wait"}` : ""].filter(Boolean).join(", ");
  const dots = [...new Set((shape?.nodes ?? []).map((n) => n.author))].slice(0, 5);
  return (
    <div className={`c-card artifact-card live-card hue-${a.author}`} data-kind={a.kind} onClick={open} data-testid="live-card">
      <CardHeader
        icon={ICON[kind]}
        title={
          <button type="button" className="artifact-card-open" onClick={(e) => (e.stopPropagation(), open())} aria-label={`Open ${KIND_TITLE[kind].toLowerCase()} ${plain(a.title)}`}>
            <span className="artifact-title">{plain(a.title)}</span>
          </button>
        }
        meta={`${KIND_TITLE[kind]}, v${a.currentVersion}`}
      />
      <div className="c-body lv-card-body" aria-hidden="true">
        <LiveThumb kind={kind} shape={shape} />
      </div>
      <CardFooter dots={dots} dotsLabel={dots.map((d) => liveName(d)).join(", ")}>
        {foot || (entry?.lastChangeSummary ? plain(entry.lastChangeSummary) : "")}
      </CardFooter>
    </div>
  );
}
