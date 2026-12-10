// Ownership: loads an artifact's versions and a version's text (cached per version id) for cards and the pane.
import { blocksArtifactSchema, type BlocksArtifact } from "@parley/core";
import { useEffect, useState } from "react";
import { useBackend, useRoom } from "../../data/RoomContext";
import { Lru } from "../../data/lru";
import { useCrossRoomItem } from "./crossRoom";
import type { ArtifactDetail, RoomBackend } from "../../data/types";

const TEXT_KINDS = new Set(["blocks", "markdown", "code", "json", "csv"]);
const CACHE_ENTRIES = 50;

type Caches = {
  text: Lru<string>;
  detail: Lru<ArtifactDetail | null>;
  detailInFlight: Map<string, Promise<ArtifactDetail | null>>;
  textInFlight: Map<string, Promise<string>>;
};
const cachesByBackend = new WeakMap<RoomBackend, Caches>();

function cachesFor(backend: RoomBackend): Caches {
  let c = cachesByBackend.get(backend);
  if (!c) {
    c = { text: new Lru(CACHE_ENTRIES), detail: new Lru(CACHE_ENTRIES), detailInFlight: new Map(), textInFlight: new Map() };
    cachesByBackend.set(backend, c);
  }
  return c;
}

/**
 * One `getArtifact` per artifact id and version, however many cards/panes ask (cards, pane and Today line share it).
 * Keyed by `currentVersion`, so a new version fetches again while ticks (which live in the summary) never refetch.
 */
export function loadArtifactDetail(backend: RoomBackend, artifactId: string, currentVersion: number): Promise<ArtifactDetail | null> {
  const c = cachesFor(backend);
  const key = `${artifactId}:${currentVersion}`;
  if (c.detail.get(key) !== undefined) return Promise.resolve(c.detail.get(key) ?? null);
  const pending = c.detailInFlight.get(key);
  if (pending) return pending;
  const p = backend
    .getArtifact(artifactId)
    .then((d) => {
      c.detail.set(key, d);
      return d;
    })
    .finally(() => c.detailInFlight.delete(key));
  c.detailInFlight.set(key, p);
  return p;
}

/** Version text, cached per version id (LRU 50) with concurrent requests shared. */
export function loadVersionText(backend: RoomBackend, versionId: string): Promise<string> {
  const c = cachesFor(backend);
  const cached = c.text.get(versionId);
  if (cached !== undefined) return Promise.resolve(cached);
  const pending = c.textInFlight.get(versionId);
  if (pending) return pending;
  const p = backend
    .getVersionText(versionId)
    .then((t) => {
      c.text.set(versionId, t);
      return t;
    })
    .finally(() => c.textInFlight.delete(versionId));
  c.textInFlight.set(versionId, p);
  return p;
}

export type ArtifactContent = {
  detail: ArtifactDetail | null;
  text: string | null;
  blocks: BlocksArtifact | null;
  loading: boolean;
  error: string | null;
};

export function parseBlocks(text: string | null): BlocksArtifact | null {
  if (!text) return null;
  try {
    const r = blocksArtifactSchema.safeParse(JSON.parse(text));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

type Loaded = { artifactId: string; versionN: number | null; current: number; detail: ArtifactDetail | null; text: string | null; error: string | null };

const EMPTY: ArtifactContent = { detail: null, text: null, blocks: null, loading: false, error: null };

/** `versionN` null = current version. Content from a previous artifact id is never returned (no stale detail, text or ticks). */
export function useArtifactContent(artifactId: string | null, versionN: number | null = null): ArtifactContent {
  const backend = useBackend();
  // The open room knows its own objects; another room's object takes its version from the shelf, so a new version
  // there refreshes the viewer (it used to sit at `id:0` forever).
  const inRoom = useRoom((s) => (artifactId ? s.artifacts[artifactId]?.currentVersion ?? 0 : 0));
  const elsewhere = useCrossRoomItem(artifactId)?.artifact.currentVersion ?? 0;
  const current = inRoom || elsewhere;
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!artifactId) return;
    let alive = true;
    const base = { artifactId, versionN, current };
    loadArtifactDetail(backend, artifactId, current)
      .then(async (d) => {
        if (!alive) return;
        if (!d) return setLoaded({ ...base, detail: null, text: null, error: null });
        const want = versionN ?? d.artifact.currentVersion;
        const v = d.versions.find((x) => x.n === want) ?? d.versions[0];
        if (!v || !TEXT_KINDS.has(v.kind)) return setLoaded({ ...base, detail: d, text: null, error: null });
        const text = await loadVersionText(backend, v.id);
        if (alive) setLoaded({ ...base, detail: d, text, error: null });
      })
      .catch((e: unknown) => {
        if (alive) setLoaded({ ...base, detail: null, text: null, error: e instanceof Error ? e.message : "Couldn't load this artifact." });
      });
    return () => {
      alive = false;
    };
  }, [artifactId, versionN, current, backend]);

  // Anything loaded for another artifact is dropped on the very render the id changes (before any effect runs).
  if (!artifactId) return EMPTY;
  const mine = loaded && loaded.artifactId === artifactId ? loaded : null;
  if (!mine) return { ...EMPTY, loading: true };
  // Same artifact, different version/current: keep showing the previous content of THIS artifact while the new one loads.
  const fresh = mine.versionN === versionN && mine.current === current;
  return {
    detail: mine.detail,
    text: mine.text,
    blocks: mine.detail?.artifact.kind === "blocks" ? parseBlocks(mine.text) : null,
    loading: !fresh,
    error: fresh ? mine.error : null,
  };
}
