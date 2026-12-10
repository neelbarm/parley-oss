// Ownership: Demo room list (`?demo=1`) — Main, Health, Wealth, Career and one archived room, all local. Keeps each
// room's state while you move between them and renders the current room's bridge beside the app (no navigation remount).
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { readLaunchParams } from "../lib/launchParams";
import { DemoRoomBridge, initialCtl } from "./DemoRoomProvider";
import { buildDemoRoom, buildDemoSideRoom, DEMO_ROOM_IDS } from "./demoFixtures";
import { openingRoomValue, RoomProvider } from "./RoomContext";
import { RoomsContext, type RoomsActions } from "./RoomsContext";
import { appendTo, cleanMembers, isMain, MAIN_KEY, sortRooms, totalUnread, type ArchivedRoom, type DraftMeta, type RoomSummary } from "./rooms";
import type { RoomContextValue, RoomState } from "./types";

function last(roomId: string, now: number): RoomSummary["lastMessage"] {
  if (roomId === DEMO_ROOM_IDS.main) {
    const seed = buildDemoRoom(now);
    return { author: "instinct", preview: seed.instinctReply.slice(0, 120), createdAt: now };
  }
  const m = buildDemoSideRoom(roomId, now).messages.at(-1);
  return m ? { author: m.author, preview: m.text.slice(0, 120), createdAt: m.createdAt } : null;
}

export function demoRooms(now: number): { rooms: RoomSummary[]; archived: ArchivedRoom[] } {
  // `?state=empty` is a first run: Main alone, nothing said in it, nothing archived.
  if (readLaunchParams().demoState === "empty") {
    return { rooms: [{ id: DEMO_ROOM_IDS.main, slug: "main", name: "Main", purpose: null, members: cleanMembers(["muse", "instinct", "duet", "dots", "host"]), paused: false, order: 0, unreadCount: 0, unreadCapped: false, lastMessage: null }], archived: [] };
  }
  const room = (id: string, slug: string, name: string, members: string[], order: number, unread: number, purpose: string | null = null): RoomSummary => ({
    id,
    slug,
    name,
    purpose,
    members: cleanMembers(members),
    paused: false,
    order,
    unreadCount: unread,
    unreadCapped: false,
    lastMessage: last(id, now),
    // `?state=b10`: Main keeps a ledger (the demo's own list, "demo-ledger").
    ...(id === DEMO_ROOM_IDS.main && readLaunchParams().demoState === "b10" ? { ledgerArtifactId: "demo-ledger" } : {}),
  });
  const kyoto = room(DEMO_ROOM_IDS.archived, "kyoto-trip", "Kyoto trip", ["muse", "host"], 5, 0, "Two days, temples early, food late.");
  const { unreadCount: _u, unreadCapped: _c, ...k } = kyoto;
  return {
    rooms: [
      room(DEMO_ROOM_IDS.main, "main", "Main", ["muse", "instinct", "duet", "dots", "host"], 0, 1),
      room(DEMO_ROOM_IDS.health, "health", "Health", ["muse", "duet", "host"], 1, 2, "Sleep, training, food. Keep it practical."),
      room(DEMO_ROOM_IDS.wealth, "wealth", "Wealth", ["dots", "duet", "host"], 2, 1),
      room(DEMO_ROOM_IDS.career, "career", "Career", ["instinct", "muse", "host"], 3, 0),
    ],
    archived: [{ ...k, archivedAt: now - 7 * 86_400_000 }],
  };
}

/** `?room=health` opens a room at launch in the web preview. */
function launchRoom(): string {
  const want = readLaunchParams().room;
  if (!want) return MAIN_KEY;
  const id = (DEMO_ROOM_IDS as Record<string, string>)[want] ?? want;
  return id === DEMO_ROOM_IDS.main ? MAIN_KEY : id;
}

