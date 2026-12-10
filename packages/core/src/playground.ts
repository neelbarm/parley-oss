/**
 * Ownership: Playground helpers shared by Convex and both clients (`packages/core/src/playground.ts`):
 * the lede of a text kind, the live-object thumbnail shape, the per-author "since you looked" tally and its
 * change line, the On-the-table pick, live node ids, and the B8 storage budgets.
 */

import type { LiveArtifactKind, ParticipantHandle } from "./constants";
import { SCHEMA_V2_LIMITS } from "./constants";
import type { LiveChange } from "./live/engine";
import { liveClampSentence, liveName } from "./live/summary";
import type { LiveDoc } from "./live/schema";
import { indexLiveDoc, isLiveContainer, liveCounts } from "./live/tree";

/**
 * B8 storage budgets.
 * - A change row keeps its ops JSON (with before-images) while it is among the last 50 versions
 *   and the object's kept ops stay under `opsBudgetBytes`; older rows keep only the sentence.
 * - A single change is never split. One larger than `opsRowMaxBytes` (not reachable at the kind
 *   caps; a 300-node replace with full notes is about 0.3 MB) keeps only its sentence.
 */
export const PLAYGROUND_LIMITS = {
  opsBudgetBytes: 1_000_000,
  opsRowMaxBytes: 900_000,
  scrubVersions: 50,
  /** At most 60 live objects. */
  liveObjectsMax: 60,
  shapeNodes: 24,
  shapeTextChars: 48,
  tableMac: 3,
  tableIphone: 2,
  ledeChars: SCHEMA_V2_LIMITS.ledeChars,
  thumbBytes: SCHEMA_V2_LIMITS.thumbBytes,
} as const;

// ---------------------------------------------------------------------------------------------
// Live node ids
// ---------------------------------------------------------------------------------------------

/** The id the server gives the `index`-th op's new node in `version`: "12.3". Unique forever. */
export function liveNodeId(version: number, index: number): string {
  return `${version}.${index}`;
}

/**
 * True when `id` has the server's id form and names a version at or before `headVersion`: a node
 * that could have existed. A made-up parent id fails this and is refused instead of going to Loose.
 */
export function liveIdCouldHaveExisted(id: string, headVersion: number): boolean {
  const m = /^(\d{1,9})\.(\d{1,4})$/.exec(id);
  if (!m) return false;
  const v = Number(m[1]);
  return v >= 1 && v <= headVersion;
}

/** How many recently removed node ids an object remembers (B8 review N14). */
export const LIVE_REMOVED_IDS_KEPT = 600;

/**
 * B8 review N14: the ids a change removed join the object's recently-removed list (newest last, at
 * most 600) and ids it brought back leave it. An add under one of these goes to Loose; an add under
 * any other unknown id, a guessed "1.97" included, is refused (`UNKNOWN_PARENT`).
 */
export function liveRemovedIdsAfter(
  previous: readonly string[],
  patches: ReadonlyArray<{ id: string; before: unknown; after: unknown }>,
): string[] {
  const back = new Set(patches.filter((p) => p.before === null && p.after !== null).map((p) => p.id));
  const gone = patches.filter((p) => p.before !== null && p.after === null).map((p) => p.id);
  const goneSet = new Set(gone);
  const kept = previous.filter((id) => !back.has(id) && !goneSet.has(id));
  return [...kept, ...gone].slice(-LIVE_REMOVED_IDS_KEPT);
}

// ---------------------------------------------------------------------------------------------
// Lede
// ---------------------------------------------------------------------------------------------

const LEDE_KINDS = new Set<string>(["markdown", "blocks", "csv", "json", "code"]);

