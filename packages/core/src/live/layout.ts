/**
 * Ownership: Tidy-tree layout for a live map, left to right (`packages/core/src/live/layout.ts`).
 * The app lays out the tree; the owner shapes it, never positions it. Loose nodes are not
 * laid out (they sit in the tray).
 *
 * Method: depth columns (x is the column's left edge; each column is as wide as its widest box) and
 * contiguous vertical bands (a subtree owns a band as tall as the larger of its own box and its
 * children's bands stacked with a gap; a parent is centred on its children, clamped inside its band).
 * Bands of different subtrees never intersect and columns never intersect, so no two boxes overlap.
 */

import type { LiveDoc, LiveNode } from "./schema";
import { indexLiveDoc, liveChildren, type LiveTreeIndex } from "./tree";

export type LiveLayoutSize = { width: number; height: number };

export type LiveLayoutOptions = {
  /** Branches shown closed: their children are hidden and counted ("+4"). */
  collapsed?: Iterable<string>;
  /** Box size for a node; defaults to `estimateLiveNodeSize`. Depth 1 is a branch. */
  measure?: (node: LiveNode, depth: number) => LiveLayoutSize;
  /** The root sheet (the title). Null lays out the top level with no root box. */
  root?: LiveLayoutSize | null;
  /** Gap between depth columns. */
  gapX?: number;
  /** Gap between sibling bands. */
  gapY?: number;
};

export type LiveLayoutBox = {
  /** Null for the root sheet. */
  id: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  depth: number;
  /** Descendants hidden by a collapse ("+4"); 0 otherwise. */
  hiddenCount: number;
};

/** A single cubic from the parent's right edge to the child's left edge. */
export type LiveLayoutEdge = {
  from: string | null;
  to: string;
  x1: number;
  y1: number;
  c1x: number;
  c1y: number;
  c2x: number;
  c2y: number;
  x2: number;
  y2: number;
  /** SVG path data for the same curve. */
  path: string;
};

export type LiveLayout = { boxes: LiveLayoutBox[]; edges: LiveLayoutEdge[]; width: number; height: number };

/** One line up to 260 px on the Mac canvas, then two. */
const MAX_LINE_PX = 260;

/**
 * Size estimate when the client cannot measure: Newsreader at 15.5 (branches, 36 high) or 14.5
 * (leaves, 32 high), about 0.49 em per character, 12 px side padding, 17 px for an agent's mark.
 */
export function estimateLiveNodeSize(node: LiveNode, depth: number): LiveLayoutSize {
  const branch = depth <= 1;
  const charPx = (branch ? 15.5 : 14.5) * 0.49;
  const textPx = node.text.length * charPx;
  const mark = node.author === "owner" ? 0 : 17;
  const lines = textPx > MAX_LINE_PX ? 2 : 1;
  const width = Math.ceil(Math.min(textPx, MAX_LINE_PX) + 24 + mark);
  const height = (branch ? 36 : 32) + (lines - 1) * (branch ? 20 : 18);
  return { width, height };
}

const ROOT_DEFAULT: LiveLayoutSize = { width: 200, height: 44 };

type Placed = { node: LiveNode | null; depth: number; size: LiveLayoutSize; kids: Placed[]; band: number; hidden: number };

