import { inspectUntrustedText } from "@parley/core";


/**
 * Strips common Markdown syntax and control/bidi characters for safe plain-text single-line previews
 * (e.g. sidebar room previews, Invite hello quotes, notification previews).
 */
export function stripMarkdownForPreview(text: string): string {
  const plain = inspectUntrustedText(text).displayPlainText;
  return plain
    .replace(/```[^\n`]*\n?([\s\S]*?)```/g, " $1 ")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^[ \t]{0,3}(?:#{1,6}|>+)[ \t]*/gm, "")
    .replace(/^[ \t]{0,3}(?:[-*+]|\d+\.)[ \t]+/gm, "")
    .replace(/\*\*\*([^*]+)\*\*\*/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/(^|[^\w])__([^_]+)__(?=[^\w]|$)/g, "$1$2")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/(^|[^\w])\*([^*\n]+)\*(?=[^\w]|$)/g, "$1$2")
    .replace(/(^|[^\w])_([^_\n]+)_(?=[^\w]|$)/g, "$1$2")
    // Server previews cut at 120 characters, so an unpaired opener (`**bold`) can survive the pairs above.
    .replace(/(\*{1,3}|_{2}|~~|`+)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

