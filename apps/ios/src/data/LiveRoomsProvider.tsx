// Ownership: Live room list — `rooms.list` / `rooms.listArchived`, the one current room, the per-room outbox (saved to
// disk, delivered with the room it was written in), per-room drafts, and room create / update / reorder / archive. It
// renders the current room's bridge as a sibling of the app (keyed per room, so a switch tears down every room
// subscription and resets every per-room ref) and hands its value to RoomContext without remounting navigation.
import {
  dismissOutboxMessage,
  enqueueOutboxMessage,
  generateClientId,
  hasEveryoneMention,
  markOutboxFailed,
  markOutboxSent,
  parseRoomCache,
  reconcileOutboxWithFeed,
  retryOutboxMessage,
  type OutboxState,
  type RoomMessage,
} from "@parley/core";
import { useMutation, useQuery } from "convex/react";
import { AppState } from "react-native";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { z } from "zod";
import { readKv, readRoomCacheRaw, writeKv } from "../lib/roomCache";
import { api, errorMessage } from "./convexApi";
import { LiveRoomBridge } from "./LiveRoomProvider";
import {
  mergeMainKey,
  outboxFor,
  parseOutboxMap,
  pendingTotal,
  resolveRoomKey,
  serializeOutboxMap,
  updateRoomOutbox,
  type OutboxMap,
} from "./outboxByRoom";
import { openingRoomValue, RoomProvider } from "./RoomContext";
import { ASIDE_REFUSED_WORDS } from "../room/asideWords";
import { refusalCodeOf } from "../room/blindWords";
import { RoomsContext, type RoomsActions, type RoomsState } from "./RoomsContext";
import { appendTo, cleanMembers, isMain, MAIN_KEY, orderPatches, sortRooms, totalUnread, type ArchivedRoom, type DraftMeta, type RoomSummary } from "./rooms";
import type { DeviceSession } from "./session";
import type { RoomContextValue, SendOptions } from "./types";

export const OUTBOX_KEY = "parley.outbox.v2";
export const ROOMS_KEY = "parley.rooms.v1";

/** Pulls the question out of "@everyone …" (the server adds the agents' mentions itself). */
export function askQuestionFrom(text: string): string {
  return text.replace(/(^|\s)[@＠]everyone\b/gi, " ").replace(/\s+/g, " ").trim();
}

/** The outbox to start with: the saved per-room map, else the pre-rooms room cache's lines (they were Main's). */
export function initialOutbox(deviceId: string): OutboxMap {
  const saved = parseOutboxMap(readKv(OUTBOX_KEY), deviceId);
  if (saved) return saved;
  const legacy = parseRoomCache(readRoomCacheRaw(MAIN_KEY, true), deviceId);
  const items = (legacy?.outbox ?? []).filter((i) => i.status === "pending" || i.status === "failed");
  return items.length ? { [MAIN_KEY]: { items } } : {};
}

const cachedRoomSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  purpose: z.string().nullable(),
  members: z.array(z.string()),
  paused: z.boolean(),
  order: z.number(),
  unreadCount: z.number(),
  unreadCapped: z.boolean(),
  lastMessage: z.object({ author: z.string(), preview: z.string(), createdAt: z.number(), aside: z.boolean().optional() }).nullable(),
});
const roomsCacheSchema = z.object({ v: z.literal(1), deviceId: z.string(), rooms: z.array(cachedRoomSchema).max(40) });

export function parseRoomsCache(raw: string | null, deviceId: string): RoomSummary[] | null {
  if (!raw) return null;
  try {
    const p = roomsCacheSchema.safeParse(JSON.parse(raw));
    if (!p.success || p.data.deviceId !== deviceId) return null;
    return p.data.rooms.map((r) => ({ ...r, members: cleanMembers(r.members) }) as RoomSummary);
  } catch {
    return null;
  }
}

type ListRow = NonNullable<ReturnType<typeof useRoomsList>>[number];
function useRoomsList(sessionToken: string) {
  return useQuery(api.rooms.list, { sessionToken });
}
function toSummary(r: ListRow): RoomSummary {
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    purpose: r.purpose,
    members: cleanMembers(r.members),
    paused: r.paused,
    order: r.order,
    unreadCount: r.unreadCount,
    unreadCapped: r.unreadCapped,
    lastMessage: r.lastMessage,
    ledgerArtifactId: r.ledgerArtifactId === null || r.ledgerArtifactId === undefined ? null : String(r.ledgerArtifactId),
  };
}

