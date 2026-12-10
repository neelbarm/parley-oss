// Ownership: The pure rules of suggested edits on a document, the room ledger and "On the table". Picks on a diff are
// held on the device (D2 ruling 1) and sent as ONE write bound to the version the owner was shown. Every sentence here is Parley's own; agent text
// (a changed paragraph, a proposer's note) is only ever cleaned and bounded here, and drawn as plain text by the components.
import { liveName, PLAYGROUND_LIMITS, playgroundChangeLine, stripControlAndBidiChars, type DiffItem, type ParticipantHandle, type SinceSeenEntry } from "@parley/core";
import { formatShortTime } from "../lib/format";

// ---------------------------------------------------------------------------------------------- picks

export type PickState = "accepted" | "rejected";
/** The picks the owner holds, by diff position. A position that is not here is open. */
export type Picks = ReadonlyMap<number, PickState>;

/** Pressing a pick sets it; pressing the same one again takes it back (the item is open again). */
export function setPick(picks: Picks, index: number, to: PickState): Map<number, PickState> {
  const next = new Map(picks);
  if (next.get(index) === to) next.delete(index);
  else next.set(index, to);
  return next;
}

export function pickCounts(items: readonly Pick<DiffItem, "index">[], picks: Picks): { accepted: number; rejected: number; open: number } {
  let accepted = 0;
  let rejected = 0;
  for (const it of items) {
    const p = picks.get(it.index);
    if (p === "accepted") accepted++;
    else if (p === "rejected") rejected++;
  }
  return { accepted, rejected, open: items.length - accepted - rejected };
}

/**
 * What the one write sends. Nothing accepted is a reject. Everything accepted is accept-all. Anything between sends the accepted positions.
 * An accept always carries the version the diff was drawn against (`expectedVersion`), so the server refuses when the head moved (the
 * positions would otherwise pick other blocks). Open items are left out.
 */
export function writeRequest(items: readonly Pick<DiffItem, "index">[], picks: Picks, shownVersion: number): { decision: "accept" | "reject"; items?: number[]; expectedVersion?: number } {
  const accepted = items.filter((it) => picks.get(it.index) === "accepted").map((it) => it.index);
  if (accepted.length === 0) return { decision: "reject" };
  if (accepted.length === items.length) return { decision: "accept", expectedVersion: shownVersion };
  return { decision: "accept", items: accepted.sort((a, b) => a - b), expectedVersion: shownVersion };
}

/** Nothing accepted: the one write is a reject of the whole suggestion. It is then never the bright button, and Command-Return does not send it. */
export function writeIsReject(items: readonly Pick<DiffItem, "index">[], picks: Picks): boolean {
  return pickCounts(items, picks).accepted === 0;
}

export function primaryLabel(items: readonly Pick<DiffItem, "index">[], picks: Picks, nextVersion: number): string {
  return pickCounts(items, picks).accepted === 0 ? `Reject all ${items.length}` : `Write version ${nextVersion}`;
}

// ---------------------------------------------------------------------------------------------- sentences

export function itemVerb(op: DiffItem["op"]): string {
  return op === "add" ? "would add this" : op === "remove" ? "would remove this" : "would rewrite this";
}

export function itemWord(op: DiffItem["op"]): "Rewrite" | "Add" | "Remove" {
  return op === "add" ? "Add" : op === "remove" ? "Remove" : "Rewrite";
}

export function picksSentence(c: { accepted: number; rejected: number; open: number }, nextVersion: number, author: ParticipantHandle): string {
  return `${c.accepted} accepted, ${c.rejected} rejected, ${c.open} open. What you accept becomes version ${nextVersion}, credited to ${liveName(author)} and accepted by you. Anything still open is left out.`;
}

/** "Muse" then "suggested 4 changes at 9:38 PM. Made against version 3, shown against version 4, the one you have." The name is drawn as the proposer's mark and name. */
export function subLine(i: { author: ParticipantHandle; count: number; at: number; baseVersion: number; currentVersion: number }): { name: string; rest: string } {
  const old = i.baseVersion !== i.currentVersion ? ` Made against version ${i.baseVersion}, shown against version ${i.currentVersion}, the one you have.` : "";
  return { name: liveName(i.author), rest: `suggested ${i.count} ${i.count === 1 ? "change" : "changes"} at ${formatShortTime(i.at)}.${old}` };
}

