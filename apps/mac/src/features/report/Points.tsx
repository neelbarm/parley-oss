// Ownership: a points list: each point with a lead-in label is an outlined tile (number, display label, body); points
// with no label stay a numbered list in `read`. A tile has no header row, no button and no pressed state: it is the lead's, flat.
import type { RBlock } from "@parley/core";
import { Spans } from "./Spans";

type PointsBlock = Extract<RBlock, { type: "points" }>;

export function Points({ block }: { block: PointsBlock }) {
  // Runs of labelled points become one tile grid; runs of unlabelled ones one list, in the order written.
  const runs: { labelled: boolean; items: { n: number; item: PointsBlock["items"][number] }[] }[] = [];
  block.items.forEach((item, i) => {
    const labelled = item.label !== undefined;
    const last = runs[runs.length - 1];
    if (last && last.labelled === labelled) last.items.push({ n: i + 1, item });
    else runs.push({ labelled, items: [{ n: i + 1, item }] });
  });
  return (
    <>
      {runs.map((run, r) =>
        run.labelled ? (
          <ul key={r} className="rd-tiles">
            {run.items.map(({ n, item }) => (
              <li key={n} className="rd-tile">
                {block.ordered ? <span className="rd-tile-n tabular">{n}</span> : null}
                <h3>{item.label}</h3>
                <p>
                  <Spans spans={item.spans} capital />
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <ListTag key={r} ordered={block.ordered} start={run.items[0]!.n}>
            {run.items.map(({ n, item }) => (
              <li key={n}>
                <Spans spans={item.spans} />
              </li>
            ))}
          </ListTag>
        ),
      )}
    </>
  );
}

function ListTag({ ordered, start, children }: { ordered: boolean; start: number; children: React.ReactNode }) {
  return ordered ? (
    <ol className="rd-plist" start={start}>
      {children}
    </ol>
  ) : (
    <ul className="rd-plist is-bullets">{children}</ul>
  );
}
