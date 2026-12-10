// Ownership: the pure rules behind the owner's editing of a map, board or list — which op a key or menu choice becomes, where focus goes
// after it, and the sentences around an object. No React, no ports: everything here is a function of the doc, so every key path is
// unit-tested without a screen. Ops are core's owner ops (`liveOwnerOpSchema`); the server rebases them.
import {
  LIVE_CAPS,
  PARTICIPANT_DEFAULTS,
  generateClientId,
  indexLiveDoc,
  inspectUntrustedText,
  liveChildren,
  liveClampSentence,
  liveDepth,
  liveDescendants,
  liveSubtreeHeight,
  stripControlAndBidiChars,
  type LiveDoc,
  type LiveNode,
  type LiveOp,
  type ParticipantHandle,
} from "@parley/core";
import type { LiveSinceAuthor, LiveSinceSeen } from "../../data/objects/types";
import { formatClock } from "../../ui/time";

export const nameOf = (h: ParticipantHandle | string): string =>
  h === "owner" ? "You" : (PARTICIPANT_DEFAULTS as Record<string, { displayName: string } | undefined>)[h]?.displayName ?? h.charAt(0).toUpperCase() + h.slice(1);

/** Agent text is plain, always: control and bidi characters stripped, never markdown, never a link. */
export function plain(text: string | null | undefined): string {
  return text ? inspectUntrustedText(text).displayPlainText : "";
}

/** What the owner typed, ready to send: hidden control and bidi characters gone (the server refuses them), one line, trimmed. */
export const cleanTyped = (text: string): string => stripControlAndBidiChars(text).replace(/\s+/gu, " ").trim();

/** The longest start of `text` that fits `max` UTF-16 units (the server's count) without splitting a character. */
export function cutUnits(text: string, max: number): string {
  let out = "";
  for (const ch of text) {
    if (out.length + ch.length > max) break;
    out += ch;
  }
  return out;
}

/** A 1-based temp id for an add. One per op in a batch. */
let tempN = 0;
export const tempId = (): string => `t${(tempN += 1)}`;

export type OpPlan = { ops: LiveOp[]; /** A short refusal the keyboard path says in a toast instead of sending. */ refuse?: string };
const refuse = (why: string): OpPlan => ({ ops: [], refuse: why });

/** How long a node's text may be, for the kind. */
export const textLimit = (kind: LiveDoc["kind"]): number => LIVE_CAPS[kind].textChars;

export function siblingsOf(doc: LiveDoc, id: string): { siblings: readonly LiveNode[]; at: number; node: LiveNode } | null {
  const index = indexLiveDoc(doc);
  const node = index.byId.get(id);
  if (!node) return null;
  const loose = index.looseIds.has(id);
  const siblings = loose ? index.loose : liveChildren(index, node.parentId);
  return { siblings, at: siblings.findIndex((n) => n.id === id), node };
}

export function addChild(parentId: string | null, text: string, extra: { section?: boolean; author?: ParticipantHandle } = {}): OpPlan {
  return { ops: [{ op: "add", temp_id: tempId(), parent_id: parentId, text, ...(extra.section ? { section: true } : {}), ...(extra.author ? { author: extra.author } : {}) }] };
}

/** After `afterId`, under the same parent. On a board a depth 1 sibling is a new column. */
export function addSibling(doc: LiveDoc, afterId: string, text: string, extra: { section?: boolean } = {}): OpPlan {
  const at = siblingsOf(doc, afterId);
  if (!at) return refuse("That is no longer there.");
  return { ops: [{ op: "add", temp_id: tempId(), parent_id: at.node.parentId, after_id: afterId, text, ...(extra.section ? { section: true } : {}) }] };
}

export const reword = (id: string, text: string): OpPlan => ({ ops: [{ op: "edit", id, text }] });
export const setNote = (id: string, note: string | null): OpPlan => ({ ops: [{ op: "edit", id, note }] });
export const setDue = (id: string, due: string | null): OpPlan => ({ ops: [{ op: "edit", id, due }] });
export const tick = (id: string, done: boolean): OpPlan => ({ ops: [{ op: "edit", id, done }] });
export const remove = (id: string): OpPlan => ({ ops: [{ op: "remove", id }] });

/** ⌥↑ ⌥↓ among siblings. Null `refuse` text means "already first or last": nothing to say, nothing sent. */
export function moveWithin(doc: LiveDoc, id: string, dir: -1 | 1): OpPlan {
  const at = siblingsOf(doc, id);
  if (!at) return refuse("That is no longer there.");
  const target = at.at + dir;
  if (target < 0 || target >= at.siblings.length) return { ops: [] };
  // `after_id` is the sibling the node lands after, counted without the node itself.
  const without = at.siblings.filter((n) => n.id !== id);
  const insertAt = target;
  const after = insertAt === 0 ? null : without[insertAt - 1]!.id;
  return { ops: [{ op: "move", id, parent_id: at.node.parentId, after_id: after }] };
}

