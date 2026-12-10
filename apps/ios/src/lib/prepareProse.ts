// Ownership: The one way agent prose is made ready for the markdown views. Core's `prepareProseMarkdown` adds a backslash before every `<`;
// when the text already carries one (`\<`, as core writes into a result card), the two cancel (`\\<`) and CommonMark reads a literal
// backslash followed by a REAL tag. So an escaped `<` (an odd run of backslashes before it) loses one backslash first, outside inline
// code, and core's escape puts it back: `\<img src=x>`, `\\<b>` and `<video>` all reach the native view as literal text.
import { prepareProseMarkdown } from "@parley/core";

function unescapeEscapedLt(part: string): string {
  return part.replace(/(\\+)</g, (m, slashes: string) => (slashes.length % 2 === 1 ? `${slashes.slice(1)}<` : m));
}

export function prepareProse(prose: string): string {
  const prepared = prose
    .split(/(`[^`\n]*`)/)
    .map((part, i) => (i % 2 === 1 ? part : unescapeEscapedLt(part)))
    .join("");
  return prepareProseMarkdown(prepared);
}
