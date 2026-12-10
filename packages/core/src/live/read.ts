/**
 * Ownership: The tiered read of a live object for agents, `get_artifact`, kept
 * within a character budget (`packages/core/src/live/read.ts`). Node text is data from another
 * participant; the gateway wraps it with the untrusted-data notice (B9), this module only shapes it.
 */

import type { LiveArtifactKind, ParticipantHandle } from "../constants";
import { liveNoteBy, liveTextBy, type LiveDoc, type LiveNode, type LivePolicy } from "./schema";
import { indexLiveDoc, liveChildren, type LiveTreeIndex } from "./tree";

export type LiveAuthorType = "human" | "agent";

export function liveAuthorType(author: ParticipantHandle): LiveAuthorType {
  return author === "owner" ? "human" : "agent";
}

/** A node in the agent view. Every node carries `author` and `author_type`; full nodes add note, due and done. */
export type LiveAgentNode = {
  id: string;
  text: string;
  author: ParticipantHandle;
  /** "agent" when the author or the last editor is an agent: any agent's words make it agent text. */
  author_type: LiveAuthorType;
  /** Who last changed its text or note, when someone other than the author did. */
  edited_by?: ParticipantHandle;
  edited_by_type?: LiveAuthorType;
  /** B9 C1: who wrote the text now, and the note now (only on nodes edited since this was tracked). */
  text_by?: ParticipantHandle;
  text_by_type?: LiveAuthorType;
  note_by?: ParticipantHandle;
  note_by_type?: LiveAuthorType;
  note?: string;
  due?: string;
  done?: boolean;
  section?: true;
  /** Map children, board cards or list rows (the key is the same for every kind). */
  children?: LiveAgentNode[];
  /** Children not listed (beyond the read depth, or cut by the budget). */
  child_count?: number;
};

export type LiveAgentView = {
  artifact_kind: LiveArtifactKind;
  version: number;
  title: string;
  policy: LivePolicy;
  /** What `children` holds: "children" (map), "cards" (board), "rows" (list). */
  children_are: "children" | "cards" | "rows";
  focus_node_id?: string;
  outline: LiveAgentNode[];
  /** Top-level nodes not listed because of the budget. */
  omitted?: number;
  loose_count: number;
  /** True when the budget cut anything: ask again with `focus_node_id` to read a branch in full. */
  truncated?: true;
};

export type LiveAgentViewInput = {
  doc: LiveDoc;
  title: string;
  policy?: LivePolicy;
  focusNodeId?: string;
  /** Upper bound on `JSON.stringify(view).length`. Default 16,000. */
  budgetChars?: number;
};

export const LIVE_AGENT_VIEW_DEFAULT_BUDGET = 16_000;

type Tier = {
  /** Map with no focus: depth shown in full. */
  fullDepth: number;
  /** Depth down to which other nodes are listed (id and text). */
  compactDepth: number;
  /** Depth below the focus node shown in full. */
  focusDepth: number;
  notes: boolean;
  /** Most nodes listed, in reading order. */
  maxNodes: number;
};

