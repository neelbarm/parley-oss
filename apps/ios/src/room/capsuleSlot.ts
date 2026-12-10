// Ownership: Which one capsule sits above the composer: now playing wins while audio plays
// and its card is off screen, the suggestion returns after, and opening any menu hides the slot. Pure.

export type CapsuleKind = "nowPlaying" | "suggestion" | null;

export function capsuleFor(s: { nowPlaying: boolean; suggestion: boolean; menuOpen: boolean }): CapsuleKind {
  if (s.menuOpen) return null;
  if (s.nowPlaying) return "nowPlaying";
  if (s.suggestion) return "suggestion";
  return null;
}
