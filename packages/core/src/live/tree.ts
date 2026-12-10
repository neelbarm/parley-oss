/**
 * Ownership: Read-only tree helpers over a live object's flat node list (`packages/core/src/live/tree.ts`).
 * Loose nodes (listed in `doc.loose`, `parentId: null`) are never part of the tree.
 */

import type { LiveArtifactKind } from "../constants";
import { LIVE_CAPS, type LiveDoc, type LiveNode } from "./schema";

/** Sibling order: `order`, then `id` so equal orders still sort the same way everywhere. */
export function compareLiveSiblings(a: LiveNode, b: LiveNode): number {
  if (a.order !== b.order) return a.order < b.order ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** An indexed view of a doc: nodes by id, children by parent (sorted), loose ids. */
export type LiveTreeIndex = {
  readonly byId: ReadonlyMap<string, LiveNode>;
  /** Children of each parent id; key `null` holds the top level. Loose nodes are excluded. */
  readonly children: ReadonlyMap<string | null, readonly LiveNode[]>;
  readonly looseIds: ReadonlySet<string>;
  /** Loose nodes in tray order (the order of `doc.loose`). */
  readonly loose: readonly LiveNode[];
};

export function indexLiveDoc(doc: Pick<LiveDoc, "nodes" | "loose">): LiveTreeIndex {
  const byId = new Map<string, LiveNode>();
  for (const n of doc.nodes) byId.set(n.id, n);
  const looseIds = new Set(doc.loose.map((l) => l.nodeId));
  const children = new Map<string | null, LiveNode[]>();
  for (const n of doc.nodes) {
    if (looseIds.has(n.id)) continue;
    const list = children.get(n.parentId);
    if (list) list.push(n);
    else children.set(n.parentId, [n]);
  }
  for (const list of children.values()) list.sort(compareLiveSiblings);
  const loose: LiveNode[] = [];
  for (const l of doc.loose) {
    const n = byId.get(l.nodeId);
    if (n) loose.push(n);
  }
  return { byId, children, looseIds, loose };
}

export function liveChildren(index: LiveTreeIndex, parentId: string | null): readonly LiveNode[] {
  return index.children.get(parentId) ?? [];
}

/** Depth of a node: 1 at the top level. A loose node, or a node under one, counts from its loose root. */
export function liveDepth(index: LiveTreeIndex, id: string): number {
  let depth = 0;
  let cur: string | null = id;
  const seen = new Set<string>();
  while (cur !== null) {
    if (seen.has(cur)) break;
    seen.add(cur);
    const node = index.byId.get(cur);
    if (!node) break;
    depth += 1;
    cur = node.parentId;
  }
  return depth;
}

/** The loose node a node sits under (itself if it is loose), or null when it is in the tree. */
export function liveLooseRoot(index: LiveTreeIndex, id: string): string | null {
  let cur: string | null = id;
  const seen = new Set<string>();
  while (cur !== null && !seen.has(cur)) {
    seen.add(cur);
    if (index.looseIds.has(cur)) return cur;
    cur = index.byId.get(cur)?.parentId ?? null;
  }
  return null;
}

/** Every descendant of a node (not the node), parents before children. Loose children included. */
export function liveDescendants(doc: Pick<LiveDoc, "nodes">, id: string): LiveNode[] {
  const kids = new Map<string, LiveNode[]>();
  for (const n of doc.nodes) {
    if (n.parentId === null) continue;
    const list = kids.get(n.parentId);
    if (list) list.push(n);
    else kids.set(n.parentId, [n]);
  }
  for (const list of kids.values()) list.sort(compareLiveSiblings);
  const out: LiveNode[] = [];
  const stack = [...(kids.get(id) ?? [])].reverse();
  while (stack.length > 0) {
    const n = stack.pop()!;
    out.push(n);
    const c = kids.get(n.id);
    if (c) for (let i = c.length - 1; i >= 0; i -= 1) stack.push(c[i]!);
  }
  return out;
}

/** Height of a subtree: 1 for a leaf. */
export function liveSubtreeHeight(doc: Pick<LiveDoc, "nodes">, id: string): number {
  const kids = new Map<string, string[]>();
  for (const n of doc.nodes) {
    if (n.parentId === null) continue;
    const list = kids.get(n.parentId);
    if (list) list.push(n.id);
    else kids.set(n.parentId, [n.id]);
  }
  const walk = (nid: string, guard: number): number => {
    if (guard > 64) return 1;
    let best = 0;
    for (const c of kids.get(nid) ?? []) best = Math.max(best, walk(c, guard + 1));
    return 1 + best;
  };
  return walk(id, 0);
}

/**
 * What a node is, by kind. Map: every node is an item. Board: depth 1 is a column (container),
 * depth 2 a card. List: a node with `done` is a row; one without is a section (container).
 * A loose node on a board or list is always an item (it was a card or a row).
 */
export function isLiveContainer(kind: LiveArtifactKind, index: LiveTreeIndex, node: LiveNode): boolean {
  if (kind === "map") return false;
  if (index.looseIds.has(node.id)) return false;
  if (kind === "board") return node.parentId === null;
  return node.done === undefined;
}

/** Counts used by the caps: items (map nodes, cards, rows) and containers (columns, sections). */
export function liveCounts(kind: LiveArtifactKind, doc: Pick<LiveDoc, "nodes" | "loose">): {
  items: number;
  containers: number;
} {
  const index = indexLiveDoc(doc);
  let items = 0;
  let containers = 0;
  for (const n of doc.nodes) {
    if (isLiveContainer(kind, index, n)) containers += 1;
    else items += 1;
  }
  return { items, containers };
}

/** True when a doc respects every cap and shape rule of its kind (used by tests and B8 guards). */
export function liveDocWithinCaps(doc: LiveDoc): boolean {
  const caps = LIVE_CAPS[doc.kind];
  const index = indexLiveDoc(doc);
  const { items, containers } = liveCounts(doc.kind, doc);
  if (items > caps.maxItems) return false;
  if (caps.maxContainers !== null && containers > caps.maxContainers) return false;
  for (const n of doc.nodes) {
    if (n.text.length > caps.textChars) return false;
    if (n.parentId !== null && !index.byId.has(n.parentId)) return false;
    if (liveDepth(index, n.id) > caps.maxDepth) return false;
  }
  return true;
}
