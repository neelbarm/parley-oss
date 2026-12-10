// Ownership: the pure side of the result reader — arranges a text with core's `presentReport` (never rewriting it), checks nothing was
// lost, and gives the dark hero its colours. Lead text is data: nothing here builds markup from it.
import {
  lettersOf,
  presentReport,
  reportLetters,
  v6Colors,
  type Amount,
  type Block,
  type Figure,
  type Report,
  type RBlock,
  type Section,
} from "@parley/core";
import type { CSSProperties } from "react";

export type Credited = readonly { handle: string; name: string }[];
export type Arranged = { report: Report; /** False when the text could not be arranged (plain, or the nothing-lost check failed). */ arranged: boolean };

/** One paragraph per blank-line block: what the reader shows when the parse cannot be trusted. */
export function plainReport(text: string): Report {
  const paras = text.split(/\r\n|\r|\n/).reduce<string[][]>(
    (acc, line) => {
      if (line.trim() === "") acc.push([]);
      else acc[acc.length - 1]!.push(line.trimEnd());
      return acc;
    },
    [[]],
  );
  const blocks: RBlock[] = paras.filter((p) => p.length > 0).map((p) => ({ type: "para", spans: [{ t: "text", text: p.join("\n") }] }));
  return { figures: [], sections: [{ blocks }], plain: true };
}

/**
 * The arranged page for a text. The client runs core's own nothing-lost check again and falls back to plain
 * paragraphs when it fails or when the parse itself threw.
 */
export function arrange(text: string, credited: Credited): Arranged {
  // A small bounded cache: the room card's excerpt, the shelf miniature and the reader all ask for the same text, and a live page
  // re-renders on every Convex update with fresh (equal) arrays. A 50 KB parse is about 10 ms, so it runs once per text.
  const key = `${credited.map((c) => `${c.handle}\u0000${c.name}`).join("\u0001")}\u0002${text}`;
  const hit = ARRANGED.get(key);
  if (hit) {
    ARRANGED.delete(key);
    ARRANGED.set(key, hit);
    return hit;
  }
  const out = arrangeNow(text, credited);
  ARRANGED.set(key, out);
  if (ARRANGED.size > ARRANGED_MAX) ARRANGED.delete(ARRANGED.keys().next().value!);
  return out;
}

const ARRANGED_MAX = 16;
const ARRANGED = new Map<string, Arranged>();

function arrangeNow(text: string, credited: Credited): Arranged {
  try {
    const report = presentReport(text, { credited: [...credited] });
    if (report.plain) return { report, arranged: false };
    if (reportLetters(report).toLowerCase() !== lettersOf(text).toLowerCase()) return { report: plainReport(text), arranged: false };
    return { report, arranged: true };
  } catch {
    return { report: plainReport(text), arranged: false };
  }
}

/** "about $15–30 a year": every part of an amount in the order the lead wrote it. */
export function amountLine(a: Amount, extras: { lead?: string | undefined; note?: string | undefined } = {}): string {
  return [extras.lead, a.qualifier, a.figure, a.unit, extras.note].filter((x): x is string => Boolean(x)).join(" ");
}

/** The spoken form of a figure ("Upfront, about $680–750"). */
export function figureLabel(f: Pick<Figure, "label" | "amount" | "note"> & { lead?: string | undefined }): string {
  return `${f.label}, ${amountLine(f.amount, { lead: f.lead, note: f.note })}`;
}

export function capitalFirst(s: string): string {
  return s.length > 0 ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

export const sectionId = (i: number) => `rd-sec-${i}`;

/** The sections that carry a heading (one chip each); text before the first heading has none. */
export function headedSections(report: Report): { section: Section; index: number }[] {
  return report.sections.flatMap((section, index) => (section.heading ? [{ section, index }] : []));
}

/** "5 points" for a section that is one points list; nothing for the rest. */
export function countWords(section: Section): string | null {
  const points = section.blocks.filter((b): b is Extract<RBlock, { type: "points" }> => b.type === "points");
  if (points.length === 0) return null;
  const n = points.reduce((sum, b) => sum + b.items.length, 0);
  return `${n} ${n === 1 ? "point" : "points"}`;
}

export function creditName(handle: string, words: string, credited: Credited): string {
  return credited.find((c) => c.handle === handle)?.name ?? words.replace(/^from\s+/i, "");
}

/** The dark set's colours under the short aliases the reader's CSS reads, so the hero stays dark in the light theme. */
export function darkHeroVars(): CSSProperties {
  const c = v6Colors("dark");
  const agent = c.agent as Record<string, string>;
  const vars: Record<string, string> = {
    "--ground": c.ground,
    "--s1": c.surface["1"],
    "--s2": c.surface["2"],
    "--s3": c.surface["3"],
    "--hair": c.line.hairline,
    "--strong": c.line.strong,
    "--ink-1": c.ink["1"],
    "--ink-body": c.ink.body,
    "--ink-2": c.ink["2"],
    "--ink-3": c.ink["3"],
    "--ink-4": c.ink["4"],
  };
  for (const [name, value] of Object.entries(agent)) vars[`--v6-color-agent-${name}`] = value;
  return vars as CSSProperties;
}

/** The report blocks of a card joined with a newline, and the credit list Parley stored on the first. */
export function joinReportBlocks(blocks: readonly Block[]): { text: string; credited: Credited } | null {
  const reports = blocks.filter((b): b is Extract<Block, { type: "report" }> => b.type === "report");
  if (reports.length === 0) return null;
  return { text: reports.map((b) => b.text).join("\n"), credited: reports[0]!.credited ?? [] };
}

/** The first words of a result for a miniature or an excerpt: the lede when the lead wrote one, else the first paragraph. Plain text. */
export function reportExcerpt(text: string, max = 220): string {
  const { report } = arrange(text, []);
  const para = report.sections.flatMap((s) => s.blocks).find((b): b is Extract<RBlock, { type: "para" }> => b.type === "para");
  const first = report.lede ?? (para ? para.spans.map((x) => x.text).join("") : "");
  return first.length > max ? `${first.slice(0, max - 1).trimEnd()}…` : first;
}
