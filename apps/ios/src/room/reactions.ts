// Ownership: Reactions as the room draws them — which drawn icon each glyph has, which glyphs make a
// capsule (never Pass), the capsule's spoken label, and the hook the read line uses for a Pass. No emoji, no counts.
import { canReact, isCapsuleGlyph, OWNER_REACTION_GLYPHS, PARTICIPANT_DEFAULTS, REACTION_GLYPHS, REACTION_LABELS, type ParticipantHandle, type ReactionGlyph } from "@parley/core";
import type { AnyIconName } from "../components/icons/Icon";
import type { FeedMessage, GlyphView } from "../data/types";

/** The five glyphs the owner can set, in the picker's order: Yes, No, Keep, Unclear, Later. */
export const PICKER_GLYPHS: readonly ReactionGlyph[] = OWNER_REACTION_GLYPHS.filter((g) => canReact("owner", g));

/** The drawn icon for a glyph; Pass has none (it is a sentence in the read line). */
export function glyphIcon(glyph: ReactionGlyph): AnyIconName | null {
  switch (glyph) {
    case "yes":
      return "check";
    case "no":
      return "x";
    case "keep":
      return "keep";
    case "unclear":
      return "unclear";
    case "later":
      return "clock";
    case "pass":
      return null;
  }
}

/** The capsules under a slip: glyph order, five apart, Pass and empty groups left out. */
export function capsulesOf(message: Pick<FeedMessage, "glyphs">): GlyphView[] {
  return REACTION_GLYPHS.flatMap((glyph) => {
    const g = message.glyphs.find((x) => x.glyph === glyph);
    return g && isCapsuleGlyph(glyph) && g.participants.length > 0 ? [g] : [];
  });
}

/** The glyphs the owner has already set on this message (the picker marks them on the well). */
export function ownGlyphs(message: Pick<FeedMessage, "glyphs">): Set<ReactionGlyph> {
  return new Set(message.glyphs.filter((g) => g.participants.includes("owner")).map((g) => g.glyph));
}

const nameOf = (p: ParticipantHandle): string => (p === "owner" ? "you" : PARTICIPANT_DEFAULTS[p].displayName);

function joinWords(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** "Later, from Muse. Has a note." — one spoken label per capsule; activating it reads the note. */
export function capsuleLabel(g: GlyphView): string {
  const hasNote = g.notes.some((n) => n.note.trim().length > 0);
  return `${REACTION_LABELS[g.glyph]}, from ${joinWords(g.participants.map(nameOf))}.${hasNote ? " Has a note." : ""}`;
}

/** Who passed on a message, with the note they attached. The read line (WEB4) reads this; a Pass draws no capsule. */
export function passersOf(message: Pick<FeedMessage, "glyphs">): { agent: ParticipantHandle; note: string | null }[] {
  const pass = message.glyphs.find((g) => g.glyph === "pass");
  return (pass?.participants ?? []).map((agent) => ({ agent, note: pass?.notes.find((n) => n.participant === agent)?.note ?? null }));
}

/** True when nothing has been read, reacted to or passed on yet: the owner's slip may still be withdrawn (12.9). */
export function nobodyHasReacted(message: Pick<FeedMessage, "glyphs">): boolean {
  return message.glyphs.every((g) => g.participants.every((p) => p === "owner"));
}
