// Ownership: the miniature of a map, board or list, drawn from the stored shape
// (`playground.list` `thumb.live`: at most 24 nodes, parents first). `artifacts.saveThumb` refuses live kinds, so there is no image to
// save: the shape is the thumbnail. Map: its real tidy tree. Board: up to three columns of up to three chips. List: its first rows.
// Node text is agent text, drawn plain and clipped; new nodes carry the author's 2 px line.
import type { LiveShape, LiveShapeNode } from "@parley/core";
import { useMemo } from "react";
import { Dot } from "../../ui/Dot";
import { plain, type LiveKindName } from "./liveModel";

type Placed = { n: LiveShapeNode; x: number; y: number; w: number };

/** A tidy left-to-right tree for the stored shape: leaves take rows in turn, a parent sits at the middle of its children. */
export function shapeTree(nodes: readonly LiveShapeNode[]): { placed: Placed[]; edges: Array<[number, number]>; width: number; height: number } {
  const kids = new Map<number, number[]>();
  nodes.forEach((n, i) => {
    const list = kids.get(n.parent) ?? [];
    list.push(i);
    kids.set(n.parent, list);
  });
  const y = new Array<number>(nodes.length).fill(0);
  let row = 0;
  const place = (i: number): number => {
    const c = kids.get(i) ?? [];
    if (c.length === 0) {
      y[i] = row;
      row += 1;
    } else {
      const ys = c.map(place);
      y[i] = (ys[0]! + ys[ys.length - 1]!) / 2;
    }
    return y[i]!;
  };
  for (const t of kids.get(-1) ?? []) place(t);
  const colW = 70;
  const nodeW = 58;
  const rowH = 14;
  const placed: Placed[] = nodes.map((n, i) => ({ n, x: (n.depth - 1) * colW + 4, y: y[i]! * rowH + 4, w: nodeW }));
  const edges: Array<[number, number]> = [];
  nodes.forEach((n, i) => {
    if (n.parent >= 0) edges.push([n.parent, i]);
  });
  const depth = Math.max(1, ...nodes.map((n) => n.depth));
  return { placed, edges, width: depth * colW, height: Math.max(1, row) * rowH + 6 };
}

function MapShape({ shape }: { shape: LiveShape }) {
  const t = useMemo(() => shapeTree(shape.nodes), [shape]);
  return (
    <svg className="lv-mini-map" viewBox={`0 0 ${t.width} ${t.height}`} preserveAspectRatio="xMinYMid meet" aria-hidden="true">
      {t.edges.map(([a, b]) => {
        const p = t.placed[a]!;
        const c = t.placed[b]!;
        const x1 = p.x + p.w;
        const y1 = p.y + 5;
        const x2 = c.x;
        const y2 = c.y + 5;
        const mx = (x1 + x2) / 2;
        return <path key={`${a}-${b}`} d={`M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`} />;
      })}
      {t.placed.map((p, i) => (
        <g key={i} className={`hue-${p.n.author === "owner" ? "host" : p.n.author} ${p.n.unseen ? "is-new" : ""} ${p.n.author === "owner" ? "is-mine" : ""}`}>
          <rect x={p.x} y={p.y} width={p.w} height={10} rx={3} />
          {p.n.author === "owner" ? null : <circle cx={p.x + 5} cy={p.y + 5} r={1.8} />}
        </g>
      ))}
    </svg>
  );
}

function BoardShape({ shape }: { shape: LiveShape }) {
  const cols = shape.nodes.map((n, i) => ({ n, i })).filter((x) => x.n.depth === 1).slice(0, 3);
  return (
    <div className="board-mini lv-mini-board" aria-hidden="true">
      {cols.map(({ n, i }) => (
        <div key={i} className="board-mini-col">
          <h6>
            <span>{plain(n.text)}</span>
          </h6>
          {shape.nodes
            .filter((c) => c.parent === i)
            .slice(0, 3)
            .map((c, j) => (
              <p key={j} className={`board-chip hue-${c.author === "owner" ? "host" : c.author} ${c.unseen ? "is-new" : ""}`}>
                {c.author === "owner" ? null : <Dot handle={c.author} small />}
                <span>{plain(c.text)}</span>
              </p>
            ))}
        </div>
      ))}
    </div>
  );
}

function ListShape({ shape }: { shape: LiveShape }) {
  const rows = shape.nodes.slice(0, 5);
  return (
    <ul className="list-mini lv-mini-list" aria-hidden="true">
      {rows.map((n, i) => (
        <li key={i} className={`hue-${n.author === "owner" ? "host" : n.author} ${n.done ? "is-done" : ""} ${n.unseen ? "is-new" : ""} ${n.done === undefined ? "is-head" : ""}`}>
          {n.done === undefined ? null : <span className="lv-mini-box" data-done={n.done} />}
          <span>{plain(n.text)}</span>
        </li>
      ))}
    </ul>
  );
}

export function LiveThumb({ kind, shape }: { kind: LiveKindName; shape: LiveShape | null | undefined }) {
  if (!shape || shape.nodes.length === 0) {
    return (
      <span className="lv-mini-empty" aria-hidden="true">
        {shape ? "Nothing here yet" : ""}
      </span>
    );
  }
  return kind === "map" ? <MapShape shape={shape} /> : kind === "board" ? <BoardShape shape={shape} /> : <ListShape shape={shape} />;
}

/** "12 cards in 4 columns", "9 rows", "14 thoughts": the totals under a live thumbnail. */
export function shapeTotals(kind: LiveKindName, shape: LiveShape | null | undefined): string {
  if (!shape) return "";
  const items = shape.items;
  if (kind === "board") return `${items} ${items === 1 ? "card" : "cards"} in ${shape.containers} ${shape.containers === 1 ? "column" : "columns"}`;
  if (kind === "list") return `${items} ${items === 1 ? "row" : "rows"}`;
  return `${items} ${items === 1 ? "thought" : "thoughts"}`;
}