export function writtenSentence(version: number, author: ParticipantHandle): string {
  return `Version ${version} written, credited to ${liveName(author)}`;
}

/** The notice after a resolve that wrote no version: what actually happened to the suggestion. */
export function resolvedSentence(status: string, author: ParticipantHandle): string {
  const who = `${liveName(author)}'s suggestion`;
  if (status === "stale") return `${who} no longer fits this version. Nothing was written.`;
  if (status === "expired") return `${who} had expired. Nothing was written.`;
  return `${who} rejected`;
}

export function afterSentence(i: { author: ParticipantHandle; total: number; at: number; accepted: number; rejected: number }): string {
  return `None open. Of ${liveName(i.author)}'s ${i.total} from ${formatShortTime(i.at)} you accepted ${i.accepted} and rejected ${i.rejected}.`;
}

// ---------------------------------------------------------------------------------------------- agent text

const MAX_DIFF_TEXT = 1500;

/**
 * An agent's changed unit as plain text: control and bidi characters out, and a very long unit cut. A cut unit is never written unseen: the
 * review draws it whole once the owner accepts it or asks for all of it (`isCutDiffText`).
 */
export function clampDiffText(text: string | null | undefined, max: number = MAX_DIFF_TEXT): string {
  if (!text) return "";
  const clean = stripControlAndBidiChars(text);
  return clean.length > max ? `${clean.slice(0, max).trimEnd()}…` : clean;
}

/** Whether `clampDiffText` would cut this text. */
export function isCutDiffText(text: string | null | undefined): boolean {
  return Boolean(text) && stripControlAndBidiChars(text!).length > MAX_DIFF_TEXT;
}

// ---------------------------------------------------------------------------------------------- the ledger

export function waitingWords(n: number): string {
  return `${n} waiting for you`;
}

export function ledgerDateline(room: string, waiting: number): string {
  return `what ${room} has agreed${waiting > 0 ? `, ${waitingWords(waiting)}` : ""}`;
}

/** The side column's switch sentence (13.6). The digest limit is said only when close to it (36 rows or more). */
export function ledgerSwitchLine(on: boolean, room: string, rows: number): string {
  if (!on) return "Off. The rows stay here for you. Agents stop receiving them and can no longer propose.";
  const base = `On. Agents in ${room} get ${rows === 1 ? "this 1 row" : `these ${rows} rows`} each time they check in.`;
  return rows >= 36 ? `${base} Agents receive the newest 40.` : base;
}

const LANDS: Record<string, string> = {
  purpose: "proposes a purpose",
  decisions: "proposes a decision",
  "who is doing what": "proposes who is doing what",
  "open questions": "proposes a question",
  "facts to remember": "proposes a fact",
};

/** "proposes a decision", "would reword the row above": the head line of a ledger proposal after "**Instinct**". */
export function ledgerProposalHead(op: { op: string }, section: string | null): string {
  if (op.op === "edit") return "would reword the row above";
  if (op.op === "remove") return "would remove the row above";
  if (op.op === "move") return "would move the row above";
  return (section ? LANDS[section.trim().toLowerCase()] : undefined) ?? "proposes a row";
}

// ---------------------------------------------------------------------------------------------- on the table

/** At most two on the phone (the Mac holds three). */
export function tableLimit(): number {
  return PLAYGROUND_LIMITS.tableIphone;
}

/** The change line under a table sheet's title (13.7): core's, so the number and the words never disagree; one agent's alone under the key filter. */
export function tableChangeLine(since: readonly SinceSeenEntry[] | undefined, sinceLabel: string, only: ParticipantHandle | null): string | null {
  return playgroundChangeLine(since, { sinceLabel, ...(only ? { only } : {}) });
}

/** The second line of a shelf row for a document with open suggestions or a ledger with proposals. The server counts proposals, not their items. */
export function suggestionsLine(open: number, kind: string, isLedger: boolean): string | null {
  if (open <= 0) return null;
  if (isLedger) return `${open} ${open === 1 ? "proposal waits" : "proposals wait"}`;
  if (kind !== "markdown" && kind !== "blocks" && kind !== "code" && kind !== "json" && kind !== "csv") return null;
  return open === 1 ? "A suggestion waits" : `${open} suggestions wait`;
}
