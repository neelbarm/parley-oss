/**
 * Ownership: Seeded random generators for the live engine property tests (no fast-check dependency).
 */

import type { ParticipantHandle } from "../constants";
import { LIVE_CAPS, type LiveDoc, type LiveNode, type LiveOp } from "../live";

/** mulberry32: small, fast, seeded. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function int(r: () => number, lo: number, hi: number): number {
  return lo + Math.floor(r() * (hi - lo + 1));
}

export function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}

export const AUTHORS: readonly ParticipantHandle[] = ["owner", "muse", "duet", "instinct", "host"];
const WORDS = ["Food", "Costs", "Route", "Hotel", "Train", "Lisbon", "Porto", "Budget", "Dinner", "Museum", "Beach", "Tickets"];

export function text(r: () => number, max = 60): string {
  const n = int(r, 1, 4);
  const s = Array.from({ length: n }, () => pick(r, WORDS)).join(" ");
  return s.slice(0, max);
}

/** A random valid doc of a kind, built directly (not through the engine). */
export function randomDoc(r: () => number, kind: LiveDoc["kind"], maxNodes = 60): LiveDoc {
  const version = int(r, 1, 20);
  const nodes: LiveNode[] = [];
  const depth = new Map<string, number>();
  const node = (id: string, parentId: string | null, extra: Partial<LiveNode> = {}): LiveNode => {
    const author = pick(r, AUTHORS);
    const n: LiveNode = {
      id,
      parentId,
      order: int(r, -50, 50) + (r() < 0.3 ? 0.5 : 0),
      text: text(r, LIVE_CAPS[kind].textChars),
      author,
      createdV: int(r, 1, version),
      ...extra,
    };
    if (author !== "owner" && r() < 0.2) {
      n.editedBy = "owner";
      n.editedV = int(r, n.createdV, version);
    }
    if (r() < 0.1) n.note = "a note";
    return n;
  };
  if (kind === "map") {
    const count = int(r, 0, maxNodes);
    for (let i = 0; i < count; i += 1) {
      const candidates = nodes.filter((n) => (depth.get(n.id) ?? 1) < LIVE_CAPS.map.maxDepth);
      const parent = r() < 0.2 || candidates.length === 0 ? null : pick(r, candidates);
      const n = node(`n${i}`, parent ? parent.id : null);
      depth.set(n.id, parent ? (depth.get(parent.id) ?? 1) + 1 : 1);
      nodes.push(n);
    }
  } else if (kind === "board") {
    const cols = int(r, 0, LIVE_CAPS.board.maxContainers!);
    for (let c = 0; c < cols; c += 1) nodes.push(node(`c${c}`, null, { author: "owner" }));
    const cards = cols === 0 ? 0 : int(r, 0, maxNodes);
    for (let i = 0; i < cards; i += 1) nodes.push(node(`k${i}`, `c${int(r, 0, cols - 1)}`));
  } else {
    const sections = int(r, 0, 4);
    for (let s = 0; s < sections; s += 1) nodes.push(node(`s${s}`, null, { author: "owner" }));
    const rows = int(r, 0, maxNodes);
    for (let i = 0; i < rows; i += 1) {
      const parent = sections === 0 || r() < 0.2 ? null : `s${int(r, 0, sections - 1)}`;
      nodes.push(node(`r${i}`, parent, { done: r() < 0.3 }));
    }
  }
  // A few loose items (an agent's adds under something the owner removed), so batches meet Loose too.
  const loose: LiveDoc["loose"] = [];
  const looseCount = r() < 0.4 ? int(r, 1, 3) : 0;
  for (let i = 0; i < looseCount; i += 1) {
    const id = `L${i}`;
    nodes.push({ ...node(id, null, kind === "list" ? { done: false } : {}), author: pick(r, ["muse", "duet", "host"] as const), order: i });
    loose.push({ nodeId: id, reason: "parent_removed", version });
  }
  const unseen = nodes.filter((n) => n.author !== "owner" && r() < 0.2).map((n) => n.id);
  return { kind, version, nodes, unseen, loose };
}

/** A random batch for an actor: valid, invalid and edge-case ops mixed. */
export function randomOps(r: () => number, doc: LiveDoc, actor: ParticipantHandle, maxOps = 20): LiveOp[] {
  const ids = doc.nodes.map((n) => n.id);
  const temps: string[] = [];
  const ops: LiveOp[] = [];
  const n = int(r, 1, maxOps);
  let adds = 0;
  const ref = (): string | null => {
    const roll = r();
    if (roll < 0.15) return null;
    if (roll < 0.3 && temps.length > 0) return pick(r, temps);
    if (roll < 0.35) return "gone-node";
    return ids.length > 0 ? pick(r, ids) : null;
  };
  for (let i = 0; i < n; i += 1) {
    const roll = r();
    if (roll < 0.45 && adds < 12) {
      adds += 1;
      const temp = `t${i}`;
      temps.push(temp);
      ops.push({ op: "add", temp_id: temp, parent_id: ref(), text: r() < 0.05 ? "x".repeat(300) : text(r) });
    } else if (roll < 0.7 && ids.length > 0) {
      const id = r() < 0.1 ? "gone-node" : pick(r, ids);
      const e: LiveOp = { op: "edit", id };
      if (r() < 0.7) e.text = text(r);
      if (r() < 0.2) e.note = r() < 0.5 ? null : "note";
      if (doc.kind === "list" && r() < 0.4) e.done = r() < 0.5;
      ops.push(e);
    } else if (roll < 0.85 && ids.length > 0) {
      ops.push({ op: "move", id: pick(r, ids), parent_id: ref(), ...(r() < 0.3 ? { after_id: ids.length ? pick(r, ids) : null } : {}) });
    } else if (ids.length > 0) {
      ops.push({ op: "remove", id: pick(r, ids) });
    }
  }
  if (ops.length === 0) ops.push({ op: "add", temp_id: "t-only", parent_id: null, text: text(r) });
  return ops;
}

/** Deterministic id maker for a batch tag. */
export function ids(tag: string): (tempId: string) => string {
  return (tempId) => `${tag}-${tempId}`;
}

/** Shape compared across rebase orders: versions stripped, unseen as a set. */
export function shapeOf(doc: LiveDoc): unknown {
  return {
    kind: doc.kind,
    nodes: [...doc.nodes]
      .map((n) => {
        const { createdV: _c, editedV: _e, ...rest } = n;
        return rest;
      })
      .sort((a, b) => (a.id < b.id ? -1 : 1)),
    unseen: [...doc.unseen].sort(),
    loose: doc.loose.map((l) => ({ nodeId: l.nodeId, reason: l.reason })).sort((a, b) => (a.nodeId < b.nodeId ? -1 : 1)),
  };
}
