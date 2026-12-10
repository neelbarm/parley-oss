/**
 * Ownership: Block/paragraph diff, 3-way rebase + selective compose for text artifacts,
 * and bounded room ledger digests (`packages/core/src/proposals.ts`).
 * Pure TS only (no DOM/React/runtime dependencies).
 */

import type { InlineArtifactKind, ParticipantHandle } from "./constants";
import { UNTRUSTED_DATA_NOTICE } from "./copy";
import { liveAuthorType, type LiveAuthorType } from "./live/read";
import { LEDGER_SECTION_TITLES, liveNoteBy, liveTextBy, type LiveDoc, type LiveNode } from "./live/schema";
import { indexLiveDoc, isLiveContainer, liveChildren } from "./live/tree";
import {
  blocksArtifactSchema,
  validateArtifactContent,
  type Block,
  type ValidationIssue,
} from "./schemas";

export const DOCUMENT_PROPOSAL_KINDS = ["blocks", "markdown", "code", "json", "csv"] as const;

export const LEDGER_DIGEST_LIMITS = {
  maxRows: 40,
  maxBytes: 4096,
} as const;

export type DiffOp = "replace" | "add" | "remove";

export type DiffConflictReason =
  | "both_edited"
  | "deleted_in_current"
  | "edited_in_current"
  | "concurrent_insert";

export type DiffItem = {
  index: number;
  op: DiffOp;
  unitKind: string;
  currentIndex: number | null;
  proposedIndex: number | null;
  before: string | null;
  after: string | null;
  beforeText: string | null;
  afterText: string | null;
  base: string | null;
  conflict: boolean;
  conflictReason: DiffConflictReason | null;
};

export type DiffConflict = {
  index: number;
  reason: DiffConflictReason;
  before: string | null;
  after: string | null;
  base: string | null;
};

export type DocDiffResult = {
  kind: InlineArtifactKind;
  rebased: boolean;
  /**
   * True when the changed stretch was too large to align exactly within `DOC_DIFF_LIMITS`, so its
   * units were paired by position (still a correct diff and compose, just coarser items).
   */
  coarse: boolean;
  items: DiffItem[];
  conflicts: DiffConflict[];
};

export type DocComposeInput = {
  kind: InlineArtifactKind;
  current: string;
  proposed: string;
  base?: string | null;
  /** Zero-based indices into `diffDocument(...).items`. Omit to accept every item. */
  items?: readonly number[];
  /** How to resolve conflicted selected items. Defaults to `"take_proposed"`. */
  onConflict?: "take_proposed" | "keep_current";
};

export type DocComposeResult =
  | {
      ok: true;
      content: string;
      appliedItems: number[];
      skippedItems: number[];
      conflicts: DiffConflict[];
      rebased: boolean;
    }
  | {
      ok: false;
      error: string;
      issues?: ValidationIssue[];
    };

type DocUnit = {
  unitKind: string;
  canonical: string;
  display: string;
  identityTokens: Set<string>;
  block?: Block;
};

function tokenize(text: string): Set<string> {
  const tokens = new Set<string>();
  const words = text
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((w) => w.length > 0);
  for (const w of words) {
    tokens.add(w);
  }
  return tokens;
}

function formatBlockDisplay(b: Block): string {
  switch (b.type) {
    case "heading":
      return `${"#".repeat(b.level ?? 2)} ${b.text}`;
    case "text":
      return b.text;
    case "checklist":
      return b.items.map((it) => `${it.done ? "[x]" : "[ ]"} ${it.text}`).join("\n");
    case "table": {
      const header = b.headers.join(" | ");
      const rows = b.rows.map((r) => r.join(" | "));
      return [header, ...rows].join("\n");
    }
    case "callout": {
      const prefix = b.title ? `[${b.tone ?? "info"}] ${b.title}: ` : `[${b.tone ?? "info"}] `;
      return `${prefix}${b.text}`;
    }
    case "link_list":
      return b.items.map((it) => `- ${it.label} (${it.url})`).join("\n");
    case "draft": {
      const parts: string[] = [];
      if (b.recipient) parts.push(`To: ${b.recipient}`);
      if (b.subject) parts.push(`Subject: ${b.subject}`);
      parts.push(b.text);
      return parts.join("\n");
    }
    case "report":
      return b.text;
  }
}

function blockIdentityTokens(b: Block): Set<string> {
  const displayTokens = tokenize(formatBlockDisplay(b));
  if (b.type === "checklist") {
    for (const item of b.items) {
      displayTokens.add(`checklist_id:${item.id}`);
    }
  } else if (b.type === "table") {
    for (const h of b.headers) {
      displayTokens.add(`table_hdr:${h.toLowerCase()}`);
    }
  }
  return displayTokens;
}