function collapse(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

/**
 * B8 review S1: the lede is read from at most this many characters of a text artifact (uploads
 * already read only 4 KB), so a 200 KB post costs the same as an 8 KB one. Blocks are parsed whole.
 */
export const LEDE_SOURCE_CHARS = 8 * 1024;

function stripMarkdown(md: string): string {
  // Link patterns are bounded and never cross a line, so they run in linear time on any input
  // (unbounded `[^\]]*` was quadratic on a run of unclosed "[").
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[([^\]\n]{0,200})\]\([^)\n]{0,500}\)/g, "$1")
    .replace(/\[([^\]\n]{0,200})\]\([^)\n]{0,500}\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/[*_`~]+/g, "");
}

function blocksText(json: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  const blocks = (parsed as { blocks?: unknown }).blocks;
  if (!Array.isArray(blocks)) return null;
  const parts: string[] = [];
  for (const b of blocks as Array<Record<string, unknown>>) {
    if (!b || typeof b !== "object") continue;
    if (typeof b.title === "string") parts.push(b.title);
    if (typeof b.text === "string") parts.push(b.text);
    if (Array.isArray(b.items)) {
      for (const it of b.items as Array<Record<string, unknown>>) {
        if (it && typeof it.text === "string") parts.push(it.text);
        else if (it && typeof it.label === "string") parts.push(it.label);
      }
    }
    if (Array.isArray(b.headers)) parts.push((b.headers as unknown[]).filter((h) => typeof h === "string").join(", "));
    if (parts.join(" ").length > PLAYGROUND_LIMITS.ledeChars * 2) break;
  }
  return parts.join(" ");
}

/**
 * The first 240 characters of a text artifact's plain text, written
 * when a version is created. Null for kinds that are not text, or with no text.
 */
export function artifactLede(kind: string, content: string): string | null {
  if (!LEDE_KINDS.has(kind)) return null;
  const head = kind === "blocks" ? content : content.slice(0, LEDE_SOURCE_CHARS);
  const raw = kind === "blocks" ? blocksText(content) : kind === "markdown" ? stripMarkdown(head) : head;
  if (raw === null) return null;
  const text = collapse(raw);
  if (text.length === 0) return null;
  if (text.length <= PLAYGROUND_LIMITS.ledeChars) return text;
  let cut = text.slice(0, PLAYGROUND_LIMITS.ledeChars - 1);
  // B9 review N4: never end on half of a surrogate pair (an emoji cut in two).
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  const space = cut.lastIndexOf(" ");
  return `${(space > PLAYGROUND_LIMITS.ledeChars / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

// ---------------------------------------------------------------------------------------------
// Live thumbnail shape
// ---------------------------------------------------------------------------------------------

export type LiveShapeNode = {
  depth: number;
  /** Index into `nodes` of the parent, -1 at the top level. Parents always come first. */
  parent: number;
  author: ParticipantHandle;
  unseen: boolean;
  text: string;
  done?: boolean;
};

export type LiveShape = {
  version: number;
  items: number;
  containers: number;
  loose: number;
  unseen: number;
  nodes: LiveShapeNode[];
};

function clip(text: string): string {
  const max = PLAYGROUND_LIMITS.shapeTextChars;
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/**
 * The thumbnail of a live object: at most 24 nodes, parents
 * before children, so a client draws a map's real shape, a board's first columns and cards, or a
 * list's first rows without the full doc. Loose nodes are counted, never drawn.
 * - map: level by level, siblings taken in turn across parents so every branch shows.
 * - board: up to 6 columns with up to 3 cards each.
 * - list: rows and sections in reading order.
 */
export function liveShape(doc: LiveDoc, max: number = PLAYGROUND_LIMITS.shapeNodes): LiveShape {
  const index = indexLiveDoc(doc);
  const unseen = new Set(doc.unseen);
  const counts = liveCounts(doc.kind, doc);
  const chosen = new Set<string>();

  if (doc.kind === "board") {
    const cols = (index.children.get(null) ?? []).slice(0, 6);
    for (const c of cols) chosen.add(c.id);
    for (const c of cols) {
      for (const card of (index.children.get(c.id) ?? []).slice(0, 3)) {
        if (chosen.size >= max) break;
        chosen.add(card.id);
      }
    }
  } else if (doc.kind === "list") {
    const walk = (parent: string | null): void => {
      for (const n of index.children.get(parent) ?? []) {
        if (chosen.size >= max) return;
        chosen.add(n.id);
        walk(n.id);
      }
    };
    walk(null);
  } else {
    let level: Array<string | null> = [null];
    while (level.length > 0 && chosen.size < max) {
      const groups = level.map((p) => [...(index.children.get(p) ?? [])]);
      const next: string[] = [];
      let took = true;
      while (took && chosen.size < max) {
        took = false;
        for (const g of groups) {
          const n = g.shift();
          if (!n) continue;
          took = true;
          chosen.add(n.id);
          next.push(n.id);
          if (chosen.size >= max) break;
        }
      }
      level = next;
    }
  }

  // Emit in reading order (depth first), parents before children.
  const nodes: LiveShapeNode[] = [];
  const emit = (parent: string | null, parentIdx: number, depth: number): void => {
    for (const n of index.children.get(parent) ?? []) {
      if (!chosen.has(n.id)) continue;
      const at = nodes.length;
      nodes.push({
        depth,
        parent: parentIdx,
        author: n.author,
        unseen: unseen.has(n.id),
        text: clip(n.text),
        ...(doc.kind === "list" && !isLiveContainer(doc.kind, index, n) ? { done: n.done === true } : {}),
      });
      emit(n.id, at, depth + 1);
    }
  };
  emit(null, -1, 1);
  return {
    version: doc.version,
    items: counts.items,
    containers: counts.containers,
    loose: doc.loose.length,
    unseen: doc.unseen.length,
    nodes,
  };
}

// ---------------------------------------------------------------------------------------------
// Since the owner last looked
// ---------------------------------------------------------------------------------------------

export type SinceSeenEntry = {
  author: ParticipantHandle;
  added: number;
  moved: number;
  changed: number;
  removed: number;
  /** Document versions (a live batch counts its ops instead). */
  versions: number;
};

/** What one live change did, counted for the change line. Restores count as one change. */
export function liveChangeTally(change: Pick<LiveChange, "ops">): Omit<SinceSeenEntry, "author" | "versions"> {
  const t = { added: 0, moved: 0, changed: 0, removed: 0 };
  for (const op of change.ops) {
    if (op.kind === "add" || op.kind === "loose_add") t.added += 1;
    else if (op.kind === "move" || op.kind === "reattach") t.moved += 1;
    else if (op.kind === "edit" || op.kind === "restore") t.changed += 1;
    else t.removed += 1;
  }
  return t;
}

/** Adds one change to the running per-author tally (newest author last). */
export function addSinceSeen(
  prev: readonly SinceSeenEntry[] | undefined,
  author: ParticipantHandle,
  delta: Partial<Omit<SinceSeenEntry, "author">>,
): SinceSeenEntry[] {
  const out = (prev ?? []).map((e) => ({ ...e }));
  let row = out.find((e) => e.author === author);
  if (!row) {
    row = { author, added: 0, moved: 0, changed: 0, removed: 0, versions: 0 };
    out.push(row);
  }
  row.added += delta.added ?? 0;
  row.moved += delta.moved ?? 0;
  row.changed += delta.changed ?? 0;
  row.removed += delta.removed ?? 0;
  row.versions += delta.versions ?? 0;
  return out;
}

function joinParts(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * How many changes by others since the owner looked: the number beside "N new" on the shelf. It counts what
 * `playgroundChangeLine` counts (a live batch its ops, a text or file kind its versions), so the number and the
 * line cannot disagree. The owner's own changes are never news.
 */
export function playgroundChangeCount(sinceSeen: readonly SinceSeenEntry[] | undefined): number {
  let n = 0;
  for (const e of sinceSeen ?? []) {
    if (e.author === "owner") continue;
    n += e.added + e.moved + e.changed + e.removed + e.versions;
  }
  return n;
}

/**
 * The table's change line: "5 new since 9:10", "2 moved and 1 new since 9:10",
 * "3 new from Muse since 9:10", "2 new versions since 9:10". Null when nothing changed.
 */
export function playgroundChangeLine(
  sinceSeen: readonly SinceSeenEntry[] | undefined,
  options: { sinceLabel: string; only?: ParticipantHandle },
): string | null {
  const t = { added: 0, moved: 0, changed: 0, removed: 0, versions: 0 };
  for (const e of sinceSeen ?? []) {
    if (e.author === "owner") continue;
    if (options.only !== undefined && e.author !== options.only) continue;
    t.added += e.added;
    t.moved += e.moved;
    t.changed += e.changed;
    t.removed += e.removed;
    t.versions += e.versions;
  }
  const parts: string[] = [];
  if (t.moved) parts.push(`${t.moved} moved`);
  if (t.changed) parts.push(`${t.changed} changed`);
  if (t.added) parts.push(`${t.added} new`);
  if (t.removed) parts.push(`${t.removed} removed`);
  if (t.versions) parts.push(`${t.versions} new ${t.versions === 1 ? "version" : "versions"}`);
  if (parts.length === 0) return null;
  const from = options.only ? ` from ${liveName(options.only)}` : "";
  return liveClampSentence(`${joinParts(parts)}${from} since ${options.sinceLabel}`);
}

// ---------------------------------------------------------------------------------------------
// On the table
// ---------------------------------------------------------------------------------------------

export type TableCandidate = {
  lastChangeAt: number | null;
  lastChangeBy: ParticipantHandle | null;
  ownerSeenAt: number | null;
};

/**
 * True when someone else changed the object since the owner last looked. An object
 * with no `lastChangeAt` (written before B8) counts as seen. An open proposal alone does not count
 * (D2 ruling 3).
 */
export function changedSinceSeen(item: TableCandidate): boolean {
  if (item.lastChangeAt === null || item.lastChangeBy === null) return false;
  if (item.lastChangeBy === "owner") return false;
  return item.lastChangeAt > (item.ownerSeenAt ?? 0);
}

/** On the table: changed by someone else since the owner looked, newest first, at most `max` (3 Mac, 2 iPhone). */
export function onTheTable<T extends TableCandidate>(items: readonly T[], max: number = PLAYGROUND_LIMITS.tableMac): T[] {
  return items
    .filter(changedSinceSeen)
    .sort((a, b) => (b.lastChangeAt ?? 0) - (a.lastChangeAt ?? 0))
    .slice(0, max);
}

// ---------------------------------------------------------------------------------------------
// Sentences written with a version
// ---------------------------------------------------------------------------------------------

const KIND_NOUN: Record<LiveArtifactKind, string> = { map: "map", board: "board", list: "list" };

/** The first version of a live object: "You started this map.", "You started this board with 4." */
export function liveCreatedSummary(kind: LiveArtifactKind, author: ParticipantHandle, added: number): string {
  const tail = added > 0 ? ` with ${added}` : "";
  return liveClampSentence(`${liveName(author)} started this ${KIND_NOUN[kind]}${tail}.`);
}

/** `lastChangeSummary` for a version of a text or file artifact: "Muse made this.", "Muse wrote version 3." */
export function documentVersionSummary(author: ParticipantHandle, n: number): string {
  return n <= 1 ? `${liveName(author)} made this.` : `${liveName(author)} wrote version ${n}.`;
}

// ---------------------------------------------------------------------------------------------
// Client-drawn thumbnails
// ---------------------------------------------------------------------------------------------

/** Kinds whose versions may carry a client-drawn thumbnail: images, video posters, PDF first pages. */
export const THUMB_KINDS = ["image", "video", "pdf"] as const;

/**
 * The thumbnail's type by its bytes: a JPEG (SOI then a marker) or a WebP (RIFF....WEBPVP8).
 * Anything else, or more than 24 KB, or nothing at all, is null.
 */
export function sniffThumbBytes(b: Uint8Array): "image/jpeg" | "image/webp" | null {
  if (b.length < 12 || b.length > PLAYGROUND_LIMITS.thumbBytes) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  const ascii = (at: number, s: string) => [...s].every((c, i) => b[at + i] === c.charCodeAt(0));
  if (ascii(0, "RIFF") && ascii(8, "WEBP") && b.length >= 16 && ascii(12, "VP8")) return "image/webp";
  return null;
}