/** Moves a node to the top of its siblings or the bottom. */
export function moveToEnd(doc: LiveDoc, id: string, end: "top" | "bottom"): OpPlan {
  const at = siblingsOf(doc, id);
  if (!at) return refuse("That is no longer there.");
  const without = at.siblings.filter((n) => n.id !== id);
  return { ops: [{ op: "move", id, parent_id: at.node.parentId, after_id: end === "top" ? null : (without[without.length - 1]?.id ?? null) }] };
}

/** ⌥→: under the sibling before it, as its last child. */
export function indent(doc: LiveDoc, id: string): OpPlan {
  const at = siblingsOf(doc, id);
  if (!at) return refuse("That is no longer there.");
  if (at.at <= 0) return refuse("There is nothing above it to go under.");
  const prev = at.siblings[at.at - 1]!;
  const index = indexLiveDoc(doc);
  const depth = liveDepth(index, prev.id) + 1 + (liveSubtreeHeight(doc, id) - 1);
  if (depth > LIVE_CAPS[doc.kind].maxDepth) return refuse("It can't go deeper than this.");
  return { ops: [{ op: "move", id, parent_id: prev.id }] };
}

/** ⌥←: up a level, right after its parent. */
export function outdent(doc: LiveDoc, id: string): OpPlan {
  const at = siblingsOf(doc, id);
  if (!at) return refuse("That is no longer there.");
  const parent = at.node.parentId;
  if (parent === null) return refuse("It is already at the top.");
  const index = indexLiveDoc(doc);
  const up = index.byId.get(parent);
  return { ops: [{ op: "move", id, parent_id: up ? up.parentId : null, after_id: parent }] };
}

/** "Move under" / "Move to": any valid parent (never the node or its own descendants), at the end or after a given sibling. */
export function moveUnder(doc: LiveDoc, id: string, parentId: string | null, afterId?: string | null): OpPlan {
  const banned = new Set([id, ...liveDescendants(doc, id).map((n) => n.id)]);
  if (parentId !== null && banned.has(parentId)) return refuse("It can't go under itself.");
  return { ops: [{ op: "move", id, parent_id: parentId, ...(afterId !== undefined ? { after_id: afterId } : {}) }] };
}

/** Places a loose node under a parent (null: the top level). `convex/live.ts` reattach takes the same ids. */
export const reattachOps = (ids: readonly string[], parentId: string | null): LiveOp[] => ids.map((id) => ({ op: "move", id, parent_id: parentId }));

/** One place a node can be moved under, with its depth, for the "Move under" menu. */
export type MoveTarget = { id: string | null; label: string; depth: number };

export function moveTargets(doc: LiveDoc, id: string, label: (n: LiveNode) => string = (n) => plain(n.text)): MoveTarget[] {
  const index = indexLiveDoc(doc);
  const banned = new Set([id, ...liveDescendants(doc, id).map((n) => n.id)]);
  const height = liveSubtreeHeight(doc, id);
  const max = LIVE_CAPS[doc.kind].maxDepth;
  const out: MoveTarget[] = [{ id: null, label: doc.kind === "map" ? "the top level" : "the top level", depth: 0 }];
  const walk = (parent: string | null, depth: number) => {
    for (const n of liveChildren(index, parent)) {
      if (banned.has(n.id)) continue;
      // A node under `n` sits at depth + 1 and its own subtree below that.
      if (depth + 1 + (height - 1) <= max) out.push({ id: n.id, label: label(n), depth });
      walk(n.id, depth + 1);
    }
  };
  walk(null, 1);
  return out;
}

/** Where the selection goes when `id` disappears: the next sibling, else the previous, else the parent. */
export function selectionAfterRemove(doc: LiveDoc, id: string): string | null {
  const at = siblingsOf(doc, id);
  if (!at) return null;
  return at.siblings[at.at + 1]?.id ?? at.siblings[at.at - 1]?.id ?? at.node.parentId;
}

// ---------------------------------------------------------------- one press, one clientId

/** The key a press is guarded by: the object and the ops' own words. Two presses of the same act while one is in flight are one. */
export const pressKey = (artifactId: string, ops: readonly LiveOp[]): string => `${artifactId}|${JSON.stringify(ops, (k, v) => (k === "temp_id" ? undefined : v))}`;

export const newClientId = (): string => generateClientId();

// ---------------------------------------------------------------- sentences

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" });

/** "9:10 PM" today, a short date otherwise. */
export function sinceLabel(ts: number, now = Date.now()): string {
  const d = new Date(now);
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return ts >= start ? formatClock(ts) : dayFmt.format(ts);
}