function splitMarkdownUnits(raw: string): DocUnit[] {
  const normalized = raw.replace(/\r\n/g, "\n");
  if (normalized.trim().length === 0) return [];
  const lines = normalized.split("\n");
  const units: DocUnit[] = [];
  let paraLines: string[] = [];
  let fenceLines: string[] = [];
  let fenceMarker: { char: "`" | "~"; len: number } | null = null;

  const flushParagraph = (): void => {
    while (paraLines.length > 0 && paraLines[0]!.trim() === "") paraLines.shift();
    while (paraLines.length > 0 && paraLines[paraLines.length - 1]!.trim() === "") paraLines.pop();
    if (paraLines.length === 0) return;
    const text = paraLines.join("\n");
    paraLines = [];
    const headingMatch = /^\s{0,3}#{1,6}(?:\s|$)/.test(text) && !text.includes("\n");
    units.push({
      unitKind: headingMatch ? "heading" : "paragraph",
      canonical: text,
      display: text,
      identityTokens: tokenize(text),
    });
  };

  for (const line of lines) {
    if (fenceMarker !== null) {
      fenceLines.push(line);
      const closeRe = new RegExp(`^\\s{0,3}${fenceMarker.char}{${fenceMarker.len},}\\s*$`);
      if (closeRe.test(line)) {
        const codeText = fenceLines.join("\n");
        units.push({
          unitKind: "code",
          canonical: codeText,
          display: codeText,
          identityTokens: tokenize(codeText),
        });
        fenceLines = [];
        fenceMarker = null;
      }
      continue;
    }

    const openMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (openMatch) {
      flushParagraph();
      const marker = openMatch[1]!;
      fenceMarker = { char: marker[0] as "`" | "~", len: marker.length };
      fenceLines = [line];
      continue;
    }

    if (line.trim() === "") {
      flushParagraph();
      continue;
    }

    if (/^\s{0,3}#{1,6}(?:\s|$)/.test(line)) {
      flushParagraph();
      const trimmedHeading = line;
      units.push({
        unitKind: "heading",
        canonical: trimmedHeading,
        display: trimmedHeading,
        identityTokens: tokenize(trimmedHeading),
      });
      continue;
    }

    paraLines.push(line);
  }

  if (fenceLines.length > 0) {
    const codeText = fenceLines.join("\n");
    units.push({
      unitKind: "code",
      canonical: codeText,
      display: codeText,
      identityTokens: tokenize(codeText),
    });
  }
  flushParagraph();
  return units;
}

function parseUnits(kind: InlineArtifactKind, raw: string): { units: DocUnit[]; validBlocks: boolean } {
  if (kind === "blocks") {
    try {
      const parsed = JSON.parse(raw) as unknown;
      const result = blocksArtifactSchema.safeParse(parsed);
      if (result.success) {
        return {
          validBlocks: true,
          units: result.data.blocks.map((block) => ({
            unitKind: block.type,
            canonical: JSON.stringify(block),
            display: formatBlockDisplay(block),
            identityTokens: blockIdentityTokens(block),
            block,
          })),
        };
      }
    } catch {
      // Fallback below keeps diffing resilient if malformed raw input reaches diff.
    }
    return {
      validBlocks: false,
      units: [{ unitKind: "raw", canonical: raw, display: raw, identityTokens: tokenize(raw) }],
    };
  }

  if (kind === "markdown") {
    return { validBlocks: true, units: splitMarkdownUnits(raw) };
  }

  if (kind === "json") {
    try {
      const canonical = JSON.stringify(JSON.parse(raw), null, 2);
      return {
        validBlocks: true,
        units: [{ unitKind: "json", canonical, display: canonical, identityTokens: tokenize(canonical) }],
      };
    } catch {
      return {
        validBlocks: false,
        units: [{ unitKind: "json", canonical: raw, display: raw, identityTokens: tokenize(raw) }],
      };
    }
  }

  // code and csv split by line so single-line edits and additions stay granular.
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  return {
    validBlocks: true,
    units: lines.map((line) => ({
      unitKind: "line",
      canonical: line,
      display: line,
      identityTokens: tokenize(line),
    })),
  };
}

function serializeUnits(kind: InlineArtifactKind, units: DocUnit[]): string {
  if (kind === "blocks") {
    const blocks = units.map((u) => {
      if (u.block) return u.block;
      return JSON.parse(u.canonical) as Block;
    });
    return JSON.stringify({ blocks });
  }
  if (kind === "markdown") {
    return units.map((u) => u.canonical).join("\n\n");
  }
  if (kind === "json") {
    return units[0]?.canonical ?? "";
  }
  return units.map((u) => u.canonical).join("\n");
}

