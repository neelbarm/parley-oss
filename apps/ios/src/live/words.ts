// Ownership: The words and small pure rules of the live-object screens: the notice row's one clause, how a proposal's items
// read, the waiting sentence, the past's dateline. Parley's own sentences are quoted from core or the server; nothing here writes an
// agent's words. Node text passes through untouched and is drawn as plain text.
import { liveClampSentence, liveName, liveTextBy, type LiveAgentOp, type LiveDoc, type LiveNode, type ParticipantHandle } from "@parley/core";
import { formatShortTime } from "../lib/format";
import { gapWords } from "../room/taskWords";
import type { LiveKind as LiveArtifactKind, LiveObjectView, LiveRequestRow, LiveSinceAuthor, LiveSinceSeen } from "../data/live/types";

const joinClauses = (parts: readonly string[]): string => (parts.length <= 1 ? parts[0] ?? "" : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`);

function opsOf(a: LiveSinceAuthor): number {
  return a.added + a.moved + a.reworded + a.edited + a.ticked + a.unticked + a.removed;
}

/** The clauses for one author's tally, the way core's capsule says them ("moved 2 cards", "added 1"); moves lead on a board and only the first clause names the noun. */
function clausesOf(kind: LiveArtifactKind, a: LiveSinceAuthor): string[] {
  const parts: [string, number][] = [];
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
 * When the server says the tally is not `complete`, only the versions are true, so it says less: "Muse made 2 versions and Duet 1 since 3:03".
 */
export function sinceSeenSentence(kind: LiveArtifactKind, s: LiveSinceSeen, loose = 0): { text: string; count: number } | null {
  const others = s.byAuthor.filter((a) => a.author !== "owner");
  const when = formatShortTime(s.since);
  const tail = loose > 0 ? ` ${loose} ${loose === 1 ? "is" : "are"} loose.` : "";
  if (!s.complete) {
    const rows = others.filter((a) => a.versions > 0);
    if (rows.length === 0) return null;
    const parts = rows.map((a, i) => `${liveName(a.author)} ${i === 0 ? "made " : ""}${a.versions}${i === 0 ? ` ${a.versions === 1 ? "version" : "versions"}` : ""}`);
    const body = `${joinClauses(parts)} since ${when}`;
    return { text: liveClampSentence(tail ? `${body}.${tail}` : body), count: rows.reduce((n, a) => n + a.versions, 0) };
  }
  const rows = others.filter((a) => opsOf(a) > 0);
  if (rows.length === 0) return null;
  const parts = rows.map((a) => {
    const clauses = clausesOf(kind, a);
    // Past two clauses, a count reads better than a list; later authors drop the noun ("Duet added 1").
    return `${liveName(a.author)} ${clauses.length <= 2 ? joinClauses(clauses) : `made ${opsOf(a)} changes`}`;
  });
  const body = `${joinClauses(parts.map((p, i) => (i === 0 ? p : p.replace(/ cards?\b/, ""))))} since ${when}`;
  return { text: liveClampSentence(tail ? `${body}.${tail}` : body), count: rows.reduce((n, a) => n + opsOf(a), 0) };
}

/** "Moved from Doing" for a ringed card or row the server saw move (empty when the tally is not complete); null for any other node. */
export function movedHint(view: Pick<LiveObjectView, "sinceSeen">, nodeId: string): string | null {
  const s = view.sinceSeen;
  if (!s || !s.complete) return null;
  const m = s.movedFrom.find((x) => x.nodeId === nodeId);
  if (!m) return null;
  return m.fromText === null ? "Moved from the top level" : `Moved from ${m.fromText}`;
}

/** Marks (author handles) of the nodes the owner has not seen, in order of first appearance, and the clause: "3 changes since 9:10 PM. 2 are loose." With the server's `sinceSeen` the clause names who did what. */
export function noticeOf(view: Pick<LiveObjectView, "doc"> & Partial<Pick<LiveObjectView, "sinceSeen">>, since: number | null): { authors: ParticipantHandle[]; text: string; count: number; loose: number } | null {
  const byId = new Map(view.doc.nodes.map((n) => [n.id, n]));
  const looseIds = new Set(view.doc.loose.map((l) => l.nodeId));
  const seen = view.doc.unseen.map((id) => byId.get(id)).filter((n): n is LiveNode => Boolean(n));
  const inTree = seen.filter((n) => !looseIds.has(n.id));
  const loose = view.doc.loose.length;
  if (inTree.length === 0 && loose === 0) return null;
  const authors = [...new Set(seen.map((n) => n.author).filter((a) => a !== "owner"))];
  if (inTree.length === 0) return { authors, text: loose === 1 ? "1 is loose." : `${loose} are loose.`, count: 0, loose };
  if (view.sinceSeen) {
    const said = sinceSeenSentence(view.doc.kind, view.sinceSeen, loose);
    if (said) return { authors: [...new Set([...view.sinceSeen.byAuthor.map((a) => a.author).filter((a) => a !== "owner"), ...authors])], text: said.text, count: Math.max(said.count, inTree.length), loose };
  }
  const when = since === null ? "you last looked" : formatShortTime(since);
  const head = `${inTree.length} ${inTree.length === 1 ? "change" : "changes"} since ${when}`;
  return { authors, text: loose > 0 ? `${head}. ${loose} ${loose === 1 ? "is" : "are"} loose.` : head, count: inTree.length, loose };
}

/** "Keep mine" only when the words proposed against are the owner's; everywhere else the pair is Accept and Reject. */
export function isHisWords(node: LiveNode | undefined): boolean {
  return node !== undefined && liveTextBy(node) === "owner";
}

export type ProposalItem = { index: number; op: LiveAgentOp; targetId: string | null; line: string };

/** What each item of a stored proposal says in a line. Node text is quoted as it is (plain text); a missing node reads as "a node that is gone". */
export function proposalItems(opsJson: string | null, doc: Pick<LiveDoc, "nodes">): ProposalItem[] {
  if (!opsJson) return [];
  let ops: LiveAgentOp[];
  try {
    const raw = JSON.parse(opsJson) as unknown;
    if (!Array.isArray(raw)) return [];
    ops = raw as LiveAgentOp[];
  } catch {
    return [];
  }
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const temp = new Map(ops.flatMap((o) => (o.op === "add" ? [[o.temp_id, o.text] as const] : [])));
  const name = (id: string | null | undefined): string => (id == null ? "the top level" : byId.get(id)?.text ?? temp.get(id) ?? "a node that is gone");
  return ops.map((op, index) => {
    switch (op.op) {
      case "add":
        return { index, op, targetId: op.parent_id, line: `Add “${op.text}”${op.parent_id === null ? "" : ` under ${name(op.parent_id)}`}` };
      case "edit": {
        const bits: string[] = [];
        if (op.text !== undefined) bits.push(`Reword to “${op.text}”`);
        if (op.done !== undefined) bits.push(op.done ? "Tick it" : "Untick it");
        if (op.note !== undefined) bits.push(op.note === null ? "Clear the note" : `Note: “${op.note}”`);
        if (op.due !== undefined) bits.push(op.due === null ? "Clear the due day" : `Due ${op.due}`);
        return { index, op, targetId: op.id, line: bits.join(". ") || "Change it" };
      }
      case "move":
        return { index, op, targetId: op.id, line: `Move “${name(op.id)}” under ${name(op.parent_id)}` };
      case "remove":
        return { index, op, targetId: op.id, line: "Remove this" };
    }
  });
}

/** The waiting sentence under a node: "Asked Duet to expand this at 9:12.", plus "It usually checks in about every 20 minutes." only when that gap is known */
export function waitingSentence(req: Pick<LiveRequestRow, "target" | "kind" | "createdAt" | "usualGapMs" | "status">, nodeText: string | null): string {
  const who = liveName(req.target as ParticipantHandle);
  const verb = req.kind === "critique" ? "critique" : "expand";
  if (req.status === "expired") return `${who} did not pick this up.`;
  const what = nodeText === null ? "this" : "this";
  const head = `Asked ${who} to ${verb} ${what} at ${formatShortTime(req.createdAt)}.`;
  // The usual gap is said only when it is known. The server serves none on a request, so never claim one (or its absence).
  const tail = req.usualGapMs != null && req.usualGapMs > 0 ? ` It usually checks in ${gapWords(req.usualGapMs)}.` : "";
  return head + tail;
}

/** The dateline while the owner reads the past. */
export function pastDateline(author: ParticipantHandle, at: number): string {
  return author === "owner" ? `as you left it at ${formatShortTime(at)}` : `as ${liveName(author)} left it at ${formatShortTime(at)}`;
}

/** The kind word in the caption under the title: "a board in Wealth". */
export function kindCaption(kind: string, room: string): string {
  return `${kind === "map" ? "a map" : kind === "board" ? "a board" : "a list"} in ${room}`;
}

/** One clientId per press (at most 80 characters, the server's cap), kept until the act settles so a retry is the same act. */
export function newLiveClientId(op: string): string {
  const r = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `app-${op.slice(0, 20)}-${r}`.slice(0, 80);
}

/** The ops that undo nothing locally: Undo is a restore to the version before the owner's act, offered only while the head is still the version the owner's act wrote. */
export type UndoMark = { toVersion: number; headAfter: number; label: string };
