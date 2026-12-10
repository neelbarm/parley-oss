// Ownership: The pure rules behind every way of moving or placing something in a live object: each answer is one core
// owner op, so a key, a menu row, a swipe and a drag all send the same thing. Nothing here touches the screen or the network.
import { indexLiveDoc, liveChildren, liveDepth, liveDescendants, LIVE_CAPS, type LiveDoc, type LiveNode, type LiveOwnerOp } from "@parley/core";
import type { LiveAgentOp } from "@parley/core";

export type Place = { id: string | null; label: string; depth: number; childCount: number };

export function nodeById(doc: Pick<LiveDoc, "nodes">, id: string | null | undefined): LiveNode | undefined {
  return id ? doc.nodes.find((n) => n.id === id) : undefined;
}

/** The children of a node (null: the top level) in reading order. Loose nodes are never in a tree. */
export function siblingsOf(doc: LiveDoc, parentId: string | null): readonly LiveNode[] {
  return liveChildren(indexLiveDoc(doc), parentId);
}

/** Move a node up or down among its siblings (⌥↑ ⌥↓, "Move up", "Move down"). Null at the end of the line. */
export function opShift(doc: LiveDoc, id: string, dir: -1 | 1): LiveOwnerOp | null {
  const node = nodeById(doc, id);
  if (!node || node.parentId === undefined) return null;
  const sibs = siblingsOf(doc, node.parentId);
  const at = sibs.findIndex((s) => s.id === id);
  if (at < 0) return null;
  const to = at + dir;
  if (to < 0 || to >= sibs.length) return null;
  // `after_id`: the sibling the node comes after once moved (null puts it first).
  const after = dir === -1 ? (to === 0 ? null : sibs[to - 1]!.id) : sibs[to]!.id;
  return { op: "move", id, parent_id: node.parentId, after_id: after };
}

/** Indent: under the sibling above, as its last child (⌘] , ⌥→). Null for the first sibling. */
export function opIndent(doc: LiveDoc, id: string): LiveOwnerOp | null {
  const node = nodeById(doc, id);
  if (!node) return null;
  const sibs = siblingsOf(doc, node.parentId);
  const at = sibs.findIndex((s) => s.id === id);
  if (at <= 0) return null;
  return { op: "move", id, parent_id: sibs[at - 1]!.id };
}

/** Outdent: to the grandparent, right after its old parent (⌘[ , ⌥←). Null at the top level. */
export function opOutdent(doc: LiveDoc, id: string): LiveOwnerOp | null {
  const node = nodeById(doc, id);
  if (!node || node.parentId === null) return null;
  const parent = nodeById(doc, node.parentId);
  if (!parent) return null;
  return { op: "move", id, parent_id: parent.parentId, after_id: parent.id };
}

/** Where a card goes in a column: its top, its bottom, or after a card (Move to…, ⌥← ⌥→). */
export function opMoveTo(id: string, parentId: string | null, where: "top" | "bottom" | { after: string }): LiveOwnerOp {
  return { op: "move", id, parent_id: parentId, ...(where === "top" ? { after_id: null } : where === "bottom" ? {} : { after_id: where.after }) };
}

/** The neighbouring column's move (⌥← ⌥→ on a card): same place by position, or last when that column is shorter. Null at the edge. */
export function opShiftColumn(doc: LiveDoc, id: string, dir: -1 | 1): LiveOwnerOp | null {
  const node = nodeById(doc, id);
  if (!node || node.parentId === null) return null;
  const cols = siblingsOf(doc, null);
  const at = cols.findIndex((c) => c.id === node.parentId);
  const to = at + dir;
  if (at < 0 || to < 0 || to >= cols.length) return null;
  const mine = siblingsOf(doc, node.parentId).findIndex((s) => s.id === id);
  const theirs = siblingsOf(doc, cols[to]!.id);
  return opMoveTo(id, cols[to]!.id, mine <= 0 ? "top" : mine >= theirs.length ? "bottom" : { after: theirs[mine - 1]!.id });
}

/** The places "Move under…" and "Re-attach under" list: the top level and every node that may take children, without the node itself or what is under it. */
export function placesFor(doc: LiveDoc, skipId?: string): Place[] {
  const index = indexLiveDoc(doc);
  const caps = LIVE_CAPS[doc.kind];
  const skip = new Set<string>(skipId ? [skipId, ...liveDescendants(doc, skipId).map((n) => n.id)] : []);
  const out: Place[] = [];
  if (doc.kind !== "board") out.push({ id: null, label: "the top level", depth: 0, childCount: liveChildren(index, null).length });
  const walk = (parent: string | null, depth: number) => {
    for (const n of liveChildren(index, parent)) {
      if (skip.has(n.id)) continue;
      const fits = depth < caps.maxDepth;
      const container = doc.kind === "board" ? depth === 1 : doc.kind === "list" ? n.done === undefined : true;
      if (container && fits) out.push({ id: n.id, label: n.text, depth, childCount: liveChildren(index, n.id).length });
      if (doc.kind === "map") walk(n.id, depth + 1);
    }
  };
  walk(null, 1);
  return out;
}