function unitSimilarity(a: DocUnit, b: DocUnit, kind: InlineArtifactKind): number {
  if (a.canonical === b.canonical) return 1;
  if (kind === "blocks" && a.unitKind !== b.unitKind) {
    return 0;
  }

  // Checklist identity overlap by stable item id gets strong priority.
  if (a.block?.type === "checklist" && b.block?.type === "checklist") {
    const aIds = new Set(a.block.items.map((it) => it.id));
    let sharedIds = 0;
    for (const it of b.block.items) {
      if (aIds.has(it.id)) sharedIds += 1;
    }
    if (sharedIds > 0) {
      const denom = Math.max(a.block.items.length, b.block.items.length);
      return 0.6 + 0.4 * (sharedIds / denom);
    }
  }

  let shared = 0;
  for (const tok of a.identityTokens) {
    if (b.identityTokens.has(tok)) shared += 1;
  }
  const union = a.identityTokens.size + b.identityTokens.size - shared;
  const jaccard = union > 0 ? shared / union : 0;
  const kindBonus = a.unitKind === b.unitKind ? 0.15 : 0;
  return Math.min(0.99, jaccard + kindBonus);
}

type AlignAEntry =
  | { status: "same"; targetIdx: number }
  | { status: "replace"; targetIdx: number }
  | { status: "delete" };

/**
 * Work bounds for one alignment (B10 review). A Convex mutation gets 1 s of user code (Convex limits
 * page; memory is bounded too) and an array holds at most 8,192 elements. Unbounded, two 5,000-line
 * files took seconds and hundreds of MB. `lcsCells`: the m x n LCS table (4 bytes a cell) of the
 * stretch left after trimming the common ends. `pairCells`: the similarity pairing of one gap
 * between anchors. Over either, units are paired by position. `items`: the most items a diff
 * returns (`resolve` stores the accepted ones); past it, each run of adjacent changes is one item,
 * then runs are grouped in order. At these bounds the slowest exact case measured near the 200 KB
 * cap (five unequal gaps of prose, rebased) took about 140 ms on a Mac.
 */
export const DOC_DIFF_LIMITS = { lcsCells: 500_000, pairCells: 20_000, items: 1_000 } as const;

type Alignment = {
  coarse: boolean;
  mapA: AlignAEntry[];
  /** Slots `0..a.length`: slot `0` inserts before `a[0]`, slot `k` (`1..a.length`) inserts after `a[k-1]`. */
  insertsBySlot: number[][];
};

function computeLcsAnchors(a: readonly DocUnit[], b: readonly DocUnit[]): Array<[number, number]> {
  const m = a.length;
  const n = b.length;
  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    const row = dp[i]!;
    const nextRow = dp[i + 1]!;
    for (let j = n - 1; j >= 0; j--) {
      if (a[i]!.canonical === b[j]!.canonical) {
        row[j] = nextRow[j + 1]! + 1;
      } else {
        const down = nextRow[j]!;
        const right = row[j + 1]!;
        row[j] = down >= right ? down : right;
      }
    }
  }
  const anchors: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i]!.canonical === b[j]!.canonical) {
      anchors.push([i, j]);
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return anchors;
}

function pairGapUnits(
  a: readonly DocUnit[],
  b: readonly DocUnit[],
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
  kind: InlineArtifactKind,
  mapA: AlignAEntry[],
  insertsBySlot: number[][],
): boolean {
  const aLen = aEnd - aStart;
  const bLen = bEnd - bStart;
  if (aLen === 0 && bLen === 0) return false;

  if (aLen === 0) {
    for (let j = bStart; j < bEnd; j++) {
      insertsBySlot[aStart]!.push(j);
    }
    return false;
  }
  if (bLen === 0) {
    for (let i = aStart; i < aEnd; i++) {
      mapA[i] = { status: "delete" };
    }
    return false;
  }

  // Too large to pair by similarity within the work bound: pair by position, then the rest.
  if (aLen * bLen > DOC_DIFF_LIMITS.pairCells) {
    const k = Math.min(aLen, bLen);
    for (let i = 0; i < k; i++) mapA[aStart + i] = { status: "replace", targetIdx: bStart + i };
    for (let i = k; i < aLen; i++) mapA[aStart + i] = { status: "delete" };
    for (let j = k; j < bLen; j++) insertsBySlot[aEnd]!.push(bStart + j);
    return true;
  }

  // Same-size compatible gaps align positionally unless clearly unrelated block types.
  if (aLen === bLen) {
    let allCompatible = true;
    for (let k = 0; k < aLen; k++) {
      const ua = a[aStart + k]!;
      const ub = b[bStart + k]!;
      if (kind === "blocks" && ua.unitKind !== ub.unitKind) {
        allCompatible = false;
        break;
      }
    }
    if (allCompatible) {
      for (let k = 0; k < aLen; k++) {
        mapA[aStart + k] = { status: "replace", targetIdx: bStart + k };
      }
      return false;
    }
  }

  // Sequence DP maximizes paired similarity within the gap.
  const dp: number[][] = Array.from({ length: aLen + 1 }, () => Array(bLen + 1).fill(0));
  for (let i = aLen - 1; i >= 0; i--) {
    for (let j = bLen - 1; j >= 0; j--) {
      let best = Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
      const sim = unitSimilarity(a[aStart + i]!, b[bStart + j]!, kind);
      if (sim >= 0.2) {
        best = Math.max(best, sim + dp[i + 1]![j + 1]!);
      }
      dp[i]![j] = best;
    }
  }

  let i = 0;
  let j = 0;
  while (i < aLen && j < bLen) {
    const sim = unitSimilarity(a[aStart + i]!, b[bStart + j]!, kind);
    const takeMatch = sim >= 0.2 ? sim + dp[i + 1]![j + 1]! : -1;
    if (takeMatch >= dp[i + 1]![j]! && takeMatch >= dp[i]![j + 1]! && takeMatch > 0) {
      mapA[aStart + i] = { status: "replace", targetIdx: bStart + j };
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      mapA[aStart + i] = { status: "delete" };
      i += 1;
    } else {
      insertsBySlot[aStart + i]!.push(bStart + j);
      j += 1;
    }
  }
  while (i < aLen) {
    mapA[aStart + i] = { status: "delete" };
    i += 1;
  }
  while (j < bLen) {
    insertsBySlot[aEnd]!.push(bStart + j);
    j += 1;
  }
  return false;
}

