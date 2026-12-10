// Ownership: when the owner last looked at Playground. Client-only and per device: the
// time of the previous visit, read when the place opens; the new visit is written after the first paint. No query, no sync.
import { useEffect, useState } from "react";
import type { ParticipantHandle } from "@parley/core";
import type { PlaygroundArtifactItem, RoomBackend } from "../../data/types";
import { loadArtifactDetail } from "../artifacts/useArtifactContent";

export const LOOKED_AT_KEY = "parley.playground.lookedAt";

function read(): number | null {
  try {
    const v = Number(window.localStorage.getItem(LOOKED_AT_KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

/** The previous visit's time (null on the first visit, or when storage is off), and records this one. */
export function useLookedAt(): number | null {
  const [prev] = useState(read);
  useEffect(() => {
    try {
      window.localStorage.setItem(LOOKED_AT_KEY, String(Date.now()));
    } catch {
      // Storage off: nothing reads as changed next time either.
    }
  }, []);
  return prev;
}

/** Objects whose body is the news (documents, tables, code); a new file or link is news only on the shelf. */
// Maps, boards and lists are not here: the server says whether one changed (`playground.list` `changedSinceSeen`), and the shelf adds them.
const CHANGING_KINDS = new Set(["blocks", "markdown", "html", "app", "csv", "json", "code", "task"]);

/** The fact about an object's current version that decides whether it is news: when it was made and by whom. */
export type VersionFact = { createdAt: number; madeBy: ParticipantHandle };

/**
 * Objects that might be news: a changing kind, touched since the owner looked, and not filed by the owner. `updatedAt` alone can't say
 * (ticking a checklist item or a revert bumps it), so these still need their current version checked.
 */
export function changeCandidates(items: readonly PlaygroundArtifactItem[], lookedAt: number | null): PlaygroundArtifactItem[] {
  if (lookedAt === null) return [];
  return items.filter((it) => CHANGING_KINDS.has(it.artifact.kind) && it.artifact.updatedAt > lookedAt && it.artifact.filedBy !== "owner");
}

/** What others changed since the owner looked, newest first: the current version is newer than the owner's visit and wasn't made by the owner. */
export function changedSince(items: readonly PlaygroundArtifactItem[], lookedAt: number | null, versions: ReadonlyMap<string, VersionFact>): PlaygroundArtifactItem[] {
  if (lookedAt === null) return [];
  return changeCandidates(items, lookedAt)
    .filter((it) => {
      const v = versions.get(it.artifact.id);
      return v !== undefined && v.madeBy !== "owner" && v.createdAt > lookedAt;
    })
    .sort((a, b) => (versions.get(b.artifact.id)?.createdAt ?? 0) - (versions.get(a.artifact.id)?.createdAt ?? 0));
}

const CHECKED_AT_MOST = 24;

/** The current version of each candidate (cached by the artifact loader), keyed by artifact id and version number. */
export function useCurrentVersions(backend: RoomBackend, candidates: readonly PlaygroundArtifactItem[]): ReadonlyMap<string, VersionFact> {
  const [known, setKnown] = useState<ReadonlyMap<string, VersionFact & { n: number }>>(new Map());
  const key = candidates
    .slice(0, CHECKED_AT_MOST)
    .map((c) => `${c.artifact.id}:${c.artifact.currentVersion}`)
    .join("|");
  useEffect(() => {
    let alive = true;
    for (const c of candidates.slice(0, CHECKED_AT_MOST)) {
      const { id, currentVersion } = c.artifact;
      if (known.get(id)?.n === currentVersion) continue;
      void loadArtifactDetail(backend, id, currentVersion)
        .then((d) => {
          const v = d?.versions.find((x) => x.n === currentVersion) ?? d?.versions[d.versions.length - 1];
          if (!alive || !v) return;
          setKnown((cur) => new Map(cur).set(id, { n: currentVersion, createdAt: v.createdAt, madeBy: v.madeBy }));
        })
        .catch(() => undefined);
    }
    return () => {
      alive = false;
    };
  }, [backend, key]);
  return known;
}