export function DemoRoomsProvider({ children, onExit }: { children: ReactNode; onExit: () => void }) {
  const [seed] = useState(() => demoRooms(Date.now()));
  const [rooms, setRooms] = useState<RoomSummary[]>(seed.rooms);
  const [archived, setArchived] = useState<ArchivedRoom[]>(seed.archived);
  const [currentKey, setCurrentKey] = useState<string>(launchRoom);
  const [ctl, setCtl] = useState(initialCtl);
  const [roomValue, setRoomValue] = useState<RoomContextValue | null>(null);
  const snapshots = useRef(new Map<string, RoomState>());
  const drafts = useRef(new Map<string, string>());
  const draftMeta = useRef(new Map<string, DraftMeta>());
  const currentKeyRef = useRef(currentKey);
  currentKeyRef.current = currentKey;
  const roomsRef = useRef(rooms);
  roomsRef.current = rooms;
  const mainId = DEMO_ROOM_IDS.main;
  const roomId = currentKey === MAIN_KEY ? mainId : currentKey;
  const ordered = useMemo(() => sortRooms(rooms), [rooms]);
  const current = ordered.find((r) => r.id === roomId) ?? null;

  const getSnapshot = useCallback((key: string) => snapshots.current.get(key) ?? null, []);
  const onSnapshot = useCallback((key: string, s: RoomState) => void snapshots.current.set(key, s), []);
  const onRead = useCallback((key: string) => setRooms((rs) => rs.map((r) => (r.id === key && r.unreadCount ? { ...r, unreadCount: 0 } : r))), []);
  const onPause = useCallback((key: string, paused: boolean) => setRooms((rs) => rs.map((r) => (r.id === key ? { ...r, paused } : r))), []);
  const setCtlFn = useCallback((fn: (c: typeof ctl) => typeof ctl) => setCtl(fn), []);

  const actions: RoomsActions = useMemo(
    () => ({
      open: (id) => {
        if (id !== MAIN_KEY && id !== mainId && !roomsRef.current.some((r) => r.id === id)) return;
        setCurrentKey(id === mainId || id === MAIN_KEY ? MAIN_KEY : id);
      },
      canOpen: (id) => id === MAIN_KEY || id === mainId || roomsRef.current.some((r) => r.id === id),
      currentKey: () => currentKeyRef.current,
      create: async (d) => {
        const id = `demo-${Date.now()}`;
        roomsRef.current = [...roomsRef.current, { id } as RoomSummary];
        setRooms((rs) => [
          ...rs,
          {
            id,
            slug: d.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-"),
            name: d.name.trim(),
            purpose: d.purpose?.trim() || null,
            members: cleanMembers(d.members),
            paused: false,
            order: Math.max(0, ...rs.map((r) => r.order)) + 1,
            unreadCount: 0,
            unreadCapped: false,
            lastMessage: null,
          },
        ]);
        return id;
      },
      update: async (id, patch) =>
        setRooms((rs) =>
          rs.map((r) =>
            r.id === id
              ? {
                  ...r,
                  ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
                  ...(patch.purpose !== undefined ? { purpose: patch.purpose?.trim() || null } : {}),
                  ...(patch.members !== undefined ? { members: cleanMembers(patch.members) } : {}),
                  ...(patch.paused !== undefined ? { paused: patch.paused } : {}),
                }
              : r,
          ),
        ),
      reorder: async (ids) => {
        setRooms((rs) => rs.map((r) => (isMain(r) ? r : { ...r, order: ids.indexOf(r.id) })));
        return true;
      },
      archive: async (id) => {
        const r = rooms.find((x) => x.id === id);
        if (!r || isMain(r)) return;
        const { unreadCount: _u, unreadCapped: _c, ...rest } = r;
        setRooms((rs) => rs.filter((x) => x.id !== id));
        setArchived((a) => [{ ...rest, archivedAt: Date.now() }, ...a]);
        setCurrentKey((k) => (k === id ? MAIN_KEY : k));
      },
      unarchive: async (id) => {
        const r = archived.find((x) => x.id === id);
        if (!r) return;
        const { archivedAt: _a, ...rest } = r;
        setArchived((a) => a.filter((x) => x.id !== id));
        setRooms((rs) => [...rs, { ...rest, unreadCount: 0, unreadCapped: false }]);
      },
      draftFor: (key) => drafts.current.get(key) ?? "",
      setDraft: (key, text) => {
        if (text) drafts.current.set(key, text);
        else {
          drafts.current.delete(key);
          draftMeta.current.delete(key);
        }
      },
      appendDraft: (key, text, meta) => appendTo(drafts.current, draftMeta.current, key, text, meta),
      draftMetaFor: (key) => draftMeta.current.get(key) ?? null,
    }),
    [archived, mainId, rooms],
  );

  const value = useMemo(
    () => ({
      rooms: { status: "ready" as const, rooms: ordered, archived, currentKey, mainId, totalUnread: totalUnread(ordered), pendingSends: 0 },
      actions,
    }),
    [ordered, archived, currentKey, mainId, actions],
  );

  return (
    <RoomsContext.Provider value={value}>
      <DemoRoomBridge
        key={roomId}
        roomKey={roomId}
        summary={current}
        getSnapshot={getSnapshot}
        onSnapshot={onSnapshot}
        onRead={onRead}
        onPause={onPause}
        onValue={setRoomValue}
        onExit={onExit}
        ctl={ctl}
        setCtl={setCtlFn}
      />
      <RoomProvider value={roomValue ?? openingRoomValue("demo", currentKey)}>{children}</RoomProvider>
    </RoomsContext.Provider>
  );
}