function alignUnits(a: readonly DocUnit[], b: readonly DocUnit[], kind: InlineArtifactKind): Alignment {
  const mapA: AlignAEntry[] = Array.from({ length: a.length }, () => ({ status: "delete" as const }));
  const insertsBySlot: number[][] = Array.from({ length: a.length + 1 }, () => []);

  // The common ends belong to a longest common subsequence: match them first, so a small edit in
  // a large text aligns exactly with a small table.
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre]!.canonical === b[pre]!.canonical) {
    mapA[pre] = { status: "same", targetIdx: pre };
    pre += 1;
  }
  let suf = 0;
  while (
    suf < a.length - pre &&
    suf < b.length - pre &&
    a[a.length - 1 - suf]!.canonical === b[b.length - 1 - suf]!.canonical
  ) {
    mapA[a.length - 1 - suf] = { status: "same", targetIdx: b.length - 1 - suf };
    suf += 1;
  }
  const aEnd = a.length - suf;
  const bEnd = b.length - suf;

  let coarse = false;
  const anchors: Array<[number, number]> = [];
  if ((aEnd - pre) * (bEnd - pre) <= DOC_DIFF_LIMITS.lcsCells) {
    for (const [i, j] of computeLcsAnchors(a.slice(pre, aEnd), b.slice(pre, bEnd))) anchors.push([i + pre, j + pre]);
  } else {
    coarse = true;
  }

  let prevA = pre;
  let prevB = pre;
  for (const [anchorA, anchorB] of anchors) {
    if (pairGapUnits(a, b, prevA, anchorA, prevB, anchorB, kind, mapA, insertsBySlot)) coarse = true;
    mapA[anchorA] = { status: "same", targetIdx: anchorB };
    prevA = anchorA + 1;
    prevB = anchorB + 1;
  }
  if (pairGapUnits(a, b, prevA, aEnd, prevB, bEnd, kind, mapA, insertsBySlot)) coarse = true;

  return { coarse, mapA, insertsBySlot };
}

type MergeSegment =
  | { kind: "keep_current"; currentIdx: number }
  | { kind: "diff_item"; item: DiffItem; proposedIdx: number | null; currentIdx: number | null };