const joinClauses = (parts: readonly string[]): string => (parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`);

const opsOf = (a: LiveSinceAuthor): number => a.added + a.moved + a.reworded + a.edited + a.ticked + a.unticked + a.removed;

/** One author's clauses the way core's capsule says them ("moved 2 cards", "added 1"): moves lead on a board and only the first clause names the noun. */
function clausesOf(kind: LiveDoc["kind"], a: LiveSinceAuthor): string[] {
  const parts: Array<[string, number]> = [];
  if (a.added) parts.push(["added", a.added]);
  if (a.moved) parts.push(["moved", a.moved]);
  if (a.reworded) parts.push(["reworded", a.reworded]);
  if (a.edited) parts.push(["edited", a.edited]);
  if (a.ticked) parts.push(["ticked", a.ticked]);
  if (a.unticked) parts.push(["unticked", a.unticked]);
  if (a.removed) parts.push(["removed", a.removed]);
  if (kind === "board") parts.sort((x, y) => (x[0] === "moved" ? -1 : y[0] === "moved" ? 1 : 0));
  return parts.map(([verb, n], i) => `${verb} ${n}${i === 0 && kind === "board" ? (n === 1 ? " card" : " cards") : ""}`);
}

/**
 * The notice's sentence from the server's per-author tally (`live.get.sinceSeen`): "Muse moved 2 cards and Duet added 1 since 3:03".
 * The owner's own work is left out. When the server says the tally is not `complete`, only the versions are true, so it says less: "Muse made 2
 * versions and Duet 1 since 3:03". Null when nobody else did anything.
 */
export function sinceSeenSentence(kind: LiveDoc["kind"], s: LiveSinceSeen, loose = 0, now = Date.now()): { text: string; authors: ParticipantHandle[] } | null {
  const others = s.byAuthor.filter((a) => a.author !== "owner");
  const when = sinceLabel(s.since, now);
  const tail = loose > 0 ? ` ${loose} ${loose === 1 ? "is" : "are"} loose.` : "";
  const finish = (rows: LiveSinceAuthor[], parts: string[]) => {
    const body = `${joinClauses(parts)} since ${when}`;
    return { text: liveClampSentence(tail ? `${body}.${tail}` : body), authors: rows.map((a) => a.author) };
  };
  if (!s.complete) {
    const rows = others.filter((a) => a.versions > 0);
    if (rows.length === 0) return null;
    return finish(rows, rows.map((a, i) => `${nameOf(a.author)} ${i === 0 ? "made " : ""}${a.versions}${i === 0 ? ` ${a.versions === 1 ? "version" : "versions"}` : ""}`));
  }
  const rows = others.filter((a) => opsOf(a) > 0);
  if (rows.length === 0) return null;
  // Past two clauses a count reads better than a list; later authors drop the noun ("Duet added 1").
  return finish(
    rows,
    rows.map((a, i) => {
      const clauses = clausesOf(kind, a).map((c) => (i === 0 ? c : c.replace(/ cards?\b/, "")));
      return `${nameOf(a.author)} ${clauses.length <= 2 ? joinClauses(clauses) : `made ${opsOf(a)} changes`}`;
    }),
  );
}

/** "Moved from Doing" for a ringed card the server saw move (null for any other card, and whenever the tally is not complete). */
export function movedHint(s: LiveSinceSeen | null | undefined, nodeId: string): string | null {
  if (!s || !s.complete) return null;
  const m = s.movedFrom.find((x) => x.nodeId === nodeId);
  if (!m) return null;
  return m.fromText === null ? "Moved from the top level" : `Moved from ${plain(m.fromText)}`;
}

/** "3 new": what others changed since the owner opened it (`playground.list` `changesSinceSeen`); null when none, so nothing is claimed. */
export const newCountWords = (changes: number | undefined): string | null => (changes !== undefined && changes > 0 ? `${changes} new` : null);

/** "as Dots left it at 9:05", or "as you left it at 9:20" for the owner's own. */
export function datelineAt(author: ParticipantHandle, at: number): string {
  return author === "owner" ? `as you left it at ${sinceLabel(at)}` : `as ${nameOf(author)} left it at ${sinceLabel(at)}`;
}

export const KIND_NOUN: Record<LiveDoc["kind"], string> = { map: "map", board: "board", list: "list" };

/** "a board in Wealth". */
export const dateline = (kind: LiveDoc["kind"], roomName: string): string => `a ${KIND_NOUN[kind]} in ${plain(roomName) || "a room"}`;

/** The Escape order: cancel the edit, cancel a key move, leave the past, then close. Each caller passes what is open. */
export type EscapeState = { editing: boolean; moving: boolean; inPast: boolean; menuOpen: boolean };
export function escapeStep(s: EscapeState): "menu" | "edit" | "move" | "past" | "close" {
  if (s.menuOpen) return "menu";
  if (s.editing) return "edit";
  if (s.moving) return "move";
  if (s.inPast) return "past";
  return "close";
}

// ---------------------------------------------------------------- kinds

export const LIVE_KINDS = ["map", "board", "list"] as const;
export type LiveKindName = (typeof LIVE_KINDS)[number];
export const isLiveKind = (kind: string | null | undefined): kind is LiveKindName => kind === "map" || kind === "board" || kind === "list";

export const KIND_TITLE: Record<LiveKindName, string> = { map: "Map", board: "Board", list: "List" };