export function LiveRoomsProvider({ session, children, onSignedOut }: { session: DeviceSession; children: ReactNode; onSignedOut: () => void }) {
  const sessionToken = session.sessionToken;
  const listQ = useRoomsList(sessionToken);
  const archivedQ = useQuery(api.rooms.listArchived, { sessionToken });
  const sendMut = useMutation(api.messages.send);
  const askMut = useMutation(api.asks.create);
  const markReadMut = useMutation(api.messages.markRead);
  const createMut = useMutation(api.rooms.create);
  const updateMut = useMutation(api.rooms.update);
  const archiveMut = useMutation(api.rooms.archive);
  const unarchiveMut = useMutation(api.rooms.unarchive);

  const [cachedRooms] = useState(() => parseRoomsCache(readKv(ROOMS_KEY), session.deviceId));
  const [orderOverride, setOrderOverride] = useState<string[] | null>(null);
  const serverRooms = useMemo(() => (listQ ? sortRooms(listQ.map(toSummary)) : null), [listQ]);
  const rooms = useMemo(() => {
    const base = serverRooms ?? cachedRooms ?? [];
    if (!orderOverride) return base;
    const at = new Map(orderOverride.map((id, i) => [id, i]));
    return [...base].sort((a, b) => (at.get(a.id) ?? 99) - (at.get(b.id) ?? 99));
  }, [serverRooms, cachedRooms, orderOverride]);
  const archived = useMemo<ArchivedRoom[]>(
    () => (archivedQ ?? []).map((r) => ({ ...r, members: cleanMembers(r.members) }) as ArchivedRoom),
    [archivedQ],
  );
  // Main's id only from the server: restored sends must never guess.
  const mainId = serverRooms?.find(isMain)?.id ?? null;
  const knownMainId = mainId ?? cachedRooms?.find(isMain)?.id ?? null;

  useEffect(() => {
    if (serverRooms) writeKv(ROOMS_KEY, JSON.stringify({ v: 1, deviceId: session.deviceId, rooms: serverRooms }));
  }, [serverRooms, session.deviceId]);

  // --- current room: one writer ---
  const [currentKey, setCurrentKey] = useState<string>(MAIN_KEY);
  const mainIdRef = useRef(knownMainId);
  mainIdRef.current = knownMainId;
  const currentKeyRef = useRef(currentKey);
  currentKeyRef.current = currentKey;
  // `open` only ever takes an id that is one of the owner's rooms (or one the owner just made): a link or a stale screen cannot invent one.
  const roomsRef = useRef<RoomSummary[]>(rooms);
  roomsRef.current = rooms;
  const createdIds = useRef(new Set<string>());
  const canOpen = useCallback(
    (id: string) => id === MAIN_KEY || id === mainIdRef.current || createdIds.current.has(id) || roomsRef.current.some((r) => r.id === id),
    [],
  );

  // --- per-room outbox ---
  const [outboxMap, setOutboxMap] = useState<OutboxMap>(() => initialOutbox(session.deviceId));
  const mapRef = useRef(outboxMap);
  const restored = useRef<{ key: string; clientId: string }[]>(
    Object.entries(outboxMap).flatMap(([key, s]) => s.items.filter((i) => i.status === "pending").map((i) => ({ key, clientId: i.clientId }))),
  );
  const updateOutbox = useCallback((key: string, fn: (prev: OutboxState) => OutboxState) => {
    const next = updateRoomOutbox(mapRef.current, key, mainIdRef.current, fn);
    if (next === mapRef.current) return;
    mapRef.current = next;
    setOutboxMap(next);
  }, []);
  useEffect(() => {
    writeKv(OUTBOX_KEY, serializeOutboxMap(outboxMap, session.deviceId));
  }, [outboxMap, session.deviceId]);
  useEffect(() => {
    if (!knownMainId || !mapRef.current[MAIN_KEY]) return;
    mapRef.current = mergeMainKey(mapRef.current, knownMainId);
    setOutboxMap(mapRef.current);
  }, [knownMainId]);

  // Mutations through a ref: delivery (and the bridge's outbox API) stays stable for the whole session.
  const muts = useRef({ sendMut, askMut, markReadMut });
  muts.current = { sendMut, askMut, markReadMut };

  const deliver = useCallback(
    (roomKey: string, clientId: string, opts?: { replay?: boolean }) => {
      const { sendMut, askMut, markReadMut } = muts.current;
      const item = outboxFor(mapRef.current, roomKey, mainIdRef.current).items.find((i) => i.clientId === clientId);
      if (!item) return;
      const target = resolveRoomKey(roomKey, mainIdRef.current);
      const roomArg = target === MAIN_KEY ? {} : { roomId: target as never };
      // An aside is never an ask: whatever its words, it goes out as `messages.send` with `aside: true` and nothing that reaches an agent.
      const everyone = !item.aside && hasEveryoneMention(item.text);
      const question = everyone ? askQuestionFrom(item.text) : "";
      if (everyone && !question) {
        updateOutbox(roomKey, (s) => markOutboxFailed(s, clientId, "Add a question after @everyone."));
        return;
      }
      // "@everyone …" is an Ask: one owner message plus the roll-call, deduped by the same clientId.
      const request: Promise<{ messageId: string; seq: number }> = everyone
        ? askMut({ sessionToken, ...roomArg, question, clientId, ...(item.blind ? { blind: true } : {}) })
        : sendMut({
            sessionToken,
            ...roomArg,
            text: item.text,
            clientId,
            via: "app",
            ...(item.replyTo ? { replyTo: item.replyTo } : {}),
            // A topic would make an aside a command or a Make; the server refuses it (`ASIDE_REFUSED`), so it is never sent with one.
            ...(item.topic && !item.aside ? { topic: item.topic } : {}),
            ...(item.aside ? { aside: true } : {}),
          });
      request
        .then((ack) => {
          updateOutbox(roomKey, (s) => markOutboxSent(s, clientId, { messageId: ack.messageId, seq: ack.seq }));
          // The owner's own send moves the read mark only when the owner is in that room, looking at it: not for a line replayed after a
          // relaunch, while the app is in the background, or in a room the owner has left (agent posts there are still unread).
          const here = resolveRoomKey(currentKeyRef.current, mainIdRef.current) === target;
          if (!opts?.replay && here && AppState.currentState === "active") void markReadMut({ sessionToken, ...roomArg, seq: ack.seq }).catch(() => undefined);
        })
        .catch((err: unknown) => updateOutbox(roomKey, (s) => markOutboxFailed(s, clientId, refusalCodeOf(err) === "ASIDE_REFUSED" ? ASIDE_REFUSED_WORDS : errorMessage(err, "Not sent"))));
    },
    [sessionToken, updateOutbox],
  );

  // Lines queued in an earlier run go out once the server has told us which room is Main.
  useEffect(() => {
    if (!mainId || restored.current.length === 0) return;
    const list = restored.current;
    restored.current = [];
    for (const { key, clientId } of list) deliver(key, clientId, { replay: true });
  }, [mainId, deliver]);

  const outboxApi = useMemo(
    () => ({
      send: (roomKey: string, text: string, opts?: SendOptions) => {
        const clientId = generateClientId();
        updateOutbox(roomKey, (s) =>
          enqueueOutboxMessage(s, {
            text,
            clientId,
            ...(opts?.replyTo ? { replyTo: opts.replyTo } : {}),
            // An aside carries no topic and is never an ask; Blind belongs to an ask only.
            ...(opts?.topic && !opts.aside ? { topic: opts.topic } : {}),
            ...(opts?.aside ? { aside: true } : {}),
            ...(opts?.blind && !opts.aside ? { blind: true } : {}),
          }).state,
        );
        deliver(roomKey, clientId);
      },
      retry: (roomKey: string, clientId: string) => {
        updateOutbox(roomKey, (s) => retryOutboxMessage(s, clientId));
        deliver(roomKey, clientId);
      },
      dismiss: (roomKey: string, clientId: string) => updateOutbox(roomKey, (s) => dismissOutboxMessage(s, clientId)),
      reconcile: (roomKey: string, messages: readonly RoomMessage[]) => updateOutbox(roomKey, (s) => (s.items.length ? reconcileOutboxWithFeed(s, messages) : s)),
    }),
    [deliver, updateOutbox],
  );

  // --- drafts: a ref, so typing never re-renders the app ---
  const drafts = useRef(new Map<string, string>());
  const draftMeta = useRef(new Map<string, DraftMeta>());

  // --- the current room ---
  const roomId = currentKey === MAIN_KEY ? knownMainId : currentKey;
  const current = rooms.find((r) => r.id === roomId) ?? null;
  const currentIsMain = currentKey === MAIN_KEY;
  const [roomValue, setRoomValue] = useState<RoomContextValue | null>(null);

  const actions: RoomsActions = useMemo(
    () => ({
      open: (id) => {
        if (!canOpen(id)) return;
        setCurrentKey(id === mainIdRef.current || id === MAIN_KEY ? MAIN_KEY : id);
      },
      canOpen,
      currentKey: () => currentKeyRef.current,
      create: async (d) => {
        try {
          const res = await createMut({ sessionToken, name: d.name.trim(), ...(d.purpose?.trim() ? { purpose: d.purpose.trim() } : {}), members: d.members });
          // The list may not show it yet when New room opens it: remember it as the owner's.
          createdIds.current.add(res.id);
          return res.id;
        } catch (err) {
          throw new Error(errorMessage(err, "Couldn't create the room. Try again."), { cause: err });
        }
      },
      update: async (id, patch) => {
        try {
          await updateMut({
            sessionToken,
            roomId: id as never,
            ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
            ...(patch.purpose !== undefined ? { purpose: patch.purpose === null ? null : patch.purpose.trim() } : {}),
            ...(patch.members !== undefined ? { members: patch.members } : {}),
            ...(patch.paused !== undefined ? { paused: patch.paused } : {}),
          });
        } catch (err) {
          throw new Error(errorMessage(err, "Couldn't save that. Try again."), { cause: err });
        }
      },
      reorder: async (ids) => {
        const patches = orderPatches(serverRooms ?? rooms, ids);
        if (!patches.length) return true;
        setOrderOverride(ids);
        try {
          await Promise.all(patches.map((p) => updateMut({ sessionToken, roomId: p.id as never, order: p.order })));
          return true;
        } catch {
          return false;
        } finally {
          // Success: the live list carries the new order. Failure: this puts the old order back.
          setOrderOverride(null);
        }
      },
      archive: async (id) => {
        try {
          await archiveMut({ sessionToken, roomId: id as never });
        } catch (err) {
          throw new Error(errorMessage(err, "Couldn't archive the room. Try again."), { cause: err });
        }
        setCurrentKey((k) => (k === id ? MAIN_KEY : k));
      },
      unarchive: async (id) => {
        try {
          await unarchiveMut({ sessionToken, roomId: id as never });
        } catch (err) {
          throw new Error(errorMessage(err, "Couldn't bring the room back. Try again."), { cause: err });
        }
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
    [archiveMut, canOpen, createMut, rooms, serverRooms, sessionToken, unarchiveMut, updateMut],
  );

  // With no list yet and no cache (first launch offline), fall back to Main alone after a moment.
  const [graceOver, setGraceOver] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setGraceOver(true), 2500);
    return () => clearTimeout(t);
  }, []);
  const status: RoomsState["status"] = serverRooms || cachedRooms || graceOver ? "ready" : "loading";
  const value = useMemo(
    () => ({
      rooms: {
        status,
        rooms,
        archived,
        currentKey,
        mainId: knownMainId,
        totalUnread: totalUnread(rooms),
        pendingSends: pendingTotal(outboxMap),
      } satisfies RoomsState,
      actions,
    }),
    [status, rooms, archived, currentKey, knownMainId, outboxMap, actions],
  );

  return (
    <RoomsContext.Provider value={value}>
      <LiveRoomBridge
        key={currentIsMain ? MAIN_KEY : currentKey}
        session={session}
        roomKey={currentIsMain ? (knownMainId ?? MAIN_KEY) : currentKey}
        roomId={roomId}
        isMain={currentIsMain}
        summary={current}
        outbox={outboxFor(outboxMap, currentIsMain ? MAIN_KEY : currentKey, knownMainId)}
        outboxApi={outboxApi}
        onValue={setRoomValue}
        onSignedOut={onSignedOut}
      />
      <RoomProvider value={roomValue ?? openingRoomValue("live", currentKey)}>{children}</RoomProvider>
    </RoomsContext.Provider>
  );
}

export type OutboxApi = {
  send: (roomKey: string, text: string, opts?: SendOptions) => void;
  retry: (roomKey: string, clientId: string) => void;
  dismiss: (roomKey: string, clientId: string) => void;
  reconcile: (roomKey: string, messages: readonly RoomMessage[]) => void;
};
