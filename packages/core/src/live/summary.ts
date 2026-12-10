/**
 * Ownership: Sentences for live objects: the version summary written with each change, the Loose
 * reason, the capsule under the bar and the table's change line (`packages/core/src/live/summary.ts`).
 * Every sentence is <= 160 chars.
 */

import { PARTICIPANT_DEFAULTS, type LiveArtifactKind, type ParticipantHandle } from "../constants";
import type { LiveAppliedOp, LiveChange } from "./engine";
import { LIVE_LIMITS } from "./schema";

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

/** "two" for 2 (up to twelve), digits after. Used inside a breakdown ("two under Food"). */
export function liveCountWord(n: number): string {
  return NUMBER_WORDS[n] ?? String(n);
}

/** The display name for a sentence: "You" for the owner. */
export function liveName(handle: ParticipantHandle): string {
  return handle === "owner" ? "You" : PARTICIPANT_DEFAULTS[handle].displayName;
}

/** "Muse's", "Dots'"; "your" for the owner. */
export function livePossessive(handle: ParticipantHandle): string {
  if (handle === "owner") return "your";
  const name = PARTICIPANT_DEFAULTS[handle].displayName;
  return name.endsWith("s") ? `${name}'` : `${name}'s`;
}

const PLACE_CHARS = 24;

function placeName(text: string | null): string {
  if (text === null) return "";
  return text.length <= PLACE_CHARS ? text : `${text.slice(0, PLACE_CHARS - 1).trimEnd()}…`;
}

/** "under Food", "to Doing", "at the top level", "under a branch you removed". */
function placePhrase(kind: LiveArtifactKind, parentText: string | null, loose: boolean): string {
  if (loose) {
    if (kind === "board") return "to a column you removed";
    if (kind === "list") return "under a section you removed";
    return "under a branch you removed";
  }
  if (parentText === null) return kind === "list" ? "" : "at the top level";
  return kind === "board" ? `to ${placeName(parentText)}` : `under ${placeName(parentText)}`;
}

