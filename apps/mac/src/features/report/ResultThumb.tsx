// Ownership: the card's page thumbnail: a real miniature of the reader's first screen, drawn by the same parts
// (the hero, the figure band, a section head and a tile) from `tasks.card`'s `resultPreview` — never the result text, never an image.
// It always ends on a whole element: the hero whole, or with no lede and no figures the first section's heading and first tile.
// No chips and no buttons are drawn in it; the whole thumbnail is one target that opens the reader.
import type { Preview } from "@parley/core";
import { ReportHero, type ByLine } from "./ReportView";

export function ResultThumb({ preview, by, status, fallbackTitle, onOpen, label }: { preview: Preview; by: ByLine; status: string; fallbackTitle: string; onOpen: () => void; label: string }) {
  const bare = !preview.lede && preview.figures.length === 0;
  const first = bare ? preview.first : undefined;
  return (
    <button type="button" className="rt-thumb" onClick={onOpen} aria-label={label}>
      <div className="rt-mini rd rd-narrow" aria-hidden="true">
        <ReportHero by={by} status={status} title={preview.title ?? fallbackTitle} lede={preview.lede} figures={preview.figures} mini />
        {first ? (
          <div className="rd-body">
            <section className="rd-sec">
              <h2>{first.heading}</h2>
              {first.point.label ? (
                <ul className="rd-tiles">
                  <li className="rd-tile">
                    <span className="rd-tile-n">1</span>
                    <h3>{first.point.label}</h3>
                    <p>{first.point.text.charAt(0).toUpperCase() + first.point.text.slice(1)}</p>
                  </li>
                </ul>
              ) : (
                <p className="rd-para">{first.point.text}</p>
              )}
            </section>
          </div>
        ) : null}
      </div>
    </button>
  );
}

/** The loading state: the hero surface with two skeleton bars. */
export function ResultThumbLoading() {
  return (
    <div className="rt-thumb rt-skel" aria-hidden="true">
      <i />
      <i />
    </div>
  );
}