function buildMergePlan(input: {
  kind: InlineArtifactKind;
  current: string;
  proposed: string;
  base?: string | null;
}): {
  rebased: boolean;
  coarse: boolean;
  currentUnits: DocUnit[];
  proposedUnits: DocUnit[];
  segments: MergeSegment[];
  /** Raw item index (the `index` on a segment's item) to the returned item it belongs to. */
  groupOf: number[];
  items: DiffItem[];
  conflicts: DiffConflict[];
} {
  const effectiveBase =
    typeof input.base === "string" && input.base !== input.current ? input.base : input.current;
  const rebased = typeof input.base === "string" && input.base !== input.current;

  const baseParsed = parseUnits(input.kind, effectiveBase);
  const currentParsed = parseUnits(input.kind, input.current);
  const proposedParsed = parseUnits(input.kind, input.proposed);

  const B = baseParsed.units;
  const C = currentParsed.units;
  const P = proposedParsed.units;

  const alignBC = alignUnits(B, C, input.kind);
  const alignBP = alignUnits(B, P, input.kind);

  const segments: MergeSegment[] = [];
  const items: DiffItem[] = [];
  const conflicts: DiffConflict[] = [];

  const pushDiff = (
    params: Omit<DiffItem, "index">,
    proposedIdx: number | null,
    currentIdx: number | null,
  ): void => {
    const index = items.length;
    const item: DiffItem = { index, ...params };
    items.push(item);
    if (item.conflict && item.conflictReason) {
      conflicts.push({
        index,
        reason: item.conflictReason,
        before: item.before,
        after: item.after,
        base: item.base,
      });
    }
    segments.push({ kind: "diff_item", item, proposedIdx, currentIdx });
  };

  for (let slot = 0; slot <= B.length; slot++) {
    const cInserts = alignBC.insertsBySlot[slot]!;
    const pInserts = alignBP.insertsBySlot[slot]!;

    if (cInserts.length === 0 && pInserts.length > 0) {
      for (const pIdx of pInserts) {
        const pu = P[pIdx]!;
        pushDiff(
          {
            op: "add",
            unitKind: pu.unitKind,
            currentIndex: null,
            proposedIndex: pIdx,
            before: null,
            after: pu.canonical,
            beforeText: null,
            afterText: pu.display,
            base: null,
            conflict: false,
            conflictReason: null,
          },
          pIdx,
          null,
        );
      }
    } else if (cInserts.length > 0 && pInserts.length === 0) {
      for (const cIdx of cInserts) {
        segments.push({ kind: "keep_current", currentIdx: cIdx });
      }
    } else if (cInserts.length > 0 && pInserts.length > 0) {
      for (const cIdx of cInserts) {
        segments.push({ kind: "keep_current", currentIdx: cIdx });
      }
      const cCanonicalSet = new Set(cInserts.map((ci) => C[ci]!.canonical));
      for (const pIdx of pInserts) {
        const pu = P[pIdx]!;
        if (cCanonicalSet.has(pu.canonical)) {
          continue;
        }
        pushDiff(
          {
            op: "add",
            unitKind: pu.unitKind,
            currentIndex: null,
            proposedIndex: pIdx,
            before: null,
            after: pu.canonical,
            beforeText: null,
            afterText: pu.display,
            base: null,
            conflict: rebased,
            conflictReason: rebased ? "concurrent_insert" : null,
          },
          pIdx,
          null,
        );
      }
    }

    if (slot === B.length) break;

    const bu = B[slot]!;
    const cEntry = alignBC.mapA[slot]!;
    const pEntry = alignBP.mapA[slot]!;

    if (cEntry.status === "same" && pEntry.status === "same") {
      segments.push({ kind: "keep_current", currentIdx: cEntry.targetIdx });
    } else if (cEntry.status !== "same" && pEntry.status === "same") {
      if (cEntry.status === "replace") {
        segments.push({ kind: "keep_current", currentIdx: cEntry.targetIdx });
      }
    } else if (cEntry.status === "same" && pEntry.status === "replace") {
      const cu = C[cEntry.targetIdx]!;
      const pu = P[pEntry.targetIdx]!;
      if (cu.canonical === pu.canonical) {
        segments.push({ kind: "keep_current", currentIdx: cEntry.targetIdx });
      } else {
        pushDiff(
          {
            op: "replace",
            unitKind: pu.unitKind,
            currentIndex: cEntry.targetIdx,
            proposedIndex: pEntry.targetIdx,
            before: cu.canonical,
            after: pu.canonical,
            beforeText: cu.display,
            afterText: pu.display,
            base: bu.canonical,
            conflict: false,
            conflictReason: null,
          },
          pEntry.targetIdx,
          cEntry.targetIdx,
        );
      }
    } else if (cEntry.status === "same" && pEntry.status === "delete") {
      const cu = C[cEntry.targetIdx]!;
      pushDiff(
        {
          op: "remove",
          unitKind: cu.unitKind,
          currentIndex: cEntry.targetIdx,
          proposedIndex: null,
          before: cu.canonical,
          after: null,
          beforeText: cu.display,
          afterText: null,
          base: bu.canonical,
          conflict: false,
          conflictReason: null,
        },
        null,
        cEntry.targetIdx,
      );
    } else if (cEntry.status === "replace" && pEntry.status === "replace") {
      const cu = C[cEntry.targetIdx]!;
      const pu = P[pEntry.targetIdx]!;
      if (cu.canonical === pu.canonical) {
        segments.push({ kind: "keep_current", currentIdx: cEntry.targetIdx });
      } else {
        pushDiff(
          {
            op: "replace",
            unitKind: pu.unitKind,
            currentIndex: cEntry.targetIdx,
            proposedIndex: pEntry.targetIdx,
            before: cu.canonical,
            after: pu.canonical,
            beforeText: cu.display,
            afterText: pu.display,
            base: bu.canonical,
            conflict: true,
            conflictReason: "both_edited",
          },
          pEntry.targetIdx,
          cEntry.targetIdx,
        );
      }
    } else if (cEntry.status === "replace" && pEntry.status === "delete") {
      const cu = C[cEntry.targetIdx]!;
      pushDiff(
        {
          op: "remove",
          unitKind: cu.unitKind,
          currentIndex: cEntry.targetIdx,
          proposedIndex: null,
          before: cu.canonical,
          after: null,
          beforeText: cu.display,
          afterText: null,
          base: bu.canonical,
          conflict: true,
          conflictReason: "edited_in_current",
        },
        null,
        cEntry.targetIdx,
      );
    } else if (cEntry.status === "delete" && pEntry.status === "replace") {
      const pu = P[pEntry.targetIdx]!;
      pushDiff(
        {
          op: "add",
          unitKind: pu.unitKind,
          currentIndex: null,
          proposedIndex: pEntry.targetIdx,
          before: null,
          after: pu.canonical,
          beforeText: null,
          afterText: pu.display,
          base: bu.canonical,
          conflict: true,
          conflictReason: "deleted_in_current",
        },
        pEntry.targetIdx,
        null,
      );
    }
    // Both deleted in C and P -> already converged, omit.
  }

  const grouped = groupDiffItems(input.kind, segments, items, conflicts);
  return {
    rebased,
    coarse: alignBC.coarse || alignBP.coarse || grouped.grouped,
    currentUnits: C,
    proposedUnits: P,
    segments,
    groupOf: grouped.groupOf,
    items: grouped.items,
    conflicts: grouped.conflicts,
  };
}

