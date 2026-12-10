/**
 * Ownership: Safe rendering prep for untrusted agent markdown (`packages/core/src/safeMarkdown.ts`).
 * Strips control/bidi chars, neutralises raw HTML and every markdown image, splits fenced code from prose,
 * turns `@mentions` into inert `parley://mention/<handle>` links, and classifies link targets.
 */

import { PARTICIPANT_DEFAULTS } from "./constants";
import { parseMentionMatches, type MentionTarget } from "./mentions";
import { stripControlAndBidiChars } from "./text";

export type MarkdownSegment =
  | { type: "prose"; text: string }
  | { type: "code"; language: string; info: string; code: string; closed: boolean };

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/** Splits markdown into prose and fenced code segments (an unclosed trailing fence stays `closed: false`). */
export function splitMarkdownSegments(markdown: string): MarkdownSegment[] {
  const lines = markdown.split("\n");
  const out: MarkdownSegment[] = [];
  let prose: string[] = [];
  let i = 0;
  const flushProse = () => {
    const text = prose.join("\n").replace(/^\n+|\n+$/g, "");
    if (text.trim().length > 0) out.push({ type: "prose", text });
    prose = [];
  };
  while (i < lines.length) {
    const line = lines[i]!;
    const open = FENCE_RE.exec(line);
    if (!open) {
      prose.push(line);
      i += 1;
      continue;
    }
    flushProse();
    const fence = open[1]!;
    const info = (open[2] ?? "").trim();
    const code: string[] = [];
    let closed = false;
    i += 1;
    while (i < lines.length) {
      const l = lines[i]!;
      const trimmed = l.trim();
      if (
        trimmed.startsWith(fence[0]!.repeat(fence.length)) &&
        trimmed.replace(new RegExp(`^\\${fence[0]}+`), "").trim() === ""
      ) {
        closed = true;
        i += 1;
        break;
      }
      code.push(l);
      i += 1;
    }
    out.push({
      type: "code",
      language: info.split(/\s+/)[0] ?? "",
      info,
      code: code.join("\n"),
      closed,
    });
  }
  flushProse();
  return out;
}

/** Applies `fn` to the parts of a prose line that are outside inline code spans. */
function mapOutsideInlineCode(line: string, fn: (part: string) => string): string {
  const parts = line.split(/(`+[^`]*`+)/g);
  return parts
    .map((part) => (part.startsWith("`") && part.endsWith("`") && part.length > 1 ? part : fn(part)))
    .join("");
}

/** Escapes every `![` (an unescaped one gets a backslash; an already-escaped one is left alone) so no image syntax survives. */
export function escapeImageOpeners(text: string): string {
  return text.replace(/(\\*)!\[/g, (_m, slashes: string) => (slashes.length % 2 === 1 ? `${slashes}![` : `${slashes}\\![`));
}

/**
 * Neutralises a prose segment: simple images become their alt text, raw HTML `<` is escaped,
 * control/bidi characters are removed, and then EVERY remaining `![` is escaped (inline, reference-style,
 * nested or multi-line alt text). The final escape is deliberately applied everywhere — even inside inline code
 * spans — because code-span boundaries are ambiguous across lines and blocks; the cost is a backslash in the
 * rare inline code that literally contains `![`. Fenced code never reaches this function.
 */
export function neutralizeProse(prose: string): string {
  const clean = stripControlAndBidiChars(prose);
  const converted = clean
    .split("\n")
    .map((line) =>
      mapOutsideInlineCode(line, (part) =>
        part
          .replace(/(\\*)!\[([^[\]]*)\]\(\s*[^\s()]*\s*\)/g, (m, slashes: string, alt: string) =>
            slashes.length % 2 === 1 ? m : `${slashes}${alt}`,
          )
          .replace(/</g, "\\<"),
      ),
    )
    .join("\n");
  return escapeImageOpeners(converted);
}

export const MENTION_LINK_PREFIX = "parley://mention/";

/** Rewrites `@duet` → `[@Duet](parley://mention/duet)` outside code spans so renderers can style mentions. */
export function linkifyMentions(prose: string): string {
  return prose
    .split("\n")
    .map((line) =>
      mapOutsideInlineCode(line, (part) => {
        const matches = parseMentionMatches(part, { includeEveryone: true });
        if (matches.length === 0) return part;
        let out = "";
        let cursor = 0;
        for (const m of matches) {
          out += part.slice(cursor, m.start);
          const label =
            m.handle === "everyone" ? "everyone" : PARTICIPANT_DEFAULTS[m.handle].displayName;
          out += `[@${label}](${MENTION_LINK_PREFIX}${m.handle})`;
          cursor = m.end;
        }
        return out + part.slice(cursor);
      }),
    )
    .join("\n");
}

/** Full prep for one prose segment: neutralise, then linkify mentions. */
export function prepareProseMarkdown(prose: string): string {
  return linkifyMentions(neutralizeProse(prose));
}

export type LinkTarget =
  | { kind: "mention"; handle: MentionTarget }
  | { kind: "https"; url: string; host: string }
  | { kind: "blocked"; url: string };

/** Classifies a tapped link: mentions are inert, https opens only after a confirm, everything else is blocked. */
export function classifyLinkUrl(url: string): LinkTarget {
  if (url.startsWith(MENTION_LINK_PREFIX)) {
    const handle = url.slice(MENTION_LINK_PREFIX.length);
    if (handle === "everyone" || handle in PARTICIPANT_DEFAULTS) {
      return { kind: "mention", handle: handle as MentionTarget };
    }
    return { kind: "blocked", url };
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:") {
      return { kind: "https", url: parsed.toString(), host: parsed.host };
    }
  } catch {
    // fall through
  }
  return { kind: "blocked", url };
}
