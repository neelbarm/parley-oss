// Ownership: Live room bridge — one room's Convex owner API (live queries + mutations, every one scoped to `roomId`)
// mapped onto the RoomContext contract. LiveRoomsProvider renders it keyed per room and passes its value up, so a room
// switch unmounts it: every subscription, ref and late reply of the old room goes with it.
import {
  backfillFeedGap,
  findFeedGap,
  generateClientId,
  IPHONE_SETUP_TOKEN_LABEL,
  MAX_CACHED_ROWS,
  mergeFeedWindow,
  PARTICIPANT_DEFAULTS,
  parseRoomCache,
  type CachedMessage,
  serializeRoomCache,
  upsertBySeq,
  type AgentHandle,
  type OutboxState,
} from "@parley/core";
import * as Crypto from "expo-crypto";
import { useAction, useConvex, useConvexConnectionState, useMutation, useQuery } from "convex/react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { nativeShareIo } from "../lib/picker";
import { createUrlCache, isOwnFileUrl } from "../media/fileUrls";
import { shareFile as runShare } from "../lib/upload";
import { readRoomCacheRaw, writeRoomCacheRaw } from "../lib/roomCache";
import { needsTextContent } from "../room/artifactPreview";
import { isInFlight, makeKindFor, makeSourceIds, runLabel } from "../room/make";
import { calendarPrefOn, clearSharedCalendar } from "./connections/deviceCalendar";
import { useConnections } from "./connections/ConnectionsContext";
import { api, errorMessage } from "./convexApi";
import type { OutboxApi } from "./LiveRoomsProvider";
import { askRefusalWords, refusalCodeOf } from "../room/blindWords";
import { QUESTION_OFFLINE_SENTENCE } from "../room/questionCopy";
import { cleanMembers, OFFLINE_TRY_AGAIN, type RoomSummary } from "./rooms";
import { CONVEX_SITE_URL, type DeviceSession } from "./session";
import type {
  AgentRow,
  AskView,
  ArtifactSummary,
  FeedMessage,
  HiddenMessageView,
  LiveRow,
  MakeOutcome,
  PendingActionView,
  RoomActions,
  RoomContextValue,
  RoomState,
  TokenRow,
  VersionMeta,
} from "./types";

type FeedRow = NonNullable<ReturnType<typeof useFeed>>["messages"][number];

function useFeed(sessionToken: string, roomArg: { roomId?: never }) {
  return useQuery(api.messages.feed, { sessionToken, ...roomArg, limit: 60 });
}

function toFeedMessage(m: FeedRow): FeedMessage {
  return {
    id: m.id,
    seq: m.seq,
    author: m.author,
    authorType: m.authorType,
    text: m.text,
    replyTo: m.replyTo,
    mentions: m.mentions,
    artifactId: m.artifactId,
    artifactVersion: m.artifactVersion,
    askId: m.askId,
    topic: m.topic,
    via: m.via,
    clientId: m.clientId,
    status: m.status,
    hop: m.hop,
    hasControlChars: m.hasControlChars,
    createdAt: m.createdAt,
    // Older cached rows and rows from before B4 carry no glyph view: they draw nothing rather than an emoji.
    glyphs: (m.glyphs ?? []).map((g) => ({ glyph: g.glyph, participants: g.participants, notes: g.notes })),
    question: m.question ?? null,
    answerToQuestionId: m.answerToQuestionId ?? null,
    // B12: an aside is only the owner's; a sealed answer is an agent's answer to a blind ask that is still sealed from the other agents.
    aside: m.aside === true,
    sealed: m.sealed === true,
  };
}

/** Core's offline cache row is strict and still carries the old emoji groups: glyphs, cards and answer links are not cached, the live feed restores them. */
function toCachedRow(m: FeedMessage): CachedMessage {
  // An aside keeps its flag (core's cache row carries `aside`). `sealed` is not cached: it can outlive the ask's close, and the answer's
  // note reads "sealed" from the ask itself while it is open (WEB13 review).
  const { glyphs: _glyphs, question: _question, answerToQuestionId: _answerTo, aside, sealed: _sealed, ...rest } = m;
  return { ...rest, ...(aside ? { aside: true } : {}), reactions: [] } as CachedMessage;
}

function fromCachedRow(m: CachedMessage): FeedMessage {
  const { reactions: _reactions, ...rest } = m;
  return { ...rest, glyphs: [], question: null, answerToQuestionId: null } as FeedMessage;
}

