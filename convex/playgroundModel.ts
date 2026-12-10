/**
 * Ownership: Playground card fields written with every new version of a document or file
 * (`convex/playgroundModel.ts`): `lastChangeAt`, `lastChangeBy`, `lastChangeSummary`,
 * `contributors` and the since-seen tally, plus the version's `lede`.
 * Live kinds write the same fields through `liveModel.commitLiveChange`.
 */

import type { Doc } from "./_generated/dataModel";
import { addSinceSeen, artifactLede, documentVersionSummary, type ParticipantHandle } from "@parley/core";

/**
 * Fields to patch onto `artifacts` when `by` writes version `n`. The owner's own version (an upload, a
 * revert) means the owner has seen it; anyone else's adds one version to the since-seen tally.
 */
export function documentVersionPatch(
  art: Pick<Doc<"artifacts">, "author" | "contributors" | "sinceSeen">,
  by: ParticipantHandle,
  n: number,
  now: number,
  summary?: string,
  options?: { ownerTouch?: boolean },
): Partial<Doc<"artifacts">> {
  const contributors = new Set<ParticipantHandle>(art.contributors ?? [art.author]);
  contributors.add(by);
  const ownerTouch = options?.ownerTouch ?? by === "owner";
  return {
    lastChangeAt: now,
    lastChangeBy: by,
    lastChangeSummary: summary ?? documentVersionSummary(by, n),
    contributors: [...contributors],
    ...(ownerTouch
      ? { ownerSeenAt: now, sinceSeen: [], lastOwnerTouchAt: now }
      : { sinceSeen: addSinceSeen(art.sinceSeen, by, { versions: 1 }) }),
  };
}

/** The `lede` field for a new version of a text kind (absent for files and empty text). */
export function ledeField(kind: string, content: string): { lede?: string } {
  const lede = artifactLede(kind, content);
  return lede === null ? {} : { lede };
}
