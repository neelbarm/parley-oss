// Ownership: Text for Settings, Advanced, Hidden messages rows.
import { PARTICIPANT_DEFAULTS } from "@parley/core";
import type { HiddenMessageView } from "../data/types";
import { formatAgo, snippet } from "../lib/format";

/** Who wrote it and what it said (the row's two lines). */
export function hiddenRowParts(h: HiddenMessageView, artifactTitle: string | null): { who: string; what: string } {
  const who = h.author === "owner" ? "You" : PARTICIPANT_DEFAULTS[h.author].displayName;
  const what = artifactTitle && (!h.text || /^Filed "/.test(h.text)) ? artifactTitle : h.text || "a card";
  return { who, what: snippet(what, 70) };
}

/** "Muse: The sound the Mac plays…" or "You: a file" — one line per hidden message (labels and announcements). */
export function hiddenRowText(h: HiddenMessageView, artifactTitle: string | null): string {
  const { who, what } = hiddenRowParts(h, artifactTitle);
  return `${who}: ${what}`;
}

/** "Hidden just now", "Hidden 5 min ago", "Hidden Dec 7". */
export function hiddenAgo(hiddenAt: number, nowTs: number): string {
  const ago = formatAgo(hiddenAt, nowTs);
  return ago === "now" ? "Hidden just now" : `Hidden ${ago}`;
}
