/**
 * Ownership: The outline of a live object: the same tree as an indented list, in reading order, and
 * the sentence VoiceOver reads for each row (`packages/core/src/live/outline.ts`).
 * Loose is a group before the tree.
 */

import type { LiveArtifactKind, ParticipantHandle } from "../constants";
import type { LiveDoc, LiveNode } from "./schema";
import { liveName } from "./summary";
import { indexLiveDoc, isLiveContainer, liveChildren, type LiveTreeIndex } from "./tree";

export type LiveOutlineRow = {
  id: string;
  /** 1 at the top level (a loose item is 1 inside the Loose group). */
  depth: number;
  text: string;
  author: ParticipantHandle;
  /** Column or section (board, list); always false on a map. */
  container: boolean;
  /** Ringed: new or changed by someone else since the owner looked. */
  isNew: boolean;
  isLoose: boolean;
  /** Reworded by the owner, or placed by the owner on someone's behalf: the owner dot. */
  ownerDot: boolean;
  /** 1-based place among its siblings, and how many siblings. */
  position: number;
  setSize: number;
  childCount: number;
  collapsed: boolean;
  /** Descendants hidden by a collapse. */
  hiddenCount: number;
  parentId: string | null;
  parentText: string | null;
  done?: boolean;
  due?: string;
  note?: string;
};

export type LiveOutline = { loose: LiveOutlineRow[]; rows: LiveOutlineRow[] };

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

/** The outline in VoiceOver order: Loose first (tray order), then the tree depth-first. */
export function liveOutline(doc: LiveDoc, options: { collapsed?: Iterable<string> } = {}): LiveOutline {
  const index = indexLiveDoc(doc);
  const collapsed = new Set(options.collapsed ?? []);
  const unseen = new Set(doc.unseen);

  const row = (n: LiveNode, depth: number, position: number, setSize: number, parent: LiveNode | null, loose: boolean): LiveOutlineRow => {
    const kids = liveChildren(index, n.id);
    const closed = collapsed.has(n.id) && kids.length > 0;
    return {
      id: n.id,
      depth,
      text: n.text,
      author: n.author,
      container: isLiveContainer(doc.kind, index, n),
      isNew: unseen.has(n.id),
      isLoose: loose,
      ownerDot: n.author !== "owner" && (n.editedBy === "owner" || n.via === "owner"),
      position,
      setSize,
      childCount: kids.length,
      collapsed: closed,
      hiddenCount: closed ? countBelow(index, n.id) : 0,
      parentId: loose ? null : n.parentId,
      parentText: parent ? parent.text : null,
      ...(n.done !== undefined ? { done: n.done } : {}),
      ...(n.due !== undefined ? { due: n.due } : {}),
      ...(n.note !== undefined ? { note: n.note } : {}),
    };
  };

  const rows: LiveOutlineRow[] = [];
  const walk = (parent: LiveNode | null, depth: number, out: LiveOutlineRow[], loose: boolean, guard: Set<string>): void => {
    const kids = liveChildren(index, parent ? parent.id : null);
    kids.forEach((k, i) => {
      if (guard.has(k.id)) return;
      guard.add(k.id);
      const r = row(k, depth, i + 1, kids.length, parent, loose);
      out.push(r);
      if (!r.collapsed) walk(k, depth + 1, out, loose, guard);
    });
  };
  walk(null, 1, rows, false, new Set());

  const loose: LiveOutlineRow[] = [];
  index.loose.forEach((n, i) => {
    const r = row(n, 1, i + 1, index.loose.length, null, true);
    loose.push(r);
    if (!r.collapsed) walk(n, 2, loose, true, new Set([n.id]));
  });
  return { loose, rows };
}

function by(author: ParticipantHandle): string {
  return author === "owner" ? "By you" : `By ${liveName(author)}`;
}

/**
 * What VoiceOver reads for a row: "Paint colours for the hall. By Muse. New.
 * 2 of 3 in Doing." Lists: "Download the plan. Not done. Added by Duet. New. 3 of 5 in This week."
 */
export function liveOutlineLabel(kind: LiveArtifactKind, row: LiveOutlineRow): string {
  const parts: string[] = [row.text.endsWith(".") ? row.text.slice(0, -1) : row.text];
  if (row.container) {
    const noun = kind === "board" ? "card" : "row";
    parts.push(`${row.childCount} ${row.childCount === 1 ? noun : `${noun}s`}`);
    return `${parts.join(", ")}.`;
  }
  if (kind === "list" && row.done !== undefined) parts.push(row.done ? "Done" : "Not done");
  parts.push(kind === "list" ? by(row.author).replace("By", "Added by") : by(row.author));
  if (row.ownerDot) parts.push("Placed or reworded by you");
  if (row.isNew) parts.push("New");
  if (row.due) parts.push(`Due ${row.due}`);
  const where = row.isLoose && row.depth === 1 ? "in Loose" : row.parentText ? `${kind === "map" ? "under" : "in"} ${row.parentText}` : "";
  parts.push(`${row.position} of ${row.setSize}${where ? ` ${where}` : ""}`);
  if (row.collapsed) parts.push(`${row.hiddenCount} inside, collapsed`);
  return `${parts.join(". ")}.`;
}