/**
 * B10 review: at most `DOC_DIFF_LIMITS.items` items. Under it, items are returned as they are. Over
 * it, adjacent changes (no unchanged unit between them) become one item; if there are still too
 * many, consecutive runs are grouped in order. A grouped item applies or skips all its changes.
 */
function groupDiffItems(
  kind: InlineArtifactKind,
  segments: readonly MergeSegment[],
  raw: readonly DiffItem[],
  rawConflicts: readonly DiffConflict[],
): { grouped: boolean; groupOf: number[]; items: DiffItem[]; conflicts: DiffConflict[] } {
  if (raw.length <= DOC_DIFF_LIMITS.items) {
    return { grouped: false, groupOf: raw.map((i) => i.index), items: [...raw], conflicts: [...rawConflicts] };
  }
  const runOf: number[] = new Array<number>(raw.length);
  let run = -1;
  let prevWasDiff = false;
  for (const seg of segments) {
    if (seg.kind === "keep_current") {
      prevWasDiff = false;
      continue;
    }
    if (!prevWasDiff) run += 1;
    runOf[seg.item.index] = run;
    prevWasDiff = true;
  }
  const runs = run + 1;
  const perGroup = Math.ceil(runs / DOC_DIFF_LIMITS.items);
  const groupOf = runOf.map((r) => Math.floor(r / perGroup));

  const members: DiffItem[][] = [];
  for (const item of raw) (members[groupOf[item.index]!] ??= []).push(item);
  const sep = kind === "markdown" ? "\n\n" : "\n";
  const join = (parts: Array<string | null>): string | null => {
    const kept = parts.filter((x): x is string => x !== null);
    return kept.length > 0 ? kept.join(sep) : null;
  };
  const items: DiffItem[] = [];
  const conflicts: DiffConflict[] = [];
  members.forEach((group, index) => {
    const first = group[0]!;
    const conflicted = group.find((i) => i.conflict);
    const item: DiffItem = {
      index,
      op: group.every((i) => i.op === first.op) ? first.op : "replace",
      unitKind: group.every((i) => i.unitKind === first.unitKind) ? first.unitKind : "mixed",
      currentIndex: group.find((i) => i.currentIndex !== null)?.currentIndex ?? null,
      proposedIndex: group.find((i) => i.proposedIndex !== null)?.proposedIndex ?? null,
      before: join(group.map((i) => i.before)),
      after: join(group.map((i) => i.after)),
      beforeText: join(group.map((i) => i.beforeText)),
      afterText: join(group.map((i) => i.afterText)),
      base: join(group.map((i) => i.base)),
      conflict: conflicted !== undefined,
      conflictReason: conflicted?.conflictReason ?? null,
    };
    items.push(item);
    if (item.conflict && item.conflictReason) {
      conflicts.push({ index, reason: item.conflictReason, before: item.before, after: item.after, base: item.base });
    }
  });
  return { grouped: true, groupOf, items, conflicts };
}

