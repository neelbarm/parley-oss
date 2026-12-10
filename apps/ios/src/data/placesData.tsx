// Ownership: The one place Playground reads what the rooms have made. Live, it is the one `playground.list` query, paged
// (50 at a time), one-shot and never a subscription (a batch an agent lands patches the row and would re-run it every time), and only while
// Playground is on screen (`ensure`); it reads again only when a room's last message moved or the read went stale. The demo builds its rooms'
// objects locally. Today reads Main's own room subscription instead (`useTodayData`), so it adds no read.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { readLaunchParams } from "../lib/launchParams";
import { roomStamp, type ShelfItem } from "../places/shelf";
import { useAppMode } from "./AppMode";
import { api, getConvexClient } from "./convexApi";
import { getDemoLive } from "./live/demo";
import { getDemoSuggest } from "./suggest/SuggestContext";
import { buildDemoRoom, buildDemoSideArtifacts, DEMO_ROOM_IDS } from "./demoFixtures";
import { useRoomsMaybe } from "./RoomsContext";
import { isMain, type RoomSummary } from "./rooms";
import type { ArtifactSummary } from "./types";
import { codeLines, csvMiniTable, markdownLede, parseBlocks } from "../room/artifactPreview";
import type { Excerpt, LiveShapeLite } from "../places/shelf";

/** A cached room read is trusted this long even when its stamp has not moved (an agent can add a version silently). */
export const SHELF_MAX_AGE_MS = 5 * 60_000;

type RoomRef = Pick<RoomSummary, "id" | "name" | "slug">;
export type RoomLoad = { items: ShelfItem[]; ok: boolean };

function toItem(room: RoomRef, a: Pick<ArtifactSummary, "id" | "author" | "title" | "kind" | "currentVersion" | "updatedAt" | "filedBy" | "resultCardOf"> & { preview?: ArtifactSummary["preview"] }): ShelfItem {
  return {
    key: `${room.id}:${a.id}`,
    id: a.id,
    roomId: room.id,
    roomName: room.name,
    title: a.title,
    kind: a.kind,
    author: a.author,
    contributors: [a.author],
    updatedAt: a.updatedAt,
    version: a.currentVersion,
    preview: a.preview ?? null,
    ...((a as { resultCardOf?: unknown }).resultCardOf ? { resultCard: true } : {}),
  };
}

/** Demo: the fixtures' objects, per room. `?state=empty` is a first run with nothing made. `?state=b10` adds what the B10 shots show: documents Muse changed since the owner looked, a suggestion waiting, and Main's ledger. */
export function demoLoad(room: RoomRef, now: number): RoomLoad {
  const st = readLaunchParams().demoState;
  if (st === "empty") return { items: [], ok: true };
  const seeds = room.id === DEMO_ROOM_IDS.main || isMain(room as RoomSummary) ? buildDemoRoom(now).artifacts : buildDemoSideArtifacts(room.id, now);
  // Distinct, realistic times (a seed that stamps every object the same minute reads as broken), and the first lines of each object.
  const AGES_MIN = [11, 43, 96, 151, 262, 395, 1290, 2900, 4400, 5800, 7200, 8600, 10100];
  const demo = getDemoLive().demo;
  const opened = demo?.opened() ?? new Map<string, number>();
  const b10 = st === "b10";
  // Maps, boards and lists the demo holds in this room, drawn from their stored shape.
  const liveItems: ShelfItem[] = (demo?.shelf() ?? [])
    .filter((e) => e.roomId === room.id)
    .map((e) => ({
      key: `${room.id}:${e.id}`,
      id: e.id,
      roomId: room.id,
      roomName: room.name,
      title: e.title,
      kind: e.kind,
      author: e.author,
      contributors: e.contributors,
      updatedAt: e.updatedAt,
      version: e.version,
      preview: null,
      liveShape: e.shape,
      ...(e.changesSinceSeen ? { changesSinceSeen: e.changesSinceSeen } : {}),
      ...(e.slug === "ledger" ? { ledger: true } : {}),
      openProposals: e.openProposals ?? 0,
      lastChangeAt: e.lastChangeAt ?? null,
      lastChangeBy: e.lastChangeBy ?? null,
      ownerSeenAt: e.ownerSeenAt ?? null,
      ...(e.changesSinceSeen ? { sinceSeen: [{ author: e.lastChangeBy ?? "muse", added: e.changesSinceSeen, moved: 0, changed: 0, removed: 0, versions: 0 }] } : {}),
    }));
  return {
    items: [...liveItems, ...seeds
      .filter((s) => s.summary.slug !== "today")
      .map((s, i) => {
        const base = toItem(room, { ...s.summary, updatedAt: now - (AGES_MIN[i] ?? 10_000 + i * 900) * 60_000 });
        const text = s.content[`${s.summary.id}-v${s.summary.currentVersion}`];
        const ex = text === undefined ? undefined : excerptOf(s.summary.kind, text, s.summary.title);
        const item: ShelfItem = ex ? { ...base, excerpt: ex } : base;
        if (!b10) return item;
        const lede = ex?.lines.join(" ").slice(0, 240);
        const open = demoOpenCount(item.id);
        // The shots' state: Muse changed the restore drill since the owner looked (it goes on the table), and the plan has a suggestion waiting (it does not: a proposal alone never does).
        const seen = opened.get(item.id);
        const changed = item.id === "drill" && (seen === undefined || seen < item.updatedAt);
        return {
          ...item,
          ...(lede ? { lede } : {}),
          openProposals: open,
          lastChangeAt: changed ? item.updatedAt : null,
          lastChangeBy: changed ? ("muse" as const) : null,
          ownerSeenAt: seen ?? null,
          ...(changed ? { sinceSeen: [{ author: "muse" as const, added: 0, moved: 0, changed: 0, removed: 0, versions: 1 }], changesSinceSeen: 1 } : {}),
        };
      })],
    ok: true,
  };
}