function joinClauses(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** Hard cap for any sentence: cut at a word and end with an ellipsis. */
export function liveClampSentence(text: string, max: number = LIVE_LIMITS.summaryChars): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

type Tally = { added: number; moved: number; edited: number; reworded: number; ticked: number; unticked: number; removed: number };

function emptyTally(): Tally {
  return { added: 0, moved: 0, edited: 0, reworded: 0, ticked: 0, unticked: 0, removed: 0 };
}

function tallyOps(ops: readonly LiveAppliedOp[]): Tally {
  const t = emptyTally();
  for (const op of ops) {
    if (op.kind === "add" || op.kind === "loose_add") t.added += 1;
    else if (op.kind === "move") t.moved += 1;
    else if (op.kind === "remove" || op.kind === "discard") t.removed += 1;
    else if (op.kind === "edit") {
      if (op.fields.includes("text")) t.reworded += 1;
      else if (op.fields.includes("done") && op.fields.length === 1) {
        if (op.ticked) t.ticked += 1;
        else t.unticked += 1;
      } else t.edited += 1;
    }
  }
  return t;
}

/** One version's ops counted the way the capsule sentence counts them (`reworded` means the text changed). */
export type LiveTally = Tally;

export function liveTallyOps(ops: readonly LiveAppliedOp[]): LiveTally {
  return tallyOps(ops);
}

/** "cards" on a board's first clause ("moved 2 cards"), nothing elsewhere. */
function noun(kind: LiveArtifactKind, n: number, first: boolean): string {
  if (!first || kind !== "board") return "";
  return n === 1 ? " card" : " cards";
}

function tallyClauses(kind: LiveArtifactKind, t: Tally, addPlace: string): string[] {
  const parts: Array<[string, number]> = [];
  if (t.added) parts.push(["added", t.added]);
  if (t.moved) parts.push(["moved", t.moved]);
  if (t.reworded) parts.push(["reworded", t.reworded]);
  if (t.edited) parts.push(["edited", t.edited]);
  if (t.ticked) parts.push(["ticked", t.ticked]);
  if (t.unticked) parts.push(["unticked", t.unticked]);
  if (t.removed) parts.push(["removed", t.removed]);
  // Moves lead on a board ("Muse moved 2 cards and added 1").
  if (kind === "board") parts.sort((a, b) => (a[0] === "moved" ? -1 : b[0] === "moved" ? 1 : 0));
  return parts.map(([verb, n], i) => {
    const place = verb === "added" && addPlace ? ` ${addPlace}` : "";
    return `${verb} ${n}${noun(kind, n, i === 0)}${place}`;
  });
}

/** Groups of adds by place, in first-seen order. */
function addGroups(kind: LiveArtifactKind, ops: readonly LiveAppliedOp[]): Array<{ phrase: string; n: number }> {
  const groups = new Map<string, number>();
  for (const op of ops) {
    let phrase: string | null = null;
    if (op.kind === "add") phrase = placePhrase(kind, op.parentText, false);
    else if (op.kind === "loose_add") phrase = placePhrase(kind, null, true);
    if (phrase === null) continue;
    groups.set(phrase, (groups.get(phrase) ?? 0) + 1);
  }
  return [...groups.entries()].map(([phrase, n]) => ({ phrase, n }));
}

function withPeriod(s: string): string {
  return /[.…]$/.test(s) ? s : `${s}.`;
}

function ownerSentence(kind: LiveArtifactKind, ops: readonly LiveAppliedOp[]): string | null {
  const restore = ops.find((o) => o.kind === "restore");
  if (restore && restore.kind === "restore") return `You restored version ${restore.toVersion}.`;
  if (ops.length > 0 && ops.every((o) => o.kind === "reattach")) {
    const reattach = ops.filter((o): o is Extract<LiveAppliedOp, { kind: "reattach" }> => o.kind === "reattach");
    const authors = new Set(reattach.map((o) => o.author));
    const places = new Set(reattach.map((o) => o.parentText));
    const whose = authors.size === 1 && !authors.has("owner") ? `${livePossessive([...authors][0]!)} ` : "";
    const where = places.size === 1 ? ` ${placePhrase(kind, reattach[0]!.parentText, false)}`.trimEnd() : ` in ${places.size} places`;
    return `You re-attached ${whose}${reattach.length}${where}.`;
  }
  if (ops.length > 0 && ops.every((o) => o.kind === "discard")) {
    return `You discarded ${ops.length} loose.`;
  }
  // Nodes the owner placed on someone's behalf (from a slip): "You added 1 from Dots under Food."
  if (ops.length > 0 && ops.every((o) => o.kind === "add")) {
    const adds = ops.filter((o): o is Extract<LiveAppliedOp, { kind: "add" }> => o.kind === "add");
    const speakers = new Set(adds.map((o) => o.author));
    const places = addGroups(kind, adds);
    if (speakers.size === 1 && !speakers.has("owner") && places.length === 1) {
      const where = places[0]!.phrase ? ` ${places[0]!.phrase}` : "";
      return `You added ${adds.length} from ${liveName(adds[0]!.author)}${where}.`;
    }
  }
  return null;
}

/**
 * The server-written sentence for one version: "Muse added 3: two under Food,
 * one under Costs.", "Muse moved 2 cards and added 1.", "You re-attached Muse's 2 under Costs.",
 * "You restored version 9.", "Instinct reworded 1, accepted by you."
 */
export function liveChangeSummary(kind: LiveArtifactKind, change: Pick<LiveChange, "author" | "acceptedBy" | "ops">): string {
  const subject = liveName(change.author);
  if (change.author === "owner") {
    const special = ownerSentence(kind, change.ops);
    if (special) return liveClampSentence(special);
  }
  const tally = tallyOps(change.ops);
  const groups = addGroups(kind, change.ops);
  const onlyAdds = tally.added > 0 && tally.added === change.ops.filter((o) => o.kind !== "restore").length;
  let body: string;
  if (onlyAdds && groups.length > 1 && groups.length <= 3) {
    const breakdown = groups.map((g) => `${liveCountWord(g.n)} ${g.phrase}`.trimEnd()).join(", ");
    body = `${subject} added ${tally.added}: ${breakdown}`;
    if (body.length > LIVE_LIMITS.summaryChars - 24) body = `${subject} added ${tally.added} in ${groups.length} places`;
  } else if (onlyAdds && groups.length > 3) {
    body = `${subject} added ${tally.added} in ${groups.length} places`;
  } else {
    const place = groups.length === 1 ? groups[0]!.phrase : "";
    const clauses = tallyClauses(kind, tally, place);
    body = clauses.length > 0 ? `${subject} ${joinClauses(clauses)}` : `${subject} made no change`;
  }
  const sentence = change.acceptedBy === "owner" ? `${body}, accepted by you.` : withPeriod(body);
  return liveClampSentence(sentence);
}

/** The Loose tray's sentence: "Muse added 2 under a branch you removed." */
export function liveLooseSentence(kind: LiveArtifactKind, author: ParticipantHandle, count: number): string {
  return liveClampSentence(`${liveName(author)} added ${count} ${placePhrase(kind, null, true)}.`);
}

/** One Loose sentence per author, in tray order, for a doc's Loose entries and their nodes. */
export function liveLooseSentences(
  kind: LiveArtifactKind,
  loose: ReadonlyArray<{ author: ParticipantHandle }>,
): string[] {
  const counts = new Map<ParticipantHandle, number>();
  for (const l of loose) counts.set(l.author, (counts.get(l.author) ?? 0) + 1);
  return [...counts.entries()].map(([author, n]) => liveLooseSentence(kind, author, n));
}

type CapsuleOptions = {
  /** The time the owner last looked, already formatted ("9:10"). */
  sinceLabel: string;
  /** Loose items now in the tray (Mark seen never clears Loose). */
  looseCount?: number;
  /** iPhone: "3 changes since 9:10". */
  compact?: boolean;
  /** Key filter set to one agent: count only that agent's changes. */
  only?: ParticipantHandle;
};

/** Changes since the owner last looked that are someone else's: the owner's own and the ones the owner accepted are not news. */
function othersChanges(changes: ReadonlyArray<Pick<LiveChange, "author" | "acceptedBy" | "ops">>, only?: ParticipantHandle) {
  return changes.filter((c) => c.author !== "owner" && c.acceptedBy !== "owner" && (only === undefined || c.author === only));
}

/**
 * The capsule under the bar: "Muse moved 2 cards and Duet added 1 since
 * 9:10", "Muse added 3 since 9:10. 2 are loose." Null when nobody else changed anything.
 */
export function liveCapsuleSentence(
  kind: LiveArtifactKind,
  changes: ReadonlyArray<Pick<LiveChange, "author" | "acceptedBy" | "ops">>,
  options: CapsuleOptions,
): string | null {
  const mine = othersChanges(changes, options.only);
  const byAuthor = new Map<ParticipantHandle, Tally>();
  for (const c of mine) {
    const t = byAuthor.get(c.author) ?? emptyTally();
    const add = tallyOps(c.ops);
    for (const k of Object.keys(t) as Array<keyof Tally>) t[k] += add[k];
    byAuthor.set(c.author, t);
  }
  const total = [...byAuthor.values()].reduce(
    (s, t) => s + t.added + t.moved + t.edited + t.reworded + t.ticked + t.unticked + t.removed,
    0,
  );
  if (total === 0) return null;
  const loose = options.looseCount ?? 0;
  const looseTail = loose > 0 ? ` ${loose} ${loose === 1 ? "is" : "are"} loose.` : "";
  if (options.compact) {
    return liveClampSentence(`${total} ${total === 1 ? "change" : "changes"} since ${options.sinceLabel}${looseTail ? `.${looseTail}` : ""}`);
  }
  let first = true;
  const authorClauses = [...byAuthor.entries()].map(([author, t]) => {
    const clauses = tallyClauses(kind, t, "");
    const sum = t.added + t.moved + t.edited + t.reworded + t.ticked + t.unticked + t.removed;
    const head =
      clauses.length <= 2
        ? joinClauses(clauses.map((c, i) => (i === 0 && !first ? c.replace(/ cards?\b/, "") : c)))
        : `made ${sum} changes`;
    first = false;
    return `${liveName(author)} ${head}`;
  });
  const body = `${joinClauses(authorClauses)} since ${options.sinceLabel}`;
  return liveClampSentence(looseTail ? `${body}.${looseTail}` : body);
}

/**
 * The change line on the table: "5 new since 9:10", "2 moved and 1 new since 9:10",
 * "3 new from Muse since 9:10". Null when nothing changed.
 */
export function liveTableChangeLine(
  changes: ReadonlyArray<Pick<LiveChange, "author" | "acceptedBy" | "ops">>,
  options: { sinceLabel: string; only?: ParticipantHandle },
): string | null {
  const t = emptyTally();
  for (const c of othersChanges(changes, options.only)) {
    const add = tallyOps(c.ops);
    for (const k of Object.keys(t) as Array<keyof Tally>) t[k] += add[k];
  }
  const parts: string[] = [];
  if (t.moved) parts.push(`${t.moved} moved`);
  const changed = t.edited + t.reworded + t.ticked + t.unticked;
  if (changed) parts.push(`${changed} changed`);
  if (t.added) parts.push(`${t.added} new`);
  if (t.removed) parts.push(`${t.removed} removed`);
  if (parts.length === 0) return null;
  const from = options.only ? ` from ${liveName(options.only)}` : "";
  return liveClampSentence(`${joinClauses(parts)}${from} since ${options.sinceLabel}`);
}
