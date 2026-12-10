// Ownership: Pure helpers for the artifact reader: the lede of a markdown document, a json document as key and value lines,
// and which csv columns are numbers (they right-align). No markup is produced; nothing here reads the network.
import { describeArguments, inspectUntrustedText } from "@parley/core";

const PLAIN_LEDE_MAX = 280;

/**
 * "The first paragraph as the lede when it meets the lede rule": one block of at most 280 characters, right after the title. It must be plain
 * prose (no heading, list, quote, table, fence, link, image or emphasis marks), so it can be drawn as text in the hero. Otherwise no lede.
 */
export function splitLede(md: string): { lede: string | null; rest: string } {
  const text = md.replace(/^\s*\n/, "");
  const end = /\r?\n[ \t]*\r?\n/.exec(text);
  const first = (end ? text.slice(0, end.index) : text).trim();
  const rest = end ? text.slice(end.index + end[0].length) : "";
  if (!first || first.length > PLAIN_LEDE_MAX) return { lede: null, rest: md };
  if (/^(#{1,6}\s|[-*•>|]|\d+[.)]\s|```|~~~)/m.test(first) || /[*_`[\]<>]/.test(first)) return { lede: null, rest: md };
  if (!end) return { lede: null, rest: md };
  // The hero draws the lede as text outside the markdown path, so control and bidi characters (which could reorder what the owner reads) keep it there.
  if (inspectUntrustedText(first).hasControlChars) return { lede: null, rest: md };
  return { lede: first.replace(/\s*\n\s*/g, " "), rest };
}

export type JsonLine = { key: string; value: string };

/** A json document as lines of key and value: nested keys joined with a comma, lists numbered (core's `describeArguments`). */
export function jsonLines(source: string): JsonLine[] | null {
  try {
    return describeArguments(JSON.parse(source)).map((l) => ({ key: l.label, value: l.value }));
  } catch {
    return null;
  }
}

const NUMBERISH = /^[-+(]?[$£€₹]?\s?\d[\d,]*(\.\d+)?\s?(%|k|m|bn|GB|TB|MB|KB|h|min|days|weeks|months|years)?\)?$/i;

/** A column whose cells (past the header) are all numbers or amounts. An empty column is not numeric. */
export function numericColumns(headers: string[], rows: string[][]): boolean[] {
  return headers.map((_, c) => {
    const cells = rows.map((r) => (r[c] ?? "").trim()).filter((x) => x.length > 0);
    return cells.length > 0 && cells.every((x) => NUMBERISH.test(x));
  });
}
