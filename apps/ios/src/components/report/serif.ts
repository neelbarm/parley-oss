// Ownership: The report reader's drawing helpers: the serif styles (the document's voice, never Parley's), the amount
// as words, and the one rule for how many text runs a paragraph may draw. Pure.
import type { Amount, Report, Span } from "@parley/core";
import type { TextStyle } from "react-native";
import { SERIF_FAMILY } from "../../theme/fonts";

export const serif = (size: number, line: number, tracking = 0): TextStyle => ({ fontFamily: SERIF_FAMILY, fontSize: size, lineHeight: line, letterSpacing: tracking });
export const lining: TextStyle = { fontVariant: ["lining-nums", "tabular-nums"] };

/** "about $680–750 total": every part of the amount, in the order the lead wrote it. */
export function amountText(a: Amount): string {
  return [a.qualifier, a.figure, a.unit].filter(Boolean).join(" ");
}

const CURRENCY: Record<string, string> = { $: "dollars", "£": "pounds", "€": "euros", "₹": "rupees" };

/** For a screen reader: "about $680–750" is read "about 680 to 750 dollars". */
export function spokenAmount(a: Amount): string {
  let figure = a.figure;
  let word = "";
  const m = /^([$£€₹])/.exec(figure);
  if (m) {
    word = CURRENCY[m[1]!]!;
    figure = figure.replace(/[$£€₹]/g, "");
  }
  figure = figure.replace(/\s*[–-]\s*/g, " to ");
  return [a.qualifier, figure, word, a.unit].filter(Boolean).join(" ");
}

/** Past this many runs a paragraph is drawn as one string: a 50 KB text can hold ~25,000 spans, and each run costs a node on the web. */
export const MAX_SPAN_RUNS = 200;

export type Run = { t: Span["t"]; text: string };

/** Adjacent runs of one kind join; past the cap the whole paragraph is one plain run (nothing is dropped, only the bold and code marks). */
export function runsOf(spans: readonly Span[]): Run[] {
  const out: Run[] = [];
  for (const s of spans) {
    const last = out[out.length - 1];
    if (last && last.t === s.t) last.text += s.text;
    else out.push({ t: s.t, text: s.text });
  }
  if (out.length > MAX_SPAN_RUNS) return [{ t: "text", text: out.map((r) => r.text).join("") }];
  return out;
}

/**
 * Past this many drawn parts (paragraphs, points, ledger rows, table rows, code lines) the page is drawn as the text as written, in one native
 * text. Core bounds sections and list lengths but not paragraphs: 48 KB of one-line paragraphs is ~16,000 blocks, and the reader is not a
 * virtualised list. A real result (a screen or two) is a few dozen parts. Nothing is dropped: the bytes are all there, only the arrangement is.
 */
export const MAX_DRAWN_PARTS = 600;

function lineCount(text: string): number {
  let n = 1;
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) n += 1;
  return n;
}

/** Each code line is its own row (line numbers), so a code block counts its lines. */
export function drawnParts(report: Report): number {
  let n = 0;
  for (const s of report.sections) {
    n += s.heading ? 1 : 0;
    for (const b of s.blocks) n += b.type === "points" ? b.items.length : b.type === "ledger" ? b.rows.length : b.type === "table" ? b.rows.length + 1 : b.type === "code" ? lineCount(b.text) : 1;
  }
  return n;
}

export function tooBigToArrange(report: Report): boolean {
  return drawnParts(report) > MAX_DRAWN_PARTS;
}

export function capFirst(s: string): string {
  return s.length ? s[0]!.toUpperCase() + s.slice(1) : s;
}