/** Where an add by the dock lands, as the op's parent: a map adds under the selected node (or the top), a board in the column in view, a list in the section of the selected row (or the last section). */
export function dockParent(doc: LiveDoc, selectedId: string | null, columnId: string | null): string | null {
  if (doc.kind === "board") return columnId ?? (siblingsOf(doc, null)[0]?.id ?? null);
  const sel = nodeById(doc, selectedId);
  if (doc.kind === "map") return sel ? sel.id : null;
  // list
  if (sel) return sel.done === undefined ? sel.id : sel.parentId;
  const sections = siblingsOf(doc, null).filter((n) => n.done === undefined);
  return sections.length ? sections[sections.length - 1]!.id : null;
}

/** Whether a node can have children added by hand (a map node, a column, a section). */
export function canHaveChildren(doc: LiveDoc, n: LiveNode): boolean {
  if (doc.kind === "map") return liveDepth(indexLiveDoc(doc), n.id) < LIVE_CAPS.map.maxDepth;
  if (doc.kind === "board") return n.parentId === null;
  return n.done === undefined;
}

// ------------------------------------------------------------------------------------------------ per-item picks on a proposal

/**
 * Picks are held on the device and sent once (D2 ruling 1). Accepting an item that sits under a proposed add takes the add with it;
 * leaving an add out leaves everything under it out (core's `excludedTempIds`), so the sentence never promises a pick the server drops.
 */
export function applyPick(ops: readonly LiveAgentOp[], picks: ReadonlySet<number>, index: number, accept: boolean): Set<number> {
  const next = new Set(picks);
  const tempIndex = new Map<string, number>();
  ops.forEach((o, i) => {
    if (o.op === "add") tempIndex.set(o.temp_id, i);
  });
  const parentOf = (i: number): number | null => {
    const o = ops[i]!;
    const ref = o.op === "add" || o.op === "move" ? o.parent_id : o.op === "edit" || o.op === "remove" ? o.id : null;
    return ref !== null && tempIndex.has(ref) ? tempIndex.get(ref)! : null;
  };
  if (accept) {
    for (let i: number | null = index; i !== null; i = parentOf(i)) next.add(i);
  } else {
    next.delete(index);
    let changed = true;
    while (changed) {
      changed = false;
      for (const p of [...next]) {
        const par = parentOf(p);
        if (par !== null && !next.has(par)) {
          next.delete(p);
          changed = true;
        }
      }
    }
  }
  return next;
}

/**
 * The column a board shows: the one the owner chose, else the first with something new in it (the mock opens on Doing), else the first. The dock and
 * the body both read this, so "Add a card to Doing" is always the column in view.
 */
export function currentColumn(doc: LiveDoc, chosen: string | null, unseen: ReadonlySet<string>): string | null {
  const cols = siblingsOf(doc, null);
  if (cols.length === 0) return null;
  const picked = cols.find((c) => c.id === chosen);
  if (picked) return picked.id;
  const index = indexLiveDoc(doc);
  const withNews = cols.find((c) => liveChildren(index, c.id).some((card) => unseen.has(card.id)));
  return (withNews ?? cols[0]!).id;
}

// ------------------------------------------------------------------------------------------------ drag (the same move op as the keys and menus)

export type RowBox = { id: string; y: number; h: number };
export type DropTarget = { id: string; where: "before" | "after" | "into" };

/**
 * Where a lifted row would land when its centre is at `y` (container coordinates): the upper third of a row is before it, the lower third
 * after it, the middle "into" it (a map node, a column or a section takes children). Past the ends it lands first or last.
 */
export function dropTarget(boxes: readonly RowBox[], dragId: string, y: number, allowInto: boolean): DropTarget | null {
  const rows = boxes.filter((b) => b.id !== dragId).sort((a, b) => a.y - b.y);
  if (rows.length === 0) return null;
  const first = rows[0]!;
  const last = rows[rows.length - 1]!;
  if (y < first.y) return { id: first.id, where: "before" };
  if (y >= last.y + last.h) return { id: last.id, where: "after" };
  const hit = rows.find((b) => y >= b.y && y < b.y + b.h) ?? last;
  const r = (y - hit.y) / Math.max(1, hit.h);
  if (r < (allowInto ? 0.33 : 0.5)) return { id: hit.id, where: "before" };
  if (r >= (allowInto ? 0.67 : 0.5)) return { id: hit.id, where: "after" };
  return { id: hit.id, where: "into" };
}

/** The one owner op a drop sends; null when it would change nothing or would put a node inside itself. */
export function opDrop(doc: LiveDoc, id: string, target: DropTarget): LiveOwnerOp | null {
  const node = nodeById(doc, id);
  const to = nodeById(doc, target.id);
  if (!node || !to || to.id === id) return null;
  if (liveDescendants(doc, id).some((d) => d.id === to.id)) return null;
  if (target.where === "into") return node.parentId === to.id ? null : { op: "move", id, parent_id: to.id };
  const sibs = siblingsOf(doc, to.parentId).filter((s) => s.id !== id);
  const at = sibs.findIndex((s) => s.id === to.id);
  if (at < 0) return null;
  const after = target.where === "after" ? to.id : at === 0 ? null : sibs[at - 1]!.id;
  // Already there: same parent and the same neighbour above.
  const current = siblingsOf(doc, node.parentId);
  const me = current.findIndex((s) => s.id === id);
  const above = me <= 0 ? null : current[me - 1]!.id;
  if (node.parentId === to.parentId && above === after) return null;
  return { op: "move", id, parent_id: to.parentId, after_id: after };
}