/**
 * Compute a block- (`blocks`), paragraph- (`markdown`), line- (`code`, `csv`), or whole (`json`)
 * diff between `current` and `proposed`, rebasing by block identity when `base` is given.
 */
export function diffDocument(input: {
  kind: InlineArtifactKind;
  current: string;
  proposed: string;
  base?: string | null;
}): DocDiffResult {
  const plan = buildMergePlan(input);
  return {
    kind: input.kind,
    rebased: plan.rebased,
    coarse: plan.coarse,
    items: plan.items,
    conflicts: plan.conflicts,
  };
}

/**
 * Apply a chosen subset of changed items (or all items if `items` is omitted) onto `current`,
 * preserving untouched blocks and concurrent owner edits when `base` is present.
 */
export function composeDocument(input: DocComposeInput): DocComposeResult {
  const plan = buildMergePlan(input);
  const allIndices = new Set(plan.items.map((item) => item.index));

  if (input.items !== undefined) {
    for (const idx of input.items) {
      if (!Number.isInteger(idx) || !allIndices.has(idx)) {
        return {
          ok: false,
          error: `Diff item index ${idx} is out of range`,
          issues: [{ path: "items", message: `Invalid diff item index: ${idx}` }],
        };
      }
    }
  }

  const chosenSet = input.items !== undefined ? new Set(input.items) : allIndices;
  const onConflict = input.onConflict ?? "take_proposed";

  const outUnits: DocUnit[] = [];
  const applied = new Set<number>();

  for (const seg of plan.segments) {
    if (seg.kind === "keep_current") {
      outUnits.push(plan.currentUnits[seg.currentIdx]!);
      continue;
    }

    // `seg.item` is a raw change; the owner picks the (possibly grouped) item it belongs to.
    const { item } = seg;
    const group = plan.groupOf[item.index]!;
    const isSelected = chosenSet.has(group);
    const blockedByConflictPolicy = item.conflict && onConflict === "keep_current";
    const apply = isSelected && !blockedByConflictPolicy;

    if (apply) {
      applied.add(group);
      if (item.op === "replace" || item.op === "add") {
        outUnits.push(plan.proposedUnits[seg.proposedIdx!]!);
      }
    } else {
      if (item.op === "replace" || item.op === "remove") {
        outUnits.push(plan.currentUnits[seg.currentIdx!]!);
      }
    }
  }
  const appliedItems = plan.items.map((i) => i.index).filter((i) => applied.has(i));
  const skippedItems = plan.items.map((i) => i.index).filter((i) => !applied.has(i));

  let serialized: string;
  try {
    serialized = serializeUnits(input.kind, outUnits);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to compose units",
    };
  }

  const validated = validateArtifactContent(input.kind, serialized);
  if (!validated.ok) {
    return {
      ok: false,
      error: validated.error,
      issues: validated.issues,
    };
  }

  return {
    ok: true,
    content: validated.canonicalContent,
    appliedItems,
    skippedItems,
    conflicts: plan.conflicts,
    rebased: plan.rebased,
  };
}

export type LedgerDigestRow = {
  id: string;
  /** The title of the section it sits in; null for a row at the top level (not under a section). */
  section: string | null;
  text: string;
  author: ParticipantHandle;
  author_type: LiveAuthorType;
  done: boolean;
  note?: string;
  note_by?: ParticipantHandle;
  note_author_type?: LiveAuthorType;
  due?: string;
};

/** A section title, with who wrote it as it stands (an accepted rewording can make it an agent's words). */
export type LedgerDigestSection = {
  title: string;
  author: ParticipantHandle;
  author_type: LiveAuthorType;
};

export type LedgerDigest = {
  version: number;
  sections: LedgerDigestSection[];
  rows: LedgerDigestRow[];
  total_rows: number;
  truncated: boolean;
  untrusted_data_notice: string;
};

function utf8Bytes(s: string): number {
  return new TextEncoder().encode(s).byteLength;
}

/**
 * Build a bounded digest of a room ledger (`list` artifact) capped at `maxRows` (40)
 * and `maxBytes` (4096 serialized UTF-8 bytes), preserving `author` and `author_type`
 * and tagging the payload with `UNTRUSTED_DATA_NOTICE`.
 */
