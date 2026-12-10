// Ownership: clamps agent markdown at 18 lines on a block boundary, so the visible part never ends inside a
// code fence, a link or inline code. Core's `clampSlipText` decides whether to clamp and where line 18 ends.
import { clampSlipText } from "@parley/core";

type Block = { start: number; end: number; fence: string | null };

/** Paragraph-level blocks: runs of lines split by blank lines, with a fenced code block always one block. */
function splitBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let pos = 0;
  let cur: Block | null = null;
  let fence: string | null = null;
  for (const line of text.split("\n")) {
    const lineEnd = pos + line.length;
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? null;
    if (fence) {
      cur!.end = lineEnd;
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) {
        blocks.push(cur!);
        cur = null;
        fence = null;
      }
    } else if (marker) {
      if (cur) blocks.push(cur);
      cur = { start: pos, end: lineEnd, fence: marker };
      fence = marker;
    } else if (line.trim() === "") {
      if (cur) blocks.push(cur);
      cur = null;
    } else if (cur) {
      cur.end = lineEnd;
    } else {
      cur = { start: pos, end: lineEnd, fence: null };
    }
    pos = lineEnd + 1;
  }
  if (cur) blocks.push(cur);
  return blocks;
}

/** Cuts prose at a word boundary and drops a trailing unfinished link or inline code span. */
function cutProse(prose: string): string {
  let out = prose.replace(/\s+\S*$/, "").trimEnd() || prose.trimEnd();
  const lastOpen = out.lastIndexOf("[");
  if (lastOpen >= 0 && !/\]\([^)]*\)/.test(out.slice(lastOpen))) out = out.slice(0, lastOpen).trimEnd();
  if ((out.match(/`/g) ?? []).length % 2 === 1) out = out.slice(0, out.lastIndexOf("`")).trimEnd();
  out = out.replace(/(\*\*|__|\*|_|~~)$/, "").trimEnd();
  return out;
}

export type MarkdownClamp = { clamped: boolean; visible: string };

export function clampMarkdown(text: string): MarkdownClamp {
  const core = clampSlipText(text, "mac");
  if (!core.clamped) return { clamped: false, visible: text };
  const cut = core.visibleText.length;
  const blocks = splitBlocks(text);
  const fitting = blocks.filter((b) => b.end <= cut);
  if (fitting.length > 0) return { clamped: true, visible: text.slice(0, fitting[fitting.length - 1]!.end).trimEnd() };
  // The first block alone is longer than the clamp.
  const first = blocks[0];
  if (first?.fence) {
    const lines = text.slice(first.start, cut).split("\n");
    return { clamped: true, visible: `${lines.join("\n").trimEnd()}\n${first.fence}` };
  }
  return { clamped: true, visible: `${cutProse(text.slice(0, cut))}…` };
}