type MakeResult = { mode: "host" } | { mode: "agent_required"; target: "duet" | "muse"; displayName: string; draftText: string; topic: string };
function toOutcome(r: MakeResult): MakeOutcome {
  if (r.mode === "host") return { mode: "host" };
  return { mode: "agent_required", target: r.target, displayName: r.displayName, draftText: r.draftText, topic: r.topic };
}

/** Approval is bound to the exact payload the card showed: the hash of what we displayed, not what we were told. */
export async function payloadHashOf(payload: string): Promise<string> {
  return (await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, payload)).toLowerCase();
}

const ALL_MEMBERS = cleanMembers(["muse", "instinct", "duet", "dots", "host"]);

export type BridgeProps = {
  session: DeviceSession;
  /** The room id, or `__main__` for Main before its id is known. */
  roomKey: string;
  roomId: string | null;
  isMain: boolean;
  summary: RoomSummary | null;
  outbox: OutboxState;
  outboxApi: OutboxApi;
  onValue: (v: RoomContextValue) => void;
  onSignedOut: () => void;
};

export const LiveRoomBridge = memo(function LiveRoomBridge({ session, roomKey, roomId, isMain, summary, outbox, outboxApi, onValue, onSignedOut }: BridgeProps) {
  const sessionToken = session.sessionToken;
  // Every room-owned call carries this. Main before `rooms.list` answered is the one time it is empty (the server means Main).
  const roomArg = useMemo(() => (roomId ? { roomId: roomId as never } : {}), [roomId]);
  const convex = useConvex();
  const conn = useConvexConnectionState();
  const connections = useConnections();
  const feed = useFeed(sessionToken, roomArg);
  const artifactsList = useQuery(api.artifacts.list, { sessionToken, ...roomArg, limit: 100 });
  const agentsList = useQuery(api.admin.listAgents, { sessionToken });
  const settings = useQuery(api.admin.getSettings, { sessionToken, ...roomArg });
  const cursors = useQuery(api.messages.getCursors, { sessionToken, ...roomArg });
  const devices = useQuery(api.auth.listDevices, { sessionToken });
  const hostStatus = useQuery(api.host.status, { sessionToken, ...roomArg });
  const presence = useQuery(api.presence.list, { sessionToken, ...roomArg });
  const asksList = useQuery(api.asks.list, { sessionToken, ...roomArg, limit: 20 });
  const pendingList = useQuery(api.admin.listPendingActions, { sessionToken, ...roomArg, status: "pending" });

  const reactMut = useMutation(api.messages.toggleReaction);
  const answerMut = useMutation(api.questions.answer);
  const markReadMut = useMutation(api.messages.markRead);
  const tickMut = useMutation(api.artifacts.tickChecklistItem);
  const pinMut = useMutation(api.artifacts.pin);
  const unpinMut = useMutation(api.artifacts.unpin);
  const modeMut = useMutation(api.admin.setAgentMode);
  const pauseMut = useMutation(api.admin.setAgentPaused);
  const roomPauseMut = useMutation(api.admin.setRoomPaused);
  const createTokenMut = useMutation(api.admin.createAgentToken);
  const revokeTokenMut = useMutation(api.admin.revokeAgentToken);
  const revokeDeviceMut = useMutation(api.auth.revokeDevice);
  const postAsAgentMut = useMutation(api.messages.postAsAgent);
  const createUploadMut = useMutation(api.uploads.create);
  const finalizeUploadAct = useAction(api.uploads.finalize);
  const makeMut = useMutation(api.maker.make);
  const todayMut = useMutation(api.maker.refreshToday);
  const compareMut = useMutation(api.asks.compare);
  const closeAskMut = useMutation(api.asks.close);
  const setBasisMut = useMutation(api.asks.setBasis);
  const verdictMut = useMutation(api.asks.requestVerdict);
  const resolveMut = useMutation(api.admin.resolvePendingAction);
  const getContentAct = useAction(api.artifacts.getContent);
  const saveWaveformMut = useMutation(api.artifacts.saveWaveform);
  const hideMut = useMutation(api.messages.hide);
  const unhideMut = useMutation(api.messages.unhide);

  // This room's last feed page survives a killed app; it seeds the room before the live query answers.
  const [cached] = useState(() => parseRoomCache(readRoomCacheRaw(roomKey, isMain), session.deviceId));
  // Every row ever seen this visit (plus the cached page), by seq: a shifted live slice never drops what we already hold.
  const [rows, setRows] = useState<FeedMessage[]>(() => (cached?.messages ?? []).map(fromCachedRow));
  const rowsRef = useRef(rows);
  // While a gap after background is being backfilled, rows below this seq stay hidden so the list never shows a hole.
  const [holdBelow, setHoldBelow] = useState<number | null>(null);
  const backfilling = useRef(false);
  const [hasMoreOlder, setHasMoreOlder] = useState(cached?.hasMoreOlder ?? true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [graceOver, setGraceOver] = useState(false);
  const [versions, setVersions] = useState<Record<string, VersionMeta[]>>({});
  const [content, setContent] = useState<Record<string, string>>({});
  const [contentFailed, setContentFailed] = useState<Record<string, true>>({});
  const [localRead, setLocalRead] = useState(0);
  const requested = useRef(new Set<string>());
  // A late reply for this room after it was switched away is dropped (the bridge is gone; this is belt and braces).
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );

  const latest = useMemo(() => (feed ? feed.messages.map(toFeedMessage) : []), [feed]);
  const allRows = useMemo(() => (holdBelow === null ? rows : rows.filter((m) => m.seq >= holdBelow)), [rows, holdBelow]);
  // A Host run in progress is a floor line / streaming row, not a message yet.
  const messages = useMemo(() => allRows.filter((m) => !isInFlight(m)), [allRows]);

  const commitRows = useCallback((next: FeedMessage[]) => {
    if (!alive.current) return;
    const prev = rowsRef.current;
    if (next.length === prev.length && next.every((r, i) => r === prev[i])) return;
    rowsRef.current = next;
    setRows(next);
  }, []);
  const convexRef = useRef(convex);
  convexRef.current = convex;

  // Fold each new live slice into the rows we hold; if it starts past our newest row, backfill the gap backwards.
  useEffect(() => {
    if (!feed) return;
    const held = rowsRef.current;
    const previousNewest = held.length ? held[held.length - 1]!.seq : null;
    const firstLive = latest[0]?.seq ?? null;
    const merged = mergeFeedWindow(held, latest, { hasMore: feed.hasMore });
    commitRows(merged);
    if (!feed.hasMore || (firstLive !== null && merged[0]!.seq >= firstLive)) setHasMoreOlder(feed.hasMore);
    const gap = findFeedGap(previousNewest, firstLive);
    if (!gap || firstLive === null || previousNewest === null || backfilling.current) return;
    backfilling.current = true;
    setHoldBelow(firstLive);
    const dropStale = () => {
      commitRows(rowsRef.current.filter((r) => r.seq >= firstLive));
      if (alive.current) setHasMoreOlder(true);
    };
    backfillFeedGap<FeedMessage>({
      beforeSeq: firstLive,
      afterSeq: previousNewest,
      fetchPage: async (beforeSeq) => {
        const res = await convexRef.current.query(api.messages.feed, { sessionToken, ...roomArg, beforeSeq, limit: 50 });
        return { rows: res.messages.map(toFeedMessage), hasMore: res.hasMore };
      },
    })
      .then((res) => {
        if (res.closed) commitRows(upsertBySeq(rowsRef.current, res.rows));
        else {
          // Could not close the gap (offline or a huge gap): drop the older rows so there is no hole; scrolling up pages normally.
          dropStale();
          commitRows(upsertBySeq(rowsRef.current, res.rows));
        }
      })
      .catch(dropStale)
      .finally(() => {
        backfilling.current = false;
        if (alive.current) setHoldBelow(null);
      });
  }, [feed, latest, sessionToken, roomArg, commitRows]);

  useEffect(() => {
    outboxApi.reconcile(roomKey, messages);
  }, [messages, outboxApi, roomKey]);

  useEffect(() => {
    const t = setTimeout(() => setGraceOver(true), 2500);
    return () => clearTimeout(t);
  }, []);

  const roomName = summary?.name ?? feed?.roomName ?? cached?.roomName ?? "Parley";
  useEffect(() => {
    if (rows.length === 0 && !feed) return;
    writeRoomCacheRaw(
      serializeRoomCache({
        deviceId: session.deviceId,
        roomName,
        hasMoreOlder: hasMoreOlder || rows.length > MAX_CACHED_ROWS,
        // An aside is cached with its flag, so it comes back as an aside; left out, one older than the live window was lost for good.
        messages: rows.filter((m) => !isInFlight(m)).map(toCachedRow),
        // The outbox is saved per room by LiveRoomsProvider.
        outbox: [],
      }),
      roomKey,
      isMain,
    );
  }, [rows, feed, hasMoreOlder, roomName, session.deviceId, roomKey, isMain]);

  const loadContent = useCallback(
    async (versionId: string) => {
      if (!CONVEX_SITE_URL || requested.current.has(`c:${versionId}`)) return;
      requested.current.add(`c:${versionId}`);
      try {
        const res = await fetch(`${CONVEX_SITE_URL}/files/${encodeURIComponent(versionId)}`, {
          headers: { Authorization: `Bearer ${sessionToken}` },
        });
        if (!res.ok) throw new Error(String(res.status));
        const text = await res.text();
        if (!alive.current) return;
        setContent((c) => ({ ...c, [versionId]: text }));
        setContentFailed((f) => {
          const { [versionId]: _gone, ...rest } = f;
          return rest;
        });
      } catch {
        requested.current.delete(`c:${versionId}`);
        if (alive.current) setContentFailed((f) => ({ ...f, [versionId]: true }));
      }
    },
    [sessionToken],
  );

  // Signed file URLs come from the owner action (a fresh token every call; a cached query result could already be expired).
  const getContentRef = useRef(getContentAct);
  getContentRef.current = getContentAct;
  const roomArgRef = useRef(roomArg);
  roomArgRef.current = roomArg;
  const [urls] = useState(() =>
    createUrlCache(async (versionId) => {
      const res = await getContentRef.current({ sessionToken, ...roomArgRef.current, versionId: versionId as never });
      if (!res) return null;
      const url = res.signedUrl && isOwnFileUrl(res.signedUrl, CONVEX_SITE_URL) ? res.signedUrl : null;
      return { url, kind: res.kind };
    }),
  );

  const ensureArtifact = useCallback(
    (artifactId: string) => {
      if (requested.current.has(`a:${artifactId}`)) return;
      requested.current.add(`a:${artifactId}`);
      convex
        .query(api.artifacts.get, { sessionToken, ...roomArg, artifactId: artifactId as never })
        .then((res) => {
          if (!res || !alive.current) return;
          const vs: VersionMeta[] = res.versions.map((v) => ({
            id: v.id,
            n: v.n,
            kind: v.kind,
            title: v.title,
            mime: v.mime,
            size: v.size,
            madeBy: v.madeBy,
            url: v.url,
            createdAt: v.createdAt,
            ...(v.preview !== undefined ? { preview: v.preview } : {}),
          }));
          setVersions((all) => ({ ...all, [artifactId]: vs }));
          const current = vs.find((v) => v.n === res.artifact.currentVersion) ?? vs[0];
          if (current && needsTextContent(current.kind)) void loadContent(current.id);
        })
        .catch(() => requested.current.delete(`a:${artifactId}`));
    },
    [convex, loadContent, sessionToken, roomArg],
  );

  const artifacts = useMemo(() => {
    const out: Record<string, ArtifactSummary> = {};
    for (const a of artifactsList ?? []) out[a.id] = { ...a, filedBy: a.filedBy, slug: a.slug, ...(a.preview !== undefined ? { preview: a.preview } : {}) };
    return out;
  }, [artifactsList]);

  // Re-fetch versions when an artifact gains a version (card updates in place).
  const seenVersion = useRef(new Map<string, number>());
  useEffect(() => {
    for (const a of Object.values(artifacts)) {
      const prev = seenVersion.current.get(a.id);
      if (prev !== undefined && prev !== a.currentVersion) {
        requested.current.delete(`a:${a.id}`);
        ensureArtifact(a.id);
      }
      seenVersion.current.set(a.id, a.currentVersion);
    }
  }, [artifacts, ensureArtifact]);

  const agents: AgentRow[] = useMemo(() => {
    const lastPost = new Map<string, number>();
    for (const m of messages) lastPost.set(m.author, m.createdAt);
    return (agentsList ?? [])
      .filter((a) => a.kind !== "owner")
      .map((a) => ({
        handle: a.handle as AgentHandle | "host",
        displayName: a.displayName,
        mode: a.mode,
        paused: a.paused,
        activeTokens: a.activeTokens,
        lastUsedAt: a.lastUsedAt,
        lastPostAt: lastPost.get(a.handle) ?? null,
      }));
  }, [agentsList, messages]);

  // Host runs come from the message itself (thinking, then streaming text); agents' floor from presence.
  const live: LiveRow[] = useMemo(() => {
    const out: LiveRow[] = [];
    const now = Date.now();
    const running = new Set<string>();
    for (const m of allRows) {
      if (!isInFlight(m)) continue;
      running.add(m.author);
      out.push({ id: m.id, author: m.author, phase: m.status === "thinking" ? "thinking" : "streaming", text: m.text, label: runLabel(m.topic), startedAt: m.createdAt, topic: m.topic ?? null });
    }
    for (const p of presence ?? []) {
      if (p.state !== "thinking" || p.participant === "owner" || running.has(p.participant)) continue;
      if (p.expiresAt !== null && p.expiresAt <= now) continue;
      out.push({ id: `presence:${p.participant}`, author: p.participant, phase: "thinking", text: "", label: null, startedAt: p.updatedAt });
    }
    return out;
  }, [allRows, presence]);

  const asks: AskView[] = useMemo(
    () =>
      (asksList ?? []).map((a) => ({
        id: a.id,
        messageId: a.messageId,
        question: a.question,
        targets: a.targets,
        answers: a.answers,
        compareArtifactId: a.compareArtifactId,
        createdAt: a.createdAt,
        updatedAt: a.updatedAt,
        blind: a.blind === true,
        closedAt: a.closedAt ?? null,
        absent: a.absent ?? [],
        primaryAnswerId: a.primaryAnswerId === null || a.primaryAnswerId === undefined ? null : String(a.primaryAnswerId),
        verdictArtifactId: a.verdictArtifactId === null || a.verdictArtifactId === undefined ? null : String(a.verdictArtifactId),
        chair: a.chair ?? null,
        seats: (a.rollCall ?? []).map((c) => ({ handle: c.handle, answeredAt: c.answeredAt ?? null, arrivalIndex: c.arrivalIndex ?? null })),
      })),
    [asksList],
  );

  // A card that expires while the list is quiet must still go: wake once at the next expiry.
  const [expiryTick, setExpiryTick] = useState(0);
  useEffect(() => {
    const now = Date.now();
    const next = Math.min(Infinity, ...(pendingList ?? []).filter((p) => p.status === "pending" && p.expiresAt > now).map((p) => p.expiresAt));
    if (!Number.isFinite(next)) return;
    const id = setTimeout(() => setExpiryTick((n) => n + 1), Math.min(next - now + 50, 2_147_000_000));
    return () => clearTimeout(id);
  }, [pendingList, expiryTick]);
  const pendingActions: PendingActionView[] = useMemo(() => {
    const now = Date.now();
    return (pendingList ?? [])
      .filter((p) => p.status === "pending" && p.expiresAt > now)
      .map((p) => ({
        id: p.id,
        type: p.type,
        payload: p.payload,
        argsDisplay: p.argsDisplay ?? null,
        payloadHash: p.payloadHash,
        expiresAt: p.expiresAt,
        proposedBy: p.proposedBy,
        messageId: p.messageId,
        createdAt: p.createdAt,
      }));
  }, [pendingList, expiryTick]);

  const ownerCursor = cursors?.find((c) => c.participant === "owner")?.lastSeq ?? 0;
  // A pasted reply keeps one clientId until it is acknowledged, so a retry after a lost answer cannot post twice (the server dedupes by it).
  const pasteIds = useRef(new Map<string, string>());
  const onlineRef = useRef(false);
  onlineRef.current = conn.isWebSocketConnected;
  const hostIsMaker = hostStatus
    ? hostStatus.maker === "host" && hostStatus.reason !== "ended" && hostStatus.reason !== "disabled"
    : (settings?.maker ?? "host") === "host" && (settings?.hostEnabled ?? false);

  const run = useCallback(async <T,>(p: Promise<T>, fallback: string): Promise<T> => {
    try {
      return await p;
    } catch (err) {
      throw new Error(errorMessage(err, fallback), { cause: err });
    }
  }, []);

  const actions: RoomActions = useMemo(
    () => ({
      send: (text, opts) => outboxApi.send(roomKey, text, opts),
      retry: (clientId) => outboxApi.retry(roomKey, clientId),
      dismissOutbox: (clientId) => outboxApi.dismiss(roomKey, clientId),
      react: (messageId, glyph) => void reactMut({ sessionToken, ...roomArg, messageId: messageId as never, glyph }).catch(() => undefined),
      answerQuestion: async (question, answer) => {
        if (!onlineRef.current) throw new Error(QUESTION_OFFLINE_SENTENCE);
        await run(
          answerMut({
            sessionToken,
            ...roomArg,
            questionId: question.id as never,
            ...(answer.option !== undefined ? { option: answer.option } : {}),
            ...(answer.text !== undefined ? { text: answer.text } : {}),
            clientId: `q-${question.id}`,
          }),
          "Couldn't send your answer. Try again.",
        );
      },
      loadOlder: () => {
        if (loadingOlder || !hasMoreOlder) return;
        const first = messages[0];
        if (!first) return;
        setLoadingOlder(true);
        convex
          .query(api.messages.feed, { sessionToken, ...roomArg, beforeSeq: first.seq, limit: 50 })
          .then((res) => {
            if (!alive.current) return;
            commitRows(upsertBySeq(rowsRef.current, res.messages.map(toFeedMessage)));
            setHasMoreOlder(res.hasMore);
          })
          .catch(() => undefined)
          .finally(() => {
            if (alive.current) setLoadingOlder(false);
          });
      },
      markRead: (seq, forKey) => {
        // Only the room the caller rendered, and only a foreground, looking-at-it app, marks messages read.
        if (forKey !== roomKey) return;
        if (AppState.currentState !== "active") return;
        if (seq <= Math.max(localRead, ownerCursor)) return;
        setLocalRead(seq);
        void markReadMut({ sessionToken, ...roomArg, seq }).catch(() => undefined);
      },
      loadContent,
      ensureArtifact,
      tick: (artifactId, itemId, done) =>
        void tickMut({ sessionToken, ...roomArg, artifactId: artifactId as never, itemId, done }).catch(() => undefined),
      pin: async (artifactId) => {
        try {
          await pinMut({ sessionToken, ...roomArg, artifactId: artifactId as never });
          return true;
        } catch {
          return false;
        }
      },
      unpin: (artifactId) => void unpinMut({ sessionToken, ...roomArg, artifactId: artifactId as never }).catch(() => undefined),
      undoVersion: () => undefined,
      runChip: () => "done",
      runNotice: () => undefined,
      make: async (req) => {
        // A mutation made offline waits for the connection and would run later, hours after the owner asked.
        if (!onlineRef.current) throw new Error(OFFLINE_TRY_AGAIN);
        if (req.kind === "today") {
          if (!isMain) throw new Error("Today lives in Main.");
          return toOutcome(await run(todayMut({ sessionToken, ...roomArg }), "Couldn't update Today. Try again."));
        }
        const { kind, instructions } = makeKindFor(req.recipe, req.argument);
        const messageIds = makeSourceIds(messages) as never[];
        if (messageIds.length === 0) throw new Error("There's nothing to make from yet.");
        const extra = { kind, messageIds, ...(instructions ? { instructions } : {}) };
        if (!hostIsMaker) {
          const d = await run(convex.query(api.maker.prepareAgentMake, { sessionToken, ...roomArg, ...extra }), "Couldn't prepare that. Try again.");
          return { mode: "agent_required", target: d.target, displayName: d.displayName, draftText: d.draftText, topic: d.topic };
        }
        return toOutcome(await run(makeMut({ sessionToken, ...roomArg, ...extra }), "Couldn't make that. Try again."));
      },
      compareAsk: async (askId) => {
        if (!onlineRef.current) throw new Error(OFFLINE_TRY_AGAIN);
        return toOutcome(await run(compareMut({ sessionToken, ...roomArg, askId: askId as never }), "Couldn't compare the answers. Try again."));
      },
      closeAsk: async (askId) => {
        if (!onlineRef.current) throw new Error(OFFLINE_TRY_AGAIN);
        try {
          const r = await closeAskMut({ sessionToken, ...roomArg, askId: askId as never });
          return { absent: r.absent as AgentHandle[] };
        } catch (err) {
          throw new Error(askRefusalWords(refusalCodeOf(err)), { cause: err });
        }
      },
      setBasis: async (askId, messageId) => {
        if (!onlineRef.current) throw new Error(OFFLINE_TRY_AGAIN);
        try {
          await setBasisMut({ sessionToken, ...roomArg, askId: askId as never, messageId: messageId as never });
        } catch (err) {
          throw new Error(askRefusalWords(refusalCodeOf(err)), { cause: err });
        }
      },
      requestVerdict: async (askId, target) => {
        if (!onlineRef.current) throw new Error(OFFLINE_TRY_AGAIN);
        try {
          // The target is named here, so the button's name and the request are the same agent whatever the server's default.
          const r = await verdictMut({ sessionToken, ...roomArg, askId: askId as never, target });
          return { created: r.created };
        } catch (err) {
          throw new Error(askRefusalWords(refusalCodeOf(err), PARTICIPANT_DEFAULTS[target].displayName), { cause: err });
        }
      },
      watchAsk: (askId, onDetail) => {
        const w = convex.watchQuery(api.asks.get, { sessionToken, ...roomArg, askId: askId as never });
        const push = () => {
          try {
            const v = w.localQueryResult();
            if (v === undefined) return;
            onDetail(
              v === null
                ? null
                : {
                    answers: v.answerPreviews.map((a) => ({ participant: a.participant, messageId: String(a.messageId), seq: a.seq, text: a.text, createdAt: a.createdAt, index: a.index, sealed: a.sealed })),
                    verdictRequest: v.verdictRequest ? { requestId: String(v.verdictRequest.requestId), target: v.verdictRequest.target, status: v.verdictRequest.status, createdAt: v.verdictRequest.createdAt, expiresAt: v.verdictRequest.expiresAt } : null,
                  },
            );
          } catch {
            // A failed read leaves the last value on screen; the error boundary owns auth failures.
          }
        };
        const stop = w.onUpdate(push);
        push();
        return () => stop();
      },
      resolvePendingAction: async (action, decision) => {
        let payloadHash: string | undefined;
        if (decision === "approve") {
          if (!onlineRef.current) throw new Error(OFFLINE_TRY_AGAIN);
          payloadHash = await payloadHashOf(action.payload);
          if (payloadHash !== action.payloadHash.toLowerCase()) throw new Error("This card changed. Look at it again before approving.");
        }
        const res = await run(
          resolveMut({ sessionToken, ...roomArg, actionId: action.id as never, decision, ...(payloadHash ? { payloadHash } : {}) }),
          "Couldn't do that. Try again.",
        );
        return res.status;
      },
      setAgentMode: (participant, mode) => void modeMut({ sessionToken, participant, mode }).catch(() => undefined),
      setAgentPaused: (participant, paused) => void pauseMut({ sessionToken, participant, paused }).catch(() => undefined),
      // Main without a room id keeps the old global pause flag in step with Main's (server rule); other rooms pause alone.
      setRoomPaused: (paused) =>
        void roomPauseMut(isMain ? { sessionToken, paused } : { sessionToken, ...roomArg, paused }).catch(() => undefined),
      mintToken: async (participant) => {
        const res = await createTokenMut({ sessionToken, participant, label: IPHONE_SETUP_TOKEN_LABEL });
        return { token: res.token, tokenId: res.tokenId };
      },
      listTokens: async (participant) => {
        const list = await convex.query(api.admin.listAgentTokens, { sessionToken, participant });
        return list.map(
          (r): TokenRow => ({
            id: r.id,
            participant,
            label: r.label,
            createdAt: r.createdAt,
            revokedAt: r.revokedAt,
            lastUsedAt: r.lastUsedAt,
          }),
        );
      },
      revokeToken: async (tokenId) => {
        await revokeTokenMut({ sessionToken, tokenId });
      },
      revokeDevice: async (deviceId) => {
        await revokeDeviceMut({ sessionToken, deviceId: deviceId as never });
      },
      signOut: async () => {
        // While the session still works, take the shared calendar off the server (best effort, bounded).
        if (onlineRef.current && calendarPrefOn()) await clearSharedCalendar(connections);
        await revokeDeviceMut({ sessionToken, deviceId: session.deviceId as never }).catch(() => undefined);
        onSignedOut();
      },
      postAsAgent: async (handle, text, opts) => {
        // A mutation made offline would wait for the connection and could post later; say "no" now instead.
        if (!onlineRef.current) return false;
        const pasteKey = `${handle}\u0000${opts?.askId ?? ""}\u0000${text}`;
        const clientId = pasteIds.current.get(pasteKey) ?? generateClientId();
        pasteIds.current.set(pasteKey, clientId);
        try {
          await postAsAgentMut({
            sessionToken,
            ...roomArg,
            participant: handle,
            text,
            clientId,
            ...(opts?.askId ? { askId: opts.askId as never } : {}),
          });
          pasteIds.current.delete(pasteKey);
          return true;
        } catch {
          return false;
        }
      },
      shareFile: (file, opts) =>
        runShare(
          file,
          {
            ...nativeShareIo,
            create: (a) => createUploadMut({ sessionToken, ...roomArg, ...a, attributedTo: "owner" }),
            finalize: async (a) => {
              await finalizeUploadAct({ sessionToken, ...roomArg, uploadId: a.uploadId as never, storageId: a.storageId as never });
            },
          },
          { ...(opts?.signal ? { signal: opts.signal } : {}), online: () => onlineRef.current },
        ),
      fileUrl: (versionId, opts) => urls.get(versionId, opts).catch(() => null),
      saveWaveform: async (_artifactId, versionId, peaks) => {
        try {
          const res = await saveWaveformMut({ sessionToken, ...roomArg, versionId: versionId as never, peaks });
          return res.saved;
        } catch {
          return false;
        }
      },
      hideMessage: async (messageId) => {
        if (!onlineRef.current) throw new Error(OFFLINE_TRY_AGAIN);
        await run(hideMut({ sessionToken, ...roomArg, messageId: messageId as never }), "Couldn't hide that message. Try again.");
        // The feed drops it on the next answer; rows already held (older pages) must drop it too.
        commitRows(rowsRef.current.filter((r) => r.id !== messageId));
      },
      unhideMessage: async (messageId) => {
        if (!onlineRef.current) throw new Error(OFFLINE_TRY_AGAIN);
        await run(unhideMut({ sessionToken, ...roomArg, messageId: messageId as never }), "Couldn't restore that message. Try again.");
      },
      listHidden: async () => {
        const res = await run(
          convex.query(api.messages.listHidden, { sessionToken, ...roomArg, paginationOpts: { numItems: 50, cursor: null } }),
          "Couldn't load hidden messages.",
        );
        return res.page.map(
          (h): HiddenMessageView => ({
            id: h.id,
            seq: h.seq,
            author: h.author,
            text: h.text,
            artifactId: h.artifactId,
            createdAt: h.createdAt,
            hiddenAt: h.hiddenAt,
          }),
        );
      },
      demo: null,
    }),
    [
      commitRows, compareMut, convex, hideMut, saveWaveformMut, unhideMut, urls, createTokenMut, createUploadMut, ensureArtifact, finalizeUploadAct, hasMoreOlder, hostIsMaker, isMain,
      loadContent, loadingOlder, localRead, makeMut, markReadMut, messages, modeMut, onSignedOut, connections, outboxApi, ownerCursor, pauseMut, pinMut,
      postAsAgentMut, reactMut, answerMut, resolveMut, revokeDeviceMut, revokeTokenMut, roomArg, roomKey, roomPauseMut, run, session.deviceId,
      sessionToken, tickMut, todayMut, unpinMut,
    ],
  );

  const ready = (feed !== undefined && artifactsList !== undefined && agentsList !== undefined) || rows.length > 0;
  const state: RoomState = {
    mode: "live",
    roomKey,
    roomId,
    isMain,
    purpose: summary?.purpose ?? null,
    members: summary?.members ?? ALL_MEMBERS,
    pendingActions,
    status: ready ? "ready" : "loading",
    errorText: null,
    connection: conn.isWebSocketConnected ? "online" : conn.hasEverConnected || graceOver ? "offline" : "connecting",
    roomName,
    roomPaused: settings?.roomPaused ?? summary?.paused ?? feed?.roomPaused ?? false,
    maker: settings?.maker ?? "host",
    hostEnabled: settings?.hostEnabled ?? false,
    messages,
    hasMoreOlder,
    loadingOlder,
    artifacts,
    versions,
    content,
    contentFailed,
    agents,
    cursors: cursors ?? [],
    ownerLastReadSeq: Math.max(ownerCursor, localRead),
    asks,
    live,
    notices: [],
    outbox,
    devices: (devices?.devices ?? []).map((d) => ({
      id: d.id,
      name: d.name,
      platform: d.platform,
      lastSeenAt: d.lastSeenAt,
      revokedAt: d.revokedAt,
      isCurrent: d.isCurrent,
    })),
    siteUrl: CONVEX_SITE_URL,
    hostSpend: hostStatus
      ? { spentCents: hostStatus.spentTodayCents, reservedCents: hostStatus.reservedTodayCents, capCents: hostStatus.dailyCapCents }
      : null,
    supports: { undoVersion: false, make: true, asks: true, tokensList: true },
  };

  const value = useMemo(() => ({ state, actions }), [state, actions]);
  useLayoutEffect(() => {
    onValue(value);
  }, [value, onValue]);
  return null;
});