export function buildLedgerDigest(input: {
  version: number;
  doc: LiveDoc;
  maxRows?: number;
  maxBytes?: number;
}): LedgerDigest {
  const maxRows = Math.min(LEDGER_DIGEST_LIMITS.maxRows, input.maxRows ?? LEDGER_DIGEST_LIMITS.maxRows);
  const maxBytes = Math.min(LEDGER_DIGEST_LIMITS.maxBytes, input.maxBytes ?? LEDGER_DIGEST_LIMITS.maxBytes);

  const index = indexLiveDoc(input.doc);
  const rootNodes = liveChildren(index, null);
  // B10 review: only containers are sections; a row an agent added at the top level is a row.
  const rootSections = rootNodes.filter((n) => isLiveContainer("list", index, n));
  const topRows = rootNodes.filter((n) => !isLiveContainer("list", index, n));
  const sectionMark = (n: LiveNode): LedgerDigestSection => {
    const author = liveTextBy(n);
    return { title: n.text, author, author_type: liveAuthorType(author) };
  };

  // Order canonical ledger sections first, then any extra section nodes in order.
  const canonicalRank = new Map<string, number>(
    LEDGER_SECTION_TITLES.map((title, idx) => [title, idx]),
  );
  const orderedSections = [...rootSections].sort((a, b) => {
    const ra = canonicalRank.get(a.text);
    const rb = canonicalRank.get(b.text);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return a.order - b.order;
  });

  // Section titles are the owner's and unbounded in number: keep the first ones that fit half the byte
  // budget, so the digest can never be over budget before a single row is added.
  const keptSections: LiveNode[] = [];
  let sectionBytes = 0;
  for (const sec of orderedSections) {
    const cost = utf8Bytes(JSON.stringify(sectionMark(sec))) + 1;
    if (sectionBytes + cost > maxBytes / 2) break;
    sectionBytes += cost;
    keptSections.push(sec);
  }
  const droppedSections = keptSections.length < orderedSections.length;
  const sections = keptSections.map(sectionMark);
  const sectionBuckets: Array<{ section: string | null; sectionIdx: number; rows: readonly LiveNode[] }> = [];
  let totalRows = topRows.length;
  if (topRows.length > 0) sectionBuckets.push({ section: null, sectionIdx: -1, rows: topRows });

  orderedSections.forEach((sec, secIdx) => {
    const children = liveChildren(index, sec.id);
    totalRows += children.length;
    if (children.length > 0 && secIdx < keptSections.length) {
      sectionBuckets.push({ section: sec.text, sectionIdx: secIdx, rows: children });
    }
  });

  const formatRow = (section: string | null, n: LiveNode): LedgerDigestRow => {
    const author = liveTextBy(n);
    const row: LedgerDigestRow = {
      id: n.id,
      section,
      text: n.text,
      author,
      author_type: liveAuthorType(author),
      done: n.done ?? false,
    };
    if (n.note !== undefined) {
      const noteBy = liveNoteBy(n);
      row.note = n.note;
      row.note_by = noteBy;
      row.note_author_type = liveAuthorType(noteBy);
    }
    if (n.due !== undefined) {
      row.due = n.due;
    }
    return row;
  };

  // Pick rows round-robin across sections so no active section is starved under truncation,
  // while stopping cleanly at <= maxRows and <= maxBytes.
  const picked: Array<{ secIdx: number; rowIdx: number; row: LedgerDigestRow }> = [];
  const cursors = sectionBuckets.map(() => 0);

  const buildCandidate = (
    entries: Array<{ secIdx: number; rowIdx: number; row: LedgerDigestRow }>,
    truncatedFlag: boolean,
  ): LedgerDigest => {
    const sorted = [...entries].sort((a, b) =>
      a.secIdx !== b.secIdx ? a.secIdx - b.secIdx : a.rowIdx - b.rowIdx,
    );
    return {
      version: input.version,
      sections,
      rows: sorted.map((e) => e.row),
      total_rows: totalRows,
      truncated: truncatedFlag,
      untrusted_data_notice: UNTRUSTED_DATA_NOTICE,
    };
  };

  let progress = true;
  while (progress && picked.length < maxRows) {
    progress = false;
    for (let bIdx = 0; bIdx < sectionBuckets.length && picked.length < maxRows; bIdx++) {
      const bucket = sectionBuckets[bIdx]!;
      const cursor = cursors[bIdx]!;
      if (cursor >= bucket.rows.length) continue;

      const node = bucket.rows[cursor]!;
      const row = formatRow(bucket.section, node);
      const nextEntries = [...picked, { secIdx: bucket.sectionIdx, rowIdx: cursor, row }];
      const willBeTruncated = droppedSections || nextEntries.length < totalRows;
      const candidate = buildCandidate(nextEntries, willBeTruncated);
      if (utf8Bytes(JSON.stringify(candidate)) <= maxBytes) {
        picked.push({ secIdx: bucket.sectionIdx, rowIdx: cursor, row });
        cursors[bIdx] = cursor + 1;
        progress = true;
      } else {
        // Exhaust this bucket's chance only; a shorter row in another bucket might still fit,
        // or stop cleanly once no bucket can fit inside maxBytes.
        cursors[bIdx] = bucket.rows.length;
      }
    }
  }

  return buildCandidate(picked, droppedSections || picked.length < totalRows);
}