/** The demo's open suggestions on one document, read once (the demo backend answers a watch at once). */
function demoOpenCount(artifactId: string): number {
  let n = 0;
  const off = getDemoSuggest().watchOpen(artifactId, (rows) => (n = rows.length));
  off();
  return n;
}

/** The first lines of an object's own text, for its Playground miniature. */
export function excerptOf(kind: string, text: string, title: string): Excerpt | undefined {
  if (kind === "csv") {
    const t = csvMiniTable(text, 4, 4);
    return t.header.length ? { lines: [], rows: [t.header, ...t.rows] } : undefined;
  }
  if (kind === "code" || kind === "json") return { lines: codeLines(kind as never, text, 8) };
  if (kind === "markdown") return { title, lines: markdownLede(text, 5, title) };
  if (kind === "blocks") {
    const doc = parseBlocks(text);
    if (!doc) return undefined;
    const lines = doc.blocks.flatMap((b) => (b.type === "text" ? [b.text] : b.type === "report" ? b.text.split("\n").filter((l) => l.trim()).slice(0, 5) : b.type === "heading" && (b.level ?? 2) > 1 ? [b.text] : b.type === "checklist" ? b.items.slice(0, 3).map((i) => i.text) : []));
    return { title, lines: lines.slice(0, 5) };
  }
  return undefined;
}

/** The rows `playground.list` serves, as the shelf draws them. It leaves out Today (a brief, not something made) and marks each room's ledger. */
type PlaygroundRow = {
  id: unknown;
  roomId: unknown;
  roomName: string;
  kind: string;
  title: string;
  author: ShelfItem["author"];
  contributors: ShelfItem["contributors"];
  currentVersion: number;
  createdAt: number;
  updatedAt: number;
  lastChangeAt: number | null;
  lastChangeBy: ShelfItem["author"] | null;
  ownerSeenAt: number | null;
  sinceSeen: NonNullable<ShelfItem["sinceSeen"]>;
  changesSinceSeen: number;
  openProposals: number;
  resultCardOf?: unknown;
  thumb: { lede: string | null; preview: ArtifactSummary["preview"] | null; versionId: unknown; hasImage: boolean; live: unknown };
};

/**
 * The fallback for telling Today's brief from something made: the list rows carry no slug, so a host `blocks` titled "Today". The exact test is
 * Playground's, by the brief's id from Main's own room (`useTodayBriefId`), because the Host titles the brief itself.
 */
