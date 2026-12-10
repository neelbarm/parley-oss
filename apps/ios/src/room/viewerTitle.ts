// Ownership: The viewer prints a document's title once (QA W-D 21): a leading heading that says the same as the title bar
// is dropped from the body (markdown `# Title` or a first `heading` block). Pure.
import type { BlocksArtifact } from "@parley/core";

const norm = (s: string) => s.replace(/[*_`]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/** Markdown without a first `#`-heading line equal to `title` (leading blank lines ignored). */
export function dropLeadingTitleMarkdown(md: string, title: string): string {
  const m = /^\s*#{1,3}[ \t]+(.+?)[ \t]*#*[ \t]*(?:\r?\n|$)/.exec(md);
  if (!m || norm(m[1]!) !== norm(title)) return md;
  return md.slice(m[0].length).replace(/^\s*\n/, "");
}

/** Blocks without a first heading block equal to `title`. */
export function dropLeadingTitleBlocks(doc: BlocksArtifact, title: string): BlocksArtifact {
  const first = doc.blocks[0];
  if (!first || first.type !== "heading" || norm(first.text) !== norm(title)) return doc;
  return { ...doc, blocks: doc.blocks.slice(1) };
}