function countBelow(index: LiveTreeIndex, id: string): number {
  let n = 0;
  const stack = [...liveChildren(index, id)];
  while (stack.length > 0) {
    const c = stack.pop()!;
    n += 1;
    stack.push(...liveChildren(index, c.id));
  }
  return n;
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

/** Lays out a live doc's tree. Works for any kind; the map is the one drawn as a tree. */
export function liveLayout(doc: Pick<LiveDoc, "nodes" | "loose">, options: LiveLayoutOptions = {}): LiveLayout {
  const index = indexLiveDoc(doc);
  const collapsed = new Set(options.collapsed ?? []);
  const measure = options.measure ?? estimateLiveNodeSize;
  const gapX = options.gapX ?? 48;
  const gapY = options.gapY ?? 10;
  const rootSize = options.root === undefined ? ROOT_DEFAULT : options.root;
  const colWidth: number[] = [];

  const build = (node: LiveNode | null, depth: number, guard: Set<string>): Placed => {
    const size = node ? measure(node, depth) : rootSize ?? { width: 0, height: 0 };
    colWidth[depth] = Math.max(colWidth[depth] ?? 0, size.width);
    const id = node ? node.id : null;
    const closed = id !== null && collapsed.has(id);
    const kids: Placed[] = [];
    if (!closed) {
      for (const c of liveChildren(index, id)) {
        if (guard.has(c.id)) continue;
        guard.add(c.id);
        kids.push(build(c, depth + 1, guard));
      }
    }
    const kidsBand = kids.reduce((s, k) => s + k.band, 0) + Math.max(0, kids.length - 1) * gapY;
    return { node, depth, size, kids, band: Math.max(size.height, kidsBand), hidden: closed && id !== null ? countBelow(index, id) : 0 };
  };

  const hasRoot = rootSize !== null;
  const top = build(null, 0, new Set());
  if (!hasRoot) colWidth[0] = 0;
  const colX: number[] = [];
  let x = 0;
  for (let d = 0; d < colWidth.length; d += 1) {
    colX[d] = x;
    const w = colWidth[d] ?? 0;
    x += w > 0 ? w + gapX : 0;
  }

  const boxes: LiveLayoutBox[] = [];
  const edges: LiveLayoutEdge[] = [];
  const centre = new Map<Placed, number>();

  const place = (p: Placed, bandTop: number): LiveLayoutBox | null => {
    const kidsBand = p.kids.reduce((s, k) => s + k.band, 0) + Math.max(0, p.kids.length - 1) * gapY;
    let y = bandTop + (p.band - kidsBand) / 2;
    const kidBoxes: Array<LiveLayoutBox | null> = [];
    for (const k of p.kids) {
      kidBoxes.push(place(k, y));
      y += k.band + gapY;
    }
    let cy: number;
    if (p.kids.length > 0) {
      const first = centre.get(p.kids[0]!)!;
      const last = centre.get(p.kids[p.kids.length - 1]!)!;
      cy = (first + last) / 2;
    } else cy = bandTop + p.band / 2;
    let boxY = cy - p.size.height / 2;
    boxY = Math.min(Math.max(boxY, bandTop), bandTop + p.band - p.size.height);
    centre.set(p, boxY + p.size.height / 2);
    const drawn = p.node !== null || hasRoot;
    const box: LiveLayoutBox | null = drawn
      ? { id: p.node ? p.node.id : null, x: colX[p.depth] ?? 0, y: boxY, width: p.size.width, height: p.size.height, depth: p.depth, hiddenCount: p.hidden }
      : null;
    if (box) boxes.push(box);
    p.kids.forEach((k, i) => {
      const kb = kidBoxes[i];
      if (!box || !kb || !k.node) return;
      const x1 = box.x + box.width;
      const y1 = box.y + box.height / 2;
      const x2 = kb.x;
      const y2 = kb.y + kb.height / 2;
      const dx = (x2 - x1) / 2;
      edges.push({
        from: box.id,
        to: k.node.id,
        x1,
        y1,
        c1x: x1 + dx,
        c1y: y1,
        c2x: x2 - dx,
        c2y: y2,
        x2,
        y2,
        path: `M${fmt(x1)} ${fmt(y1)}C${fmt(x1 + dx)} ${fmt(y1)} ${fmt(x2 - dx)} ${fmt(y2)} ${fmt(x2)} ${fmt(y2)}`,
      });
    });
    return box;
  };
  place(top, 0);

  let width = 0;
  for (const b of boxes) width = Math.max(width, b.x + b.width);
  return { boxes, edges, width, height: top.band };
}

/** True when two boxes overlap (touching edges do not count). Exported for tests and clients. */
export function liveBoxesOverlap(a: LiveLayoutBox, b: LiveLayoutBox): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}