export function isTodayRow(r: Pick<PlaygroundRow, "kind" | "title" | "author">): boolean {
  return r.kind === "blocks" && r.author === "host" && r.title === "Today";
}

export function itemOfRow(r: PlaygroundRow, ledgerIds: ReadonlySet<string>): ShelfItem {
  const id = String(r.id);
  const roomId = String(r.roomId);
  const live = r.thumb.live as LiveShapeLite | null;
  return {
    key: `${roomId}:${id}`,
    id,
    roomId,
    roomName: r.roomName,
    title: r.title,
    kind: r.kind,
    author: r.author,
    contributors: r.contributors.length ? r.contributors : [r.author],
    updatedAt: r.updatedAt,
    version: r.currentVersion,
    preview: r.thumb.preview ?? null,
    createdAt: r.createdAt,
    lastChangeAt: r.lastChangeAt,
    lastChangeBy: r.lastChangeBy,
    ownerSeenAt: r.ownerSeenAt,
    sinceSeen: r.sinceSeen,
    openProposals: r.openProposals,
    ...(r.changesSinceSeen > 0 ? { changesSinceSeen: r.changesSinceSeen } : {}),
    ...(r.thumb.lede ? { lede: r.thumb.lede } : {}),
    ...(live ? { liveShape: live } : {}),
    ...(ledgerIds.has(id) ? { ledger: true } : {}),
    ...(r.thumb.hasImage && r.thumb.versionId ? { thumbVersionId: String(r.thumb.versionId) } : {}),
    ...(r.resultCardOf ? { resultCard: true } : {}),
  };
}

/**
 * Live: the whole shelf is `playground.list`, one page of 50 at a time and never a subscription, so a batch an agent lands
 * does not re-run it on every change. It replaces the wave 1 read of every room's `artifacts.list`. `table` and `page` are merged here: the table's
 * (at most two on the phone) are chosen again from the merged list by `onTheTable`, so the third the server put on its table is not lost.
 */
export async function loadPlayground(sessionToken: string, ledgerIds: ReadonlySet<string>, cursor: string | null = null): Promise<{ items: ShelfItem[]; ok: boolean; isDone: boolean; cursor: string | null }> {
  const client = getConvexClient();
  if (!client) return { items: [], ok: false, isDone: true, cursor: null };
  try {
    const res = await client.query(api.playground.list, { sessionToken, limit: 50, ...(cursor ? { cursor } : {}) });
    const rows = [...res.table, ...res.page] as unknown as PlaygroundRow[];
    return { items: rows.filter((r) => !isTodayRow(r)).map((r) => itemOfRow(r, ledgerIds)), ok: true, isDone: res.isDone, cursor: res.isDone ? null : res.continueCursor };
  } catch {
    return { items: [], ok: false, isDone: true, cursor: null };
  }
}

const shelfEvents = new Set<() => void>();
/** An object was made or changed on another screen: the shelf reads every room again next time it is on screen. */
export function invalidateShelf(): void {
  shelfEvents.forEach((f) => f());
}

export type ShelfValue = {
  status: "idle" | "loading" | "ready";
  items: ShelfItem[];
  /** 1 when the last read of Playground failed (the older rows stay shown), else 0. */
  failedRooms: number;
  /**
   * Called when Playground comes on screen: reads again only when a room changed (or the read went stale). It returns the cleanup for when
   * Playground leaves the screen (the focus effect's), so an invalidation while it is on screen reads at once and one while it is off waits.
   */
  ensure: () => () => void;
  /** Pull to refresh: read again. */
  refresh: () => void;
  /** There are older objects than the ones loaded (`playground.list` is paged). */
  hasMore?: boolean;
  more?: () => void;
};

const Ctx = createContext<ShelfValue | null>(null);

export function useShelf(): ShelfValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useShelf outside PlacesProvider");
  return v;
}

type Entry = { sig: string; at: number; items: ShelfItem[]; ok: boolean; cursor: string | null };