function buildView(input: LiveAgentViewInput, index: LiveTreeIndex, tier: Tier): LiveAgentView {
  const { doc } = input;
  const focus = input.focusNodeId && index.byId.has(input.focusNodeId) && !index.looseIds.has(input.focusNodeId) ? input.focusNodeId : undefined;
  // The focus node's ancestors, so the path to it is always listed.
  const focusPath = new Set<string>();
  if (focus) {
    let cur: string | null = focus;
    while (cur !== null && !focusPath.has(cur)) {
      focusPath.add(cur);
      cur = index.byId.get(cur)?.parentId ?? null;
    }
  }
  let emitted = 0;
  let truncated = false;

  const full = (n: LiveNode, node: LiveAgentNode): void => {
    if (tier.notes && n.note !== undefined) node.note = n.note;
    if (n.due !== undefined) node.due = n.due;
    if (n.done !== undefined) node.done = n.done;
  };

  const emit = (n: LiveNode, depth: number, focusDepthLeft: number | null): LiveAgentNode | null => {
    if (emitted >= tier.maxNodes) {
      truncated = true;
      return null;
    }
    emitted += 1;
    // B9: every node, compact ones too, names who wrote its text (node text is another
    // participant's data; the gateway adds the untrusted-data notice around the whole view).
    // B9 review S1: a node an agent reworded (its proposal accepted) or wrote is labelled agent,
    // whoever placed it: `author_type` is "human" only when no agent's words are in it.
    // B9 C1: the text and the note are judged apart (an owner's note edit never relabels an agent's
    // rewording, and an agent's note never relabels the owner's text), and the node is agent text when either is.
    const textAgent = liveAuthorType(liveTextBy(n)) === "agent";
    const noteAgent = n.note !== undefined && liveAuthorType(liveNoteBy(n)) === "agent";
    const node: LiveAgentNode = { id: n.id, text: n.text, author: n.author, author_type: textAgent || noteAgent ? "agent" : "human" };
    if (n.textBy !== undefined) {
      node.text_by = n.textBy;
      node.text_by_type = liveAuthorType(n.textBy);
    }
    if (n.noteBy !== undefined && n.note !== undefined) {
      node.note_by = n.noteBy;
      node.note_by_type = liveAuthorType(n.noteBy);
    }
    if (n.editedBy !== undefined) {
      node.edited_by = n.editedBy;
      node.edited_by_type = liveAuthorType(n.editedBy);
    }
    if (doc.kind === "list" && n.done === undefined) node.section = true;
    const inFocus = focusDepthLeft !== null;
    let isFull: boolean;
    let listKids: boolean;
    if (doc.kind !== "map") {
      isFull = true;
      listKids = true;
    } else if (inFocus) {
      isFull = true;
      listKids = focusDepthLeft > 0;
    } else {
      isFull = !focus && depth <= tier.fullDepth;
      listKids = depth < tier.compactDepth || focusPath.has(n.id);
    }
    if (isFull) full(n, node);
    const kids = liveChildren(index, n.id);
    if (kids.length === 0) return node;
    if (!listKids) {
      node.child_count = kids.length;
      if (inFocus || focusPath.has(n.id)) truncated = true;
      return node;
    }
    const out: LiveAgentNode[] = [];
    for (const k of kids) {
      const nextFocus = inFocus ? focusDepthLeft - 1 : k.id === focus ? tier.focusDepth : null;
      const child = emit(k, depth + 1, nextFocus);
      if (!child) break;
      out.push(child);
    }
    if (out.length > 0) node.children = out;
    if (out.length < kids.length) node.child_count = kids.length;
    return node;
  };

  const outline: LiveAgentNode[] = [];
  const top = liveChildren(index, null);
  for (const n of top) {
    const node = emit(n, 1, n.id === focus ? tier.focusDepth : null);
    if (!node) break;
    outline.push(node);
  }
  const omitted = top.length - outline.length;
  const view: LiveAgentView = {
    artifact_kind: doc.kind,
    version: doc.version,
    title: input.title,
    policy: input.policy ?? "open",
    children_are: doc.kind === "map" ? "children" : doc.kind === "board" ? "cards" : "rows",
    ...(focus ? { focus_node_id: focus } : {}),
    outline,
    ...(omitted > 0 ? { omitted } : {}),
    loose_count: doc.loose.length,
    ...(truncated || omitted > 0 ? { truncated: true as const } : {}),
  };
  return view;
}

function size(view: LiveAgentView): number {
  return JSON.stringify(view).length;
}

/**
 * The compact agent view. A map gives `id`, `text`, `author`, `author_type` and
 * `children` in full for the subtree under `focusNodeId` (or the first two levels), `id` and `text`
 * for the rest down to depth 4, and `child_count` beyond. Boards give columns and their cards; lists
 * give sections and rows. When the result would exceed the budget it degrades step by step (fewer
 * levels, no notes, then fewer nodes in reading order) and says `truncated: true`.
 */
export function liveAgentView(input: LiveAgentViewInput): LiveAgentView {
  const budget = input.budgetChars ?? LIVE_AGENT_VIEW_DEFAULT_BUDGET;
  const index = indexLiveDoc(input.doc);
  const all = input.doc.nodes.length;
  const ladder: Tier[] = [
    { fullDepth: 2, compactDepth: 4, focusDepth: 6, notes: true, maxNodes: all },
    { fullDepth: 2, compactDepth: 4, focusDepth: 6, notes: false, maxNodes: all },
    { fullDepth: 2, compactDepth: 3, focusDepth: 3, notes: false, maxNodes: all },
    { fullDepth: 1, compactDepth: 2, focusDepth: 2, notes: false, maxNodes: all },
    { fullDepth: 1, compactDepth: 1, focusDepth: 1, notes: false, maxNodes: all },
  ];
  let last: Tier = ladder[ladder.length - 1]!;
  for (const tier of ladder) {
    const view = buildView(input, index, tier);
    if (size(view) <= budget) {
      if (tier !== ladder[0]) view.truncated = true;
      return view;
    }
    last = tier;
  }
  // Fewest levels still too big: keep the most nodes, in reading order, that fit.
  let lo = 0;
  let hi = all;
  let best = buildView(input, index, { ...last, maxNodes: 0 });
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const view = buildView(input, index, { ...last, maxNodes: mid });
    if (size(view) <= budget) {
      best = view;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  best.truncated = true;
  // Only a title longer than the budget gets here; cut it so the bound always holds.
  while (size(best) > budget && best.title.length > 0) {
    const over = size(best) - budget;
    best.title = best.title.slice(0, Math.max(0, best.title.length - over));
  }
  return best;
}