export function PlacesProvider({ children }: { children: ReactNode }) {
  const { mode } = useAppMode();
  const roomsCtx = useRoomsMaybe();
  const list = roomsCtx?.rooms.rooms;
  const listRef = useRef(list);
  listRef.current = list;
  const cache = useRef<Entry | null>(null);
  const inflight = useRef(false);
  const [state, setState] = useState<{ status: ShelfValue["status"]; items: ShelfItem[]; failed: number; hasMore: boolean }>({ status: "idle", items: [], failed: 0, hasMore: false });
  const token = mode.kind === "live" ? mode.session.sessionToken : null;
  const demo = mode.kind === "demo";

  // A different pairing or mode starts from nothing.
  useEffect(() => {
    cache.current = null;
    setState({ status: "idle", items: [], failed: 0, hasMore: false });
  }, [token, demo]);

  const run = useCallback(
    async (force: boolean) => {
      const rooms = listRef.current;
      if (!rooms || inflight.current || (!demo && !token)) return;
      const now = Date.now();
      // One signature for every room: a new message anywhere (its last-message time moved) reads Playground again, nothing else does.
      const sig = rooms.map((r) => `${r.id}:${roomStamp(r)}`).join("|");
      if (demo) {
        // The demo has no server: building it is free, and what the owner opened changes what is on the table.
        const items = rooms.flatMap((r) => demoLoad(r, now).items);
        setState({ status: "ready", items, failed: 0, hasMore: false });
        return;
      }
      const prev = cache.current;
      if (!force && prev && prev.ok && prev.sig === sig && now - prev.at <= SHELF_MAX_AGE_MS) return;
      inflight.current = true;
      setState((s) => (s.status === "ready" ? s : { ...s, status: "loading" }));
      const ledgerIds = new Set(rooms.flatMap((r) => (r.ledgerArtifactId ? [r.ledgerArtifactId] : [])));
      const got = await loadPlayground(token!, ledgerIds);
      cache.current = got.ok ? { sig, at: now, items: got.items, ok: true, cursor: got.cursor } : { sig: "", at: now, items: prev?.items ?? [], ok: false, cursor: prev?.cursor ?? null };
      setState({ status: "ready", items: cache.current.items, failed: got.ok ? 0 : 1, hasMore: cache.current.cursor !== null });
      inflight.current = false;
    },
    [demo, token],
  );

  const more = useCallback(async () => {
    const cur = cache.current;
    const rooms = listRef.current;
    if (!token || !cur?.cursor || !rooms || inflight.current) return;
    inflight.current = true;
    const ledgerIds = new Set(rooms.flatMap((r) => (r.ledgerArtifactId ? [r.ledgerArtifactId] : [])));
    const got = await loadPlayground(token, ledgerIds, cur.cursor);
    if (got.ok) {
      const seen = new Set(cur.items.map((i) => i.key));
      cache.current = { ...cur, items: [...cur.items, ...got.items.filter((i) => !seen.has(i.key))], cursor: got.cursor };
    }
    setState({ status: "ready", items: cache.current!.items, failed: got.ok ? 0 : 1, hasMore: cache.current!.cursor !== null });
    inflight.current = false;
  }, [token]);

  const runRef = useRef(run);
  runRef.current = run;
  const ensure = useCallback(() => {
    onScreen.current = true;
    void run(false);
    return () => {
      onScreen.current = false;
    };
  }, [run]);
  const refresh = useCallback(() => void run(true), [run]);
  // Invalidating (the owner opened a document, wrote a version, made an object) only marks the shelf stale: it is read again when Playground is on screen
  // and asks (`ensure` on focus), never right away, because the owner may have opened it from a chat (B10 UI review: no extra `playground.list`).
  const onScreen = useRef(false);
  const stale = useCallback(() => {
    if (cache.current) cache.current = { ...cache.current, at: 0 };
    // On screen already (a map closed after Playground took focus back): read now, whichever of the two came first.
    if (onScreen.current) void runRef.current(false);
  }, []);
  useEffect(() => {
    shelfEvents.add(stale);
    return () => void shelfEvents.delete(stale);
  }, [stale]);
  const value = useMemo<ShelfValue>(() => ({ status: state.status, items: state.items, failedRooms: state.failed, ensure, refresh, hasMore: state.hasMore, more: () => void more() }), [state, ensure, refresh, more]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
