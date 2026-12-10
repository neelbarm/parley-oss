// Ownership: live backend — Convex Owner API over one ConvexClient websocket, room-scoped queries/mutations, per-room outbox via @parley/core.
import { ConvexClient } from "convex/browser";
import {
  dismissOutboxMessage,
  enqueueOutboxMessage,
  generateClientId,
  hasEveryoneMention,
  MAX_ARTIFACT_TITLE_CHARS,
  markOutboxFailed,
  markOutboxSent,
  reconcileOutboxWithFeed,
  retryOutboxMessage,
  type ActionStatus,
  type AgentHandle,
  type OutboxState,
  type ParticipantMode,
  type ReactionGlyph,
  type ReplyMode,
  type RoomMessage,
} from "@parley/core";
import type { z } from "zod";
import { fetchArtifactFile, fetchSignedResource } from "../../platform/native";
import { fetchSignedBytes } from "./fileFetch";
import { Lru } from "../lru";
import { LiveAlerts } from "./liveAlerts";
import { LiveTasks } from "./liveTasks";
import { LiveRunner } from "./liveRunner";
import type { RunnerPort } from "../runner/types";
import { LiveObjects } from "./liveObjects";
import type { ObjectsPort } from "../objects/types";
import type { AlertsPort } from "../alerts/types";
import type { TasksPort } from "../tasks/types";
import { Store, reconcileFeedWindow } from "../store";
import {
  emptyRoomState,
  TOOL_CHANGED_SENTENCE,
  type ReactionGroupView,
  type AddConnectionInput,
  type AddConnectionResult,
  type ConnectionMode,
  type ConnectionsOverview,
  type RefreshToolsResult,
  type StartSignInInput,
  type StartSignInResult,
  type ToolCallView,
  type ToolKindView,
  type AgentToken,
  type ArchivedRoomSummary,
  type ArtifactDetail,
  type ArtifactSummary,
  type CreateRoomInput,
  type Device,
  type FileInDraft,
  type MakeInput,
  type MakeOutcome,
  type MemberSettingView,
  type PendingActionView,
  type PlaygroundArtifactItem,
  type PresenceFactsView,
  type RoomBackend,
  type RoomState,
  type RoomSummary,
  type SignedVersionUrl,
  type TodayData,
  type HiddenMessageView,
  type UpdateRoomInput,
  type UploadRow,
  type VersionPreview,
} from "../types";
import { UploadRefused, prepareUpload, sha256Hex, type PreparedUpload } from "../uploadCheck";
import {
  act,
  addConnectionSchema,
  agentsSchema,
  answerQuestionResultSchema,
  connectionsListSchema,
  refreshToolsSchema,
  startOAuthSchema,
  toolCallsSchema,
  archivedRoomSummarySchema,
  askCloseSchema,
  askCreateSchema,
  askGetSchema,
  askSummariesSchema,
  askVerdictResultSchema,
  artifactDetailSchema,
  artifactSummarySchema,
  createTokenSchema,
  cursorsSchema,
  devicesSchema,
  feedMessageSchema,
  feedSchema,
  fn,
  hostStatusSchema,
  presenceFactsSchema,
  roomMemberSettingsSchema,
  isSessionError,
  makeResultSchema,
  pairResultSchema,
  pendingActionsSchema,
  postAsAgentSchema,
  prepareAgentMakeSchema,
  readableError,
  resolveActionSchema,
  roomMutationReturnSchema,
  roomSummarySchema,
  sendResultSchema,
  settingsSchema,
  tokensSchema,
  uploadCreateSchema,
  uploadFinalizeSchema,
  versionPreviewSchema,
  signedUrlResultSchema,
  saveWaveformResultSchema,
  contentResultSchema,
  hiddenMessagesPageSchema,
} from "./convexApi";
import { OFFLINE_SENTENCE } from "../offline";
import { AskActionError, errorCodeOf, outboxFlagsOf, sendRefusal, withOutboxFlags, type AskAnswerView, type AskDetail, type AskView, type MessageMark } from "../asks";
import { answeredQuestion, mergeAnnotations, toggleOwnerGlyph } from "../annotations";
import { currentHostStatus } from "../hostStatus";
import { deriveHostActivity } from "./hostActivity";
import { isTrustedUploadUrl, postUploadBytes, uploadFailureCopy } from "./uploadTransport";
import { backfillGap, findGap } from "./backfill";
import {
  MAIN_OUTBOX_KEY,
  clearOutbox,
  countPendingOutboxByRoom,
  defaultStorage,
  loadOutboxByRoomForLaunch,
  saveOutboxByRoom,
  type KeyValueStore,
} from "./outboxPersistence";
import { readTextCapped } from "./readCapped";
import { findRundown } from "../today";

const PAGE = 50;
/** Page size when closing a feed gap (the server maximum). */
const BACKFILL_PAGE = 100;
const BACKFILL_ATTEMPTS = 3;
const BACKFILL_RETRY_MS = 2000;
const TEXT_CACHE_ENTRIES = 50;

export type SessionEndReason = "invalid" | "signed-out";
type FeedData = z.infer<typeof feedSchema>;

function toRoomMessage(m: z.infer<typeof feedMessageSchema>): RoomMessage {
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
  };
}

function toAskView(ask: z.infer<typeof askSummariesSchema>[number]): AskView {
  const arrivals = ask.rollCall
    .filter((c) => c.status === "answered" && c.answerMessageId !== null && c.arrivalIndex !== null)
    .map((c) => ({ handle: c.handle, messageId: c.answerMessageId!, index: c.arrivalIndex!, answeredAt: c.answeredAt ?? ask.updatedAt }))
    .sort((a, b) => a.index - b.index);
  return {
    id: ask.id,
    messageId: ask.messageId,
    question: ask.question,
    targets: ask.targets,
    answers: ask.answers,
    compareArtifactId: ask.compareArtifactId,
    createdAt: ask.createdAt,
    updatedAt: ask.updatedAt,
    blind: ask.blind,
    closedAt: ask.closedAt,
    absent: ask.absent,
    primaryAnswerId: ask.primaryAnswerId,
    verdictArtifactId: ask.verdictArtifactId,
    chair: ask.chair,
    arrivals,
  };
}

function toVersionPreview(p: z.infer<typeof versionPreviewSchema> | null | undefined): VersionPreview | null {
  if (!p) return null;
  return {
    bytes: p.bytes ?? 0,
    mime: p.mime ?? "",
    durationMs: p.durationMs ?? null,
    width: p.width ?? null,
    height: p.height ?? null,
    pageCount: p.pageCount ?? null,
    waveform: p.waveform ?? null,
  };
}

function toSummary(a: z.infer<typeof artifactSummarySchema>): ArtifactSummary {
  return {
    id: a.id,
    author: a.author,
    title: a.title,
    kind: a.kind,
    currentVersion: a.currentVersion,
    filedBy: a.filedBy,
    ticks: a.ticks,
    slug: a.slug,
    hasControlChars: a.hasControlChars,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
    ...(a.ownerOnly !== undefined ? { ownerOnly: a.ownerOnly } : {}),
    ...(typeof a.resultCardOf === "string" ? { resultCardOf: a.resultCardOf } : {}),
    ...(a.preview !== undefined ? { preview: toVersionPreview(a.preview) } : {}),
  };
}

function sortRooms(rooms: RoomSummary[]): RoomSummary[] {
  return [...rooms].sort((a, b) => {
    if (a.slug === "main" && b.slug !== "main") return -1;
    if (b.slug === "main" && a.slug !== "main") return 1;
    return a.order - b.order;
  });
}

/** Pulls the question out of an "@everyone …" draft (the server adds the agents' mentions itself). */
export function askQuestionFrom(text: string): string {
  return text.replace(/(^|\s)[@＠]everyone\b/gi, " ").replace(/\s+/g, " ").trim();
}

/** "docs.google.com/d/abc/edit" — readable, within the server's title cap. */
export function linkTitle(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname === "/" ? "" : u.pathname.replace(/\/$/, "");
    return `${u.host}${path}`.slice(0, MAX_ARTIFACT_TITLE_CHARS) || url.slice(0, MAX_ARTIFACT_TITLE_CHARS);
  } catch {
    return url.slice(0, MAX_ARTIFACT_TITLE_CHARS);
  }
}

function toOutcome(raw: unknown): MakeOutcome {
  const r = makeResultSchema.parse(raw);
  if (r.mode === "host") return { mode: "host" };
  return { mode: "agent_required", target: r.target, displayName: r.displayName, draftText: r.draftText, topic: r.topic };
}

/** Uploads are done once their message is in the feed; the row lingers briefly as "Filed." first. */
const UPLOAD_DONE_LINGER_MS = 1500;

export class LiveBackend implements RoomBackend {
  readonly mode = "live" as const;
  private readonly store: Store<RoomState>;
  private client: ConvexClient | null = null;
  private readonly textCache = new Lru<string>(TEXT_CACHE_ENTRIES);
  private readonly textInFlight = new Map<string, Promise<string>>();
  private readonly signedUrlCache = new Map<string, { data: SignedVersionUrl; expiresAt: number }>();
  private readonly signedUrlInFlight = new Map<string, Promise<SignedVersionUrl | null>>();
  /** Which room an artifact (and each of its versions) lives in, so Playground and Today can open objects outside the active room. */
  private readonly artifactRoomById = new Map<string, string>();
  private readonly versionRoomById = new Map<string, string>();
  private readonly outboxByRoom: Map<string, OutboxState>;
  private readonly uploadsByRoom = new Map<string, UploadRow[]>();
  private roomUnsubs: Array<() => void> = [];
  private currentRoomId: string | null = null;
  private mainRoomId: string | null = null;
  private readonly uploadAborts = new Map<string, AbortController>();
  private anchored = false;
  private olderLoaded = false;
  private gapRun: Promise<void> | null = null;
  private latestWindow: { roomKey: string; data: FeedData; incoming: RoomMessage[] } | null = null;
  private signingOut = false;
  private ended = false;
  /** Tasks, the two owner switches and Keep from agents (`convex/tasks.ts`, `artifacts.ts`). */
  readonly tasks: TasksPort = new LiveTasks({
    client: () => this.client,
    args: (extra) => this.args(extra),
    onSessionInvalid: () => this.onSessionInvalid(),
  });
  /** Alerts: badge counts, timed to-dos, quiet hours and previews (`convex/today.ts`, `push.ts`). */
  readonly alerts: AlertsPort = new LiveAlerts({
    client: () => this.client,
    args: (extra) => this.args(extra),
    onSessionInvalid: () => this.onSessionInvalid(),
  });
  /** The runner on this Mac (`convex/runner.ts`, TB6's TR1 contract). */
  readonly runner: RunnerPort = new LiveRunner({
    client: () => this.client,
    args: (extra) => this.args(extra),
    onSessionInvalid: () => this.onSessionInvalid(),
  });
  /** Maps, boards and lists (`convex/live.ts`, `proposals.ts`, `requests.ts`, `playground.ts`). */
  readonly objects: ObjectsPort = new LiveObjects({
    client: () => this.client,
    args: (extra) => this.args(extra),
    onSessionInvalid: () => this.onSessionInvalid(),
  });

  constructor(
    private readonly convexUrl: string,
    private readonly siteUrl: string,
    private readonly sessionToken: string,
    private readonly onSessionEnded: (reason: SessionEndReason) => void,
    private readonly storage: KeyValueStore | null = defaultStorage(),
  ) {
    // Unsent messages from the last run come back per-room as pending and retry in `start()` (same clientId, server dedupes).
    this.outboxByRoom = loadOutboxByRoomForLaunch(storage);
    this.store = new Store<RoomState>({
      ...emptyRoomState(),
      outbox: this.outboxByRoom.get(MAIN_OUTBOX_KEY) ?? { items: [] },
      pendingSendTotal: countPendingOutboxByRoom(this.outboxByRoom),
    });
  }

  getState = (): RoomState => this.store.get();
  subscribe = (l: () => void) => this.store.subscribe(l);

  private get c(): ConvexClient {
    if (!this.client) throw new Error("Live backend not started");
    return this.client;
  }

  private activeRoomKey(): string {
    return this.currentRoomId ?? this.mainRoomId ?? MAIN_OUTBOX_KEY;
  }

  private args(extra: Record<string, unknown> = {}): Record<string, unknown> {
    return { sessionToken: this.sessionToken, ...extra };
  }

  private roomArgs(roomKey: string | null, extra: Record<string, unknown> = {}): Record<string, unknown> {
    const resolved = roomKey && roomKey !== MAIN_OUTBOX_KEY ? roomKey : this.mainRoomId;
    return {
      sessionToken: this.sessionToken,
      ...(resolved !== null ? { roomId: resolved } : {}),
      ...extra,
    };
  }

  /** A room key the UI captured when a sheet opened ("main" = the Main room); falls back to the room on screen. */
  private capturedRoomKey(key: string | undefined): string {
    if (!key) return this.activeRoomKey();
    return key === "main" ? (this.mainRoomId ?? MAIN_OUTBOX_KEY) : key;
  }

  private resolveOutboxKey(roomKey: string): string {
    return roomKey === MAIN_OUTBOX_KEY && this.mainRoomId ? this.mainRoomId : roomKey;
  }

  private updateOutboxForRoom(roomKey: string, updater: (prev: OutboxState) => OutboxState): void {
    const key = this.resolveOutboxKey(roomKey);
    const prev = this.outboxByRoom.get(key) ?? { items: [] };
    const next = updater(prev);
    if (next.items.length === 0) this.outboxByRoom.delete(key);
    else this.outboxByRoom.set(key, next);
    saveOutboxByRoom(this.storage, this.outboxByRoom);
    const pendingSendTotal = countPendingOutboxByRoom(this.outboxByRoom);
    const isActive = key === this.activeRoomKey();
    this.store.update((s) => ({
      ...s,
      pendingSendTotal,
      ...(isActive ? { outbox: next } : {}),
    }));
  }

  private mergeMainOutboxKey(mainId: string): void {
    const legacy = this.outboxByRoom.get(MAIN_OUTBOX_KEY);
    if (!legacy || legacy.items.length === 0) return;
    const existing = this.outboxByRoom.get(mainId) ?? { items: [] };
    const seen = new Set(existing.items.map((i) => i.clientId));
    const merged: OutboxState = { items: [...existing.items, ...legacy.items.filter((i) => !seen.has(i.clientId))] };
    this.outboxByRoom.delete(MAIN_OUTBOX_KEY);
    this.outboxByRoom.set(mainId, merged);
    saveOutboxByRoom(this.storage, this.outboxByRoom);
  }

  /** Ends this session once; an explicit sign-out wins over the "invalid" errors the revoke itself causes. */
  private end(reason: SessionEndReason): void {
    if (this.ended) return;
    this.ended = true;
    this.onSessionEnded(this.signingOut ? "signed-out" : reason);
  }

  private onSessionInvalid = (): void => this.end("invalid");

  private fail = (err: unknown): void => {
    if (isSessionError(err)) {
      this.onSessionInvalid();
      return;
    }
    this.store.update((s) => (s.phase === "loading" ? { ...s, phase: "error", error: readableError(err) } : s));
  };

  /** Applies a feed window (plus any backfilled history) to the store. */
  private commitFeed(roomKey: string, data: FeedData, incoming: RoomMessage[], history: RoomMessage[]): void {
    const key = this.resolveOutboxKey(roomKey);
    if (this.activeRoomKey() !== key) return;
    this.store.update((s) => {
      const messages = reconcileFeedWindow(s.messages, incoming, { hasMore: data.hasMore, history });
      const outbox = reconcileOutboxWithFeed(this.outboxByRoom.get(key) ?? s.outbox, messages);
      if (outbox.items.length === 0) this.outboxByRoom.delete(key);
      else this.outboxByRoom.set(key, outbox);
      saveOutboxByRoom(this.storage, this.outboxByRoom);
      const activity = deriveHostActivity(messages);
      return {
        ...s,
        phase: "ready",
        error: null,
        roomName: data.roomName,
        roomPaused: data.roomPaused,
        messages,
        thinking: activity.thinking,
        streaming: activity.streaming,
        hasOlder: data.hasMore ? (this.olderLoaded || history.length > 0 ? s.hasOlder : true) : false,
        outbox,
        pendingSendTotal: countPendingOutboxByRoom(this.outboxByRoom),
      };
    });
  }

  /** Glyphs and question cards of a feed window, by message id (core's `RoomMessage` carries neither). */
  private applyAnnotations(messages: FeedData["messages"]): void {
    this.store.update((s) => {
      const next = mergeAnnotations({ reactions: s.reactions, questions: s.questions }, messages);
      // The owner's asides and the answers still sealed in a blind ask. A message that is neither has no entry, so a reveal (sealed -> open) removes it.
      let marks = s.messageMarks;
      for (const m of messages) {
        const aside = m.aside === true;
        const sealed = m.sealed === true;
        const had = marks[m.id];
        if (!aside && !sealed) {
          if (had) {
            marks = { ...marks };
            delete marks[m.id];
          }
        } else if (!had || had.aside !== aside || had.sealed !== sealed) {
          marks = { ...marks, [m.id]: { aside, sealed } satisfies MessageMark };
        }
      }
      return next.reactions === s.reactions && next.questions === s.questions && marks === s.messageMarks ? s : { ...s, ...next, messageMarks: marks };
    });
  }

  private onFeed(roomKey: string, data: FeedData): void {
    if (this.activeRoomKey() !== roomKey) return;
    this.applyAnnotations(data.messages);
    const incoming = data.messages.map(toRoomMessage);
    if (!findGap(this.store.get().messages, incoming)) {
      this.latestWindow = null;
      this.commitFeed(roomKey, data, incoming, []);
      return;
    }
    // The newest-N window starts past what we hold (sleep / long offline): fetch what's missing before showing it.
    this.latestWindow = { roomKey, data, incoming };
    if (!this.gapRun) {
      this.gapRun = this.fillGap().finally(() => {
        this.gapRun = null;
      });
    }
  }

  private async fillGap(): Promise<void> {
    for (let attempt = 0; attempt < BACKFILL_ATTEMPTS; attempt += 1) {
      const w = this.latestWindow;
      if (!w || this.activeRoomKey() !== w.roomKey) return;
      const gap = findGap(this.store.get().messages, w.incoming);
      if (!gap) {
        this.latestWindow = null;
        this.commitFeed(w.roomKey, w.data, w.incoming, []);
        return;
      }
      try {
        const pages: FeedData["messages"] = [];
        const history = await backfillGap(gap, async (beforeSeq) => {
          const parsed = feedSchema.parse(await this.c.query(fn.feed, this.roomArgs(w.roomKey, { beforeSeq, limit: BACKFILL_PAGE })));
          pages.push(...parsed.messages);
          return { messages: parsed.messages.map(toRoomMessage), hasMore: parsed.hasMore };
        });
        if (this.activeRoomKey() !== w.roomKey) return;
        this.applyAnnotations(pages);
        // A newer window may have arrived meanwhile; the window we filled for is merged too so nothing falls between.
        const newest = this.latestWindow?.roomKey === w.roomKey ? this.latestWindow : w;
        this.latestWindow = null;
        this.commitFeed(newest.roomKey, newest.data, newest.incoming, [...history, ...w.incoming]);
        return;
      } catch (err) {
        if (isSessionError(err)) return this.onSessionInvalid();
        if (attempt < BACKFILL_ATTEMPTS - 1) await new Promise((r) => setTimeout(r, BACKFILL_RETRY_MS));
      }
    }
    // Couldn't close the gap: show the newest window rather than a stuck spinner.
    const w = this.latestWindow;
    this.latestWindow = null;
    if (w && this.activeRoomKey() === w.roomKey) this.commitFeed(w.roomKey, w.data, w.incoming, []);
  }

  private clearRoomSubs(): void {
    for (const u of this.roomUnsubs) u();
    this.roomUnsubs = [];
  }

  private subscribeToRoom(roomKey: string): void {
    this.clearRoomSubs();
    const client = this.client;
    if (!client) return;

    this.roomUnsubs.push(
      client.onUpdate(
        fn.feed,
        this.roomArgs(roomKey, { limit: PAGE }),
        (raw) => {
          if (this.activeRoomKey() !== roomKey) return;
          const parsed = feedSchema.safeParse(raw);
          if (!parsed.success) return this.fail(new Error("Unexpected feed shape"));
          this.onFeed(roomKey, parsed.data);
        },
        this.fail,
      ),
    );

    this.roomUnsubs.push(
      client.onUpdate(
        fn.getCursors,
        this.roomArgs(roomKey),
        (raw) => {
          if (this.activeRoomKey() !== roomKey) return;
          const parsed = cursorsSchema.safeParse(raw);
          if (!parsed.success) return;
          const owner = parsed.data.find((c) => c.participant === "owner");
          this.store.update((s) => {
            const ownerSeq = owner?.lastSeq ?? 0;
            const anchor = this.anchored ? s.unreadAnchorSeq : ownerSeq;
            this.anchored = true;
            return { ...s, cursors: parsed.data, unreadAnchorSeq: anchor, lastReadSeq: Math.max(s.lastReadSeq, ownerSeq) };
          });
        },
        this.fail,
      ),
    );

    this.roomUnsubs.push(
      client.onUpdate(
        fn.listArtifacts,
        this.roomArgs(roomKey, { limit: 100 }),
        (raw) => {
          if (this.activeRoomKey() !== roomKey) return;
          const parsed = artifactSummarySchema.array().safeParse(raw);
          if (!parsed.success) return;
          for (const a of parsed.data) this.artifactRoomById.set(a.id, roomKey);
          this.store.update((s) => ({ ...s, artifacts: Object.fromEntries(parsed.data.map((a) => [a.id, toSummary(a)])) }));
        },
        this.fail,
      ),
    );

    this.roomUnsubs.push(
      client.onUpdate(
        fn.listPins,
        this.roomArgs(roomKey),
        (raw) => {
          if (this.activeRoomKey() !== roomKey) return;
          const parsed = artifactSummarySchema.array().safeParse(raw);
          if (!parsed.success) return;
          this.store.update((s) => ({
            ...s,
            pins: parsed.data.map((a) => a.id),
            artifacts: { ...s.artifacts, ...Object.fromEntries(parsed.data.map((a) => [a.id, toSummary(a)])) },
          }));
        },
        this.fail,
      ),
    );

    this.roomUnsubs.push(
      client.onUpdate(
        fn.getSettings,
        this.roomArgs(roomKey),
        (raw) => {
          if (this.activeRoomKey() !== roomKey) return;
          const parsed = settingsSchema.safeParse(raw);
          if (!parsed.success) return;
          this.store.update((s) => ({
            ...s,
            roomPaused: parsed.data.roomPaused,
            settings: {
              maker: parsed.data.maker,
              hostEnabled: parsed.data.hostEnabled,
              hostEndsAt: parsed.data.hostEndsAt,
              hostDailyCapCents: parsed.data.hostDailyCapCents,
            },
          }));
        },
        this.fail,
      ),
    );

    this.roomUnsubs.push(
      client.onUpdate(
        fn.asksList,
        this.roomArgs(roomKey, { limit: 20 }),
        (raw) => {
          if (this.activeRoomKey() !== roomKey) return;
          const parsed = askSummariesSchema.safeParse(raw);
          if (!parsed.success) return;
          const asks: Record<string, AskView> = {};
          const askThinking: Record<string, AgentHandle[]> = {};
          for (const ask of parsed.data) {
            asks[ask.id] = toAskView(ask);
            askThinking[ask.id] = ask.rollCall.filter((c) => c.status === "thinking").map((c) => c.handle);
          }
          this.store.update((s) => ({ ...s, asks, askThinking }));
        },
        this.fail,
      ),
    );

    this.roomUnsubs.push(
      client.onUpdate(
        fn.listPendingActions,
        this.roomArgs(roomKey, { status: "pending" }),
        (raw) => {
          if (this.activeRoomKey() !== roomKey) return;
          const parsed = pendingActionsSchema.safeParse(raw);
          if (!parsed.success) return;
          const pendingActions: PendingActionView[] = parsed.data
            .filter((p) => p.status === "pending")
            .map((p) => ({
              id: p.id,
              type: p.type,
              payload: p.payload,
              payloadHash: p.payloadHash,
              expiresAt: p.expiresAt,
              proposedBy: p.proposedBy,
              messageId: p.messageId,
              createdAt: p.createdAt,
              ...(p.argsDisplay !== undefined ? { argsDisplay: p.argsDisplay } : {}),
            }));
          this.store.update((s) => ({ ...s, pendingActions }));
        },
        this.fail,
      ),
    );

    // The room's one presence subscription: facts only. The client's clock does the rest, so a light changes with no query.
    this.roomUnsubs.push(
      client.onUpdate(
        fn.presenceForRoom,
        this.roomArgs(roomKey),
        (raw) => {
          if (this.activeRoomKey() !== roomKey) return;
          if (!Array.isArray(raw)) return;
          const facts: PresenceFactsView[] = [];
          for (const row of raw) {
            const parsed = presenceFactsSchema.safeParse(row);
            if (parsed.success) facts.push(parsed.data as PresenceFactsView);
          }
          this.store.update((s) => ({ ...s, presence: { roomId: roomKey, facts } }));
        },
        (err) => {
          if (isSessionError(err)) {
            this.onSessionInvalid();
            return;
          }
          console.warn("presence:forRoom failed", err instanceof Error ? err.message : err);
          if (this.activeRoomKey() === roomKey) {
            this.store.update((s) => (s.presence === null ? s : { ...s, presence: null }));
          }
        },
      ),
    );

    this.roomUnsubs.push(
      client.onUpdate(
        fn.hostStatus,
        this.roomArgs(roomKey),
        (raw) => {
          if (this.activeRoomKey() !== roomKey) return;
          const parsed = hostStatusSchema.safeParse(raw);
          if (!parsed.success) return;
          const h = parsed.data;
          this.store.update((s) => ({
            ...s,
            hostStatus: {
              status: h.status,
              reason: h.reason,
              statusMessage: h.statusMessage,
              maker: h.maker,
              spentTodayCents: h.spentTodayCents,
              reservedTodayCents: h.reservedTodayCents,
              dailyCapCents: h.dailyCapCents,
              hostEndsAt: h.hostEndsAt,
              asOf: Date.now(),
            },
          }));
        },
        this.fail,
      ),
    );
  }

  start(): () => void {
    const client = new ConvexClient(this.convexUrl);
    this.client = client;
    const globalUnsubs: Array<() => void> = [];

    globalUnsubs.push(
      client.onUpdate(fn.roomsList, this.args(), (raw) => {
        const parsed = roomSummarySchema.array().safeParse(raw);
        if (!parsed.success) return;
        const rooms = sortRooms(parsed.data);
        const mainRoom = rooms.find((r) => r.slug === "main") ?? rooms[0] ?? null;
        if (mainRoom) {
          this.mainRoomId = mainRoom.id;
          this.mergeMainOutboxKey(mainRoom.id);
        }
        const needResub = this.currentRoomId === null && mainRoom !== null;
        if (needResub && mainRoom) {
          this.currentRoomId = mainRoom.id;
        }
        const active = rooms.find((r) => r.id === this.currentRoomId) ?? null;
        this.store.update((s) => ({
          ...s,
          rooms,
          ...(active
            ? {
                currentRoomId: active.id,
                currentRoomSlug: active.slug,
                currentRoomPurpose: active.purpose,
                currentRoomMembers: active.members,
                currentRoomArchived: false,
                roomName: active.name,
                roomPaused: active.paused,
                outbox: this.outboxByRoom.get(active.id) ?? s.outbox,
                pendingSendTotal: countPendingOutboxByRoom(this.outboxByRoom),
              }
            : {}),
        }));
        if (needResub && mainRoom) {
          this.subscribeToRoom(mainRoom.id);
        }
      }, this.fail),
    );

    globalUnsubs.push(
      client.onUpdate(fn.roomsListArchived, this.args(), (raw) => {
        const parsed = archivedRoomSummarySchema.array().safeParse(raw);
        if (!parsed.success) return;
        const archivedRooms: ArchivedRoomSummary[] = parsed.data;
        const activeArchived = archivedRooms.find((r) => r.id === this.currentRoomId) ?? null;
        this.store.update((s) => ({
          ...s,
          archivedRooms,
          ...(activeArchived
            ? {
                currentRoomSlug: activeArchived.slug,
                currentRoomPurpose: activeArchived.purpose,
                currentRoomMembers: activeArchived.members,
                currentRoomArchived: true,
                roomName: activeArchived.name,
                roomPaused: activeArchived.paused,
              }
            : {}),
        }));
      }, this.fail),
    );

    globalUnsubs.push(
      client.onUpdate(fn.listAgents, this.args(), (raw) => {
        const parsed = agentsSchema.safeParse(raw);
        if (!parsed.success) return;
        this.store.update((s) => ({
          ...s,
          participants: parsed.data
            .filter((p) => p.kind !== "owner")
            .map((p) => ({
              handle: p.handle,
              kind: p.kind,
              displayName: p.displayName,
              mode: p.mode,
              paused: p.paused,
              activeTokens: p.activeTokens,
              lastUsedAt: p.lastUsedAt,
            })),
        }));
      }, this.fail),
    );

    this.subscribeToRoom(this.activeRoomKey());

    for (const [roomKey, outbox] of this.outboxByRoom.entries()) {
      for (const item of outbox.items) {
        if (item.status === "pending") this.deliver(roomKey, item.clientId);
      }
    }

    const connUnsub = client.subscribeToConnectionState((cs) => {
      const offline = typeof navigator !== "undefined" && navigator.onLine === false;
      const conn: RoomState["conn"] = offline ? "offline" : cs.isWebSocketConnected || !cs.hasEverConnected ? "online" : "reconnecting";
      this.store.update((s) => (s.conn === conn ? s : { ...s, conn }));
    });
    const onNet = () => {
      const offline = navigator.onLine === false;
      this.store.update((s) => ({ ...s, conn: offline ? "offline" : client.connectionState().isWebSocketConnected ? "online" : "reconnecting" }));
    };
    window.addEventListener("online", onNet);
    window.addEventListener("offline", onNet);

    return () => {
      this.clearRoomSubs();
      for (const u of globalUnsubs) u();
      connUnsub();
      window.removeEventListener("online", onNet);
      window.removeEventListener("offline", onNet);
      void client.close();
      this.client = null;
    };
  }

  watchMemberSettings(roomId: string, cb: (settings: MemberSettingView[]) => void): () => void {
    const client = this.client;
    if (!client) return () => undefined;
    return client.onUpdate(
      fn.roomMembersList,
      this.roomArgs(roomId),
      (raw) => {
        if (!Array.isArray(raw)) return;
        const out: MemberSettingView[] = [];
        for (const row of raw) {
          const parsed = roomMemberSettingsSchema.safeParse(row);
          if (parsed.success) out.push(parsed.data as MemberSettingView);
        }
        cb(out);
      },
      this.fail,
    );
  }

  async setMemberSettings(roomId: string, handle: AgentHandle, patch: { role?: string | null; replyMode?: ReplyMode }): Promise<void> {
    await this.runInRoom(fn.roomMembersSet, {
      participant: handle,
      ...(patch.role !== undefined ? { role: patch.role } : {}),
      ...(patch.replyMode !== undefined ? { replyMode: patch.replyMode } : {}),
    }, roomId);
  }

  switchRoom(roomId: string): void {
    if (this.currentRoomId === roomId) return;
    this.currentRoomId = roomId;
    this.anchored = false;
    this.olderLoaded = false;
    this.gapRun = null;
    this.latestWindow = null;

    const s = this.store.get();
    const active = s.rooms.find((r) => r.id === roomId);
    const archived = active ? undefined : s.archivedRooms.find((r) => r.id === roomId);
    const meta = active ?? archived;

    this.store.update((prev) => ({
      ...prev,
      phase: "loading",
      error: null,
      currentRoomId: roomId,
      currentRoomSlug: meta?.slug ?? null,
      currentRoomPurpose: meta?.purpose ?? null,
      currentRoomMembers: meta?.members ?? prev.currentRoomMembers,
      currentRoomArchived: Boolean(archived),
      roomName: meta?.name ?? prev.roomName,
      roomPaused: meta?.paused ?? false,
      messages: [],
      reactions: {},
      questions: {},
      messageMarks: {},
      hasOlder: false,
      loadingOlder: false,
      outbox: this.outboxByRoom.get(roomId) ?? { items: [] },
      artifacts: {},
      pins: [],
      asks: {},
      thinking: [],
      streaming: {},
      unreadAnchorSeq: 0,
      lastReadSeq: 0,
      cursors: [],
      notices: [],
      askThinking: {},
      pendingActions: [],
      hostStatus: null,
      uploads: this.uploadsByRoom.get(roomId) ?? [],
      presence: null,
    }));

    if (this.client) this.subscribeToRoom(roomId);
  }

  async createRoom(input: CreateRoomInput): Promise<RoomSummary> {
    const raw = await this.run(fn.roomsCreate, {
      name: input.name,
      ...(input.purpose !== undefined && input.purpose.trim().length > 0 ? { purpose: input.purpose.trim() } : {}),
      members: input.members,
    });
    const parsed = roomMutationReturnSchema.parse(raw);
    const summary: RoomSummary = {
      id: parsed.id,
      slug: parsed.slug,
      name: parsed.name,
      purpose: parsed.purpose,
      members: parsed.members,
      paused: parsed.paused,
      order: parsed.order,
      unreadCount: 0,
      unreadCapped: false,
      lastMessage: null,
    };
    this.store.update((s) => ({
      ...s,
      rooms: sortRooms([...s.rooms.filter((r) => r.id !== summary.id), summary]),
    }));
    this.switchRoom(summary.id);
    return summary;
  }

  async updateRoom(roomId: string, patch: UpdateRoomInput): Promise<void> {
    const raw = await this.run(fn.roomsUpdate, { roomId, ...patch });
    const parsed = roomMutationReturnSchema.parse(raw);
    this.store.update((s) => {
      const rooms = sortRooms(
        s.rooms.map((r) =>
          r.id === roomId
            ? {
                ...r,
                name: parsed.name,
                purpose: parsed.purpose,
                members: parsed.members,
                paused: parsed.paused,
                order: parsed.order,
                guidance: parsed.guidance,
                guidanceUpdatedAt: parsed.guidanceUpdatedAt,
              }
            : r,
        ),
      );
      const isCurrent = s.currentRoomId === roomId;
      return {
        ...s,
        rooms,
        ...(isCurrent
          ? {
              roomName: parsed.name,
              currentRoomPurpose: parsed.purpose,
              currentRoomMembers: parsed.members,
              roomPaused: parsed.paused,
            }
          : {}),
      };
    });
  }

  async reorderRooms(orderedRoomIds: string[]): Promise<void> {
    const currentRooms = this.store.get().rooms;
    const byId = new Map(currentRooms.map((r) => [r.id, r]));
    const main = currentRooms.find((r) => r.slug === "main");
    const nonMainOrder = orderedRoomIds.filter((id) => id !== main?.id && byId.has(id));
    for (const r of currentRooms) {
      if (r.id !== main?.id && !nonMainOrder.includes(r.id)) nonMainOrder.push(r.id);
    }

    const updates: Array<{ id: string; order: number }> = [];
    const nextRooms: RoomSummary[] = [];
    if (main) {
      if (main.order !== 0) updates.push({ id: main.id, order: 0 });
      nextRooms.push({ ...main, order: 0 });
    }
    nonMainOrder.forEach((id, idx) => {
      const r = byId.get(id)!;
      const nextOrder = idx + 1;
      if (r.order !== nextOrder) updates.push({ id: r.id, order: nextOrder });
      nextRooms.push({ ...r, order: nextOrder });
    });

    this.store.update((s) => ({ ...s, rooms: nextRooms }));
    try {
      await Promise.all(updates.map((u) => this.run(fn.roomsUpdate, { roomId: u.id, order: u.order })));
    } catch (err) {
      // Put the previous order back; the next rooms:list push would otherwise decide.
      this.store.update((s) => ({ ...s, rooms: currentRooms }));
      throw err;
    }
  }

  async archiveRoom(roomId: string): Promise<void> {
    await this.run(fn.roomsArchive, { roomId });
    const s = this.store.get();
    const target = s.rooms.find((r) => r.id === roomId);
    this.store.update((prev) => ({
      ...prev,
      rooms: prev.rooms.filter((r) => r.id !== roomId),
      ...(target
        ? {
            archivedRooms: [
              {
                id: target.id,
                slug: target.slug,
                name: target.name,
                purpose: target.purpose,
                members: target.members,
                paused: target.paused,
                order: target.order,
                archivedAt: Date.now(),
                lastMessage: target.lastMessage,
              },
              ...prev.archivedRooms.filter((a) => a.id !== roomId),
            ],
          }
        : {}),
    }));
    if (this.currentRoomId === roomId) {
      const nextMain = this.store.get().rooms.find((r) => r.slug === "main") ?? this.store.get().rooms[0];
      if (nextMain) this.switchRoom(nextMain.id);
    }
  }

  async unarchiveRoom(roomId: string): Promise<void> {
    await this.run(fn.roomsUnarchive, { roomId });
    const s = this.store.get();
    const target = s.archivedRooms.find((r) => r.id === roomId);
    this.store.update((prev) => ({
      ...prev,
      archivedRooms: prev.archivedRooms.filter((r) => r.id !== roomId),
      ...(target
        ? {
            rooms: sortRooms([
              ...prev.rooms,
              {
                id: target.id,
                slug: target.slug,
                name: target.name,
                purpose: target.purpose,
                members: target.members,
                paused: target.paused,
                order: target.order,
                unreadCount: 0,
                unreadCapped: false,
                lastMessage: target.lastMessage,
              },
            ]),
          }
        : {}),
      ...(prev.currentRoomId === roomId ? { currentRoomArchived: false } : {}),
    }));
  }

  /** Which live object a message is about, by clientId, until it is acknowledged; the outbox item itself is core's and has no such field. */
  private readonly aboutByClient = new Map<string, string>();

  send(text: string, clientId?: string, opts?: { topic?: string; aboutArtifactId?: string; aside?: boolean; blind?: boolean }): void {
    const roomKey = this.activeRoomKey();
    let createdClientId = clientId ?? "";
    // An aside carries nothing that could reach an agent: no topic, no object it is about (the server refuses both).
    const aside = opts?.aside === true;
    this.updateOutboxForRoom(roomKey, (prev) => {
      const { state, item } = enqueueOutboxMessage(prev, {
        text,
        ...(clientId ? { clientId } : {}),
        ...(opts?.topic && !aside ? { topic: opts.topic } : {}),
      });
      createdClientId = item.clientId;
      // The flags ride on the queued item itself, so a retry (or a restart) sends the same kind of message.
      const flagged = { ...(aside ? { aside: true } : {}), ...(!aside && opts?.blind ? { blind: true } : {}) };
      if (!flagged.aside && !flagged.blind) return state;
      return { items: state.items.map((i) => (i.clientId === item.clientId ? withOutboxFlags(i, flagged) : i)) };
    });
    if (opts?.aboutArtifactId && !aside) this.aboutByClient.set(createdClientId, opts.aboutArtifactId);
    this.deliver(roomKey, createdClientId);
  }

  private deliver(roomKey: string, clientId: string): void {
    const initialKey = this.resolveOutboxKey(roomKey);
    const item = this.outboxByRoom.get(initialKey)?.items.find((i) => i.clientId === clientId);
    if (!item) return;
    // "@everyone …" is an Ask: one owner message plus a roll-call (asks:create), deduped by the same clientId.
    const flags = outboxFlagsOf(item);
    // An aside is never an ask: "@everyone" inside one is plain text, so the aside check comes first.
    const everyone = !flags.aside && hasEveryoneMention(item.text);
    const question = everyone ? askQuestionFrom(item.text) : "";
    if (everyone && question.length === 0) {
      this.updateOutboxForRoom(roomKey, (prev) => markOutboxFailed(prev, clientId, "Add a question after @everyone."));
      return;
    }
    const request = everyone
      ? this.c
          .mutation(fn.asksCreate, this.roomArgs(initialKey, { question, clientId, ...(flags.blind ? { blind: true } : {}) }))
          .then((raw) => askCreateSchema.parse(raw))
      : this.c
          .mutation(
            fn.send,
            this.roomArgs(initialKey, {
              text: item.text,
              clientId,
              via: "app",
              ...(flags.aside ? { aside: true } : {}),
              ...(item.topic && !flags.aside ? { topic: item.topic } : {}),
              ...(this.aboutByClient.get(clientId) && !flags.aside ? { aboutArtifactId: this.aboutByClient.get(clientId) } : {}),
            }),
          )
          .then((raw) => sendResultSchema.parse(raw));
    request
      .then((ack) => {
        const settledKey = this.resolveOutboxKey(roomKey);
        this.updateOutboxForRoom(settledKey, (prev) => {
          this.aboutByClient.delete(clientId);
          const sent = markOutboxSent(prev, clientId, { messageId: ack.messageId, seq: ack.seq });
          return this.activeRoomKey() === settledKey ? reconcileOutboxWithFeed(sent, this.store.get().messages) : sent;
        });
        if (this.activeRoomKey() === settledKey) {
          this.store.update((s) => ({ ...s, lastReadSeq: Math.max(s.lastReadSeq, ack.seq) }));
        }
        this.markReadForRoom(ack.seq, settledKey);
      })
      .catch((err: unknown) => {
        if (isSessionError(err)) return this.onSessionInvalid();
        // ASIDE_REFUSED in Parley's words; the composer disables what causes it, so this is the backstop.
        this.updateOutboxForRoom(roomKey, (prev) => markOutboxFailed(prev, clientId, sendRefusal(errorCodeOf(err)) ?? readableError(err)));
      });
  }

  retry(clientId: string): void {
    const roomKey = this.activeRoomKey();
    this.updateOutboxForRoom(roomKey, (prev) => retryOutboxMessage(prev, clientId));
    this.deliver(roomKey, clientId);
  }

  dismissOutbox(clientId: string): void {
    const roomKey = this.activeRoomKey();
    this.updateOutboxForRoom(roomKey, (prev) => dismissOutboxMessage(prev, clientId));
  }

  async loadOlder(): Promise<void> {
    const s = this.store.get();
    const roomKey = this.activeRoomKey();
    const first = s.messages[0];
    if (!first || !s.hasOlder || s.loadingOlder) return;
    this.store.update((st) => ({ ...st, loadingOlder: true }));
    try {
      const raw = await this.c.query(fn.feed, this.roomArgs(roomKey, { beforeSeq: first.seq, limit: PAGE }));
      const parsed = feedSchema.parse(raw);
      if (this.activeRoomKey() !== roomKey) return;
      this.applyAnnotations(parsed.messages);
      this.olderLoaded = true;
      this.store.update((st) => ({
        ...st,
        loadingOlder: false,
        hasOlder: parsed.hasMore,
        messages: reconcileFeedWindow(st.messages, parsed.messages.map(toRoomMessage), {
          hasMore: parsed.hasMore,
          beforeSeq: first.seq,
        }),
      }));
    } catch (err) {
      if (this.activeRoomKey() === roomKey) this.store.update((st) => ({ ...st, loadingOlder: false }));
      throw new Error(readableError(err), { cause: err });
    }
  }

  markRead(seq: number, roomId?: string | null): void {
    const roomKey = this.activeRoomKey();
    if (roomId !== undefined) {
      if (roomId === null) {
        if (this.currentRoomId !== null && this.currentRoomId !== this.mainRoomId) return;
      } else if (roomId !== roomKey) {
        return;
      }
    }
    const s = this.store.get();
    if (seq <= s.lastReadSeq && s.cursors.some((c) => c.participant === "owner" && c.lastSeq >= seq)) return;
    this.store.update((st) => ({ ...st, lastReadSeq: Math.max(st.lastReadSeq, seq) }));
    this.markReadForRoom(seq, roomKey);
  }

  private markReadForRoom(seq: number, roomKey: string): void {
    this.c.mutation(fn.markRead, this.roomArgs(roomKey, { seq })).catch(() => undefined);
  }

  private async run(ref: (typeof fn)[keyof typeof fn], extra: Record<string, unknown>): Promise<unknown> {
    try {
      return await this.c.mutation(ref as typeof fn.pin, this.args(extra));
    } catch (err) {
      if (isSessionError(err)) this.onSessionInvalid();
      throw new Error(readableError(err), { cause: err });
    }
  }

  private async runInRoom(ref: (typeof fn)[keyof typeof fn], extra: Record<string, unknown>, roomKey = this.activeRoomKey()): Promise<unknown> {
    try {
      return await this.c.mutation(ref as typeof fn.pin, this.roomArgs(roomKey, extra));
    } catch (err) {
      if (isSessionError(err)) this.onSessionInvalid();
      throw new Error(readableError(err), { cause: err });
    }
  }

  async pin(artifactId: string): Promise<void> {
    const roomKey = this.artifactRoomById.get(artifactId) ?? this.activeRoomKey();
    await this.runInRoom(fn.pin, { artifactId }, roomKey);
  }

  async unpin(artifactId: string): Promise<void> {
    const roomKey = this.artifactRoomById.get(artifactId) ?? this.activeRoomKey();
    await this.runInRoom(fn.unpin, { artifactId }, roomKey);
  }

  async tick(artifactId: string, itemId: string, done: boolean): Promise<void> {
    // Optimistic: flip locally, the artifacts subscription confirms.
    this.store.update((s) => {
      const a = s.artifacts[artifactId];
      return a ? { ...s, artifacts: { ...s.artifacts, [artifactId]: { ...a, ticks: { ...a.ticks, [itemId]: done } } } } : s;
    });
    const roomKey = this.artifactRoomById.get(artifactId) ?? this.activeRoomKey();
    await this.runInRoom(fn.tick, { artifactId, itemId, done }, roomKey);
  }

  async getArtifact(artifactId: string): Promise<ArtifactDetail | null> {
    const roomKey = this.artifactRoomById.get(artifactId) ?? this.activeRoomKey();
    const raw = await this.c.query(fn.getArtifact, this.roomArgs(roomKey, { artifactId }));
    const parsed = artifactDetailSchema.parse(raw);
    if (!parsed) return null;
    for (const v of parsed.versions) this.versionRoomById.set(v.id, roomKey);
    return {
      artifact: toSummary(parsed.artifact),
      versions: parsed.versions.map((v) => ({
        id: v.id,
        n: v.n,
        kind: v.kind,
        title: v.title,
        size: v.size,
        madeBy: v.madeBy,
        url: v.url,
        createdAt: v.createdAt,
        ...(v.preview !== undefined ? { preview: toVersionPreview(v.preview) } : {}),
      })),
    };
  }

  // ------------------------------------------------------------------ Playground shelf (interim, see RoomBackend.watchShelf)

  /** Other rooms' lists, each kept until that room's last message changes. */
  private readonly shelfRooms = new Map<string, { at: number; items: PlaygroundArtifactItem[] }>();

  private shelfItemsFor(roomId: string, roomName: string, rows: z.infer<typeof artifactSummarySchema>[]): PlaygroundArtifactItem[] {
    return rows.map((a) => {
      this.artifactRoomById.set(a.id, roomId);
      // Pins fold into the summary (`pinOrder`), so `listPins` is not read.
      return { artifact: toSummary(a), roomId, roomName, pinned: a.pinOrder !== null };
    });
  }

  /** The shelf now, or null while nothing is known yet (so the place shows "Opening…", not "nothing made"). */
  private composeShelf(): PlaygroundArtifactItem[] | null {
    const s = this.store.get();
    const active = this.activeRoomKey();
    const out: PlaygroundArtifactItem[] = [];
    // Before the rooms list arrives, the open room is all there is (as before this change).
    const rooms = s.rooms.length > 0 ? s.rooms : s.phase === "ready" ? [{ id: active, name: "Main", lastMessage: null }] : [];
    if (rooms.length === 0) return null;
    for (const r of rooms) {
      if (r.id === active && s.phase === "ready") {
        const items = Object.values(s.artifacts).map((a) => ({ artifact: a, roomId: r.id, roomName: r.name, pinned: s.pins.includes(a.id) }));
        // The open room's objects come from its live subscription; remember them for when it is not open.
        this.shelfRooms.set(r.id, { at: r.lastMessage?.createdAt ?? 0, items });
        out.push(...items);
      } else {
        out.push(...(this.shelfRooms.get(r.id)?.items ?? []));
      }
    }
    return out.sort((x, y) => y.artifact.updatedAt - x.artifact.updatedAt);
  }

  watchShelf(cb: (items: PlaygroundArtifactItem[]) => void): () => void {
    let alive = true;
    let running = false;
    let again = false;
    const run = async () => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        do {
          again = false;
          const s = this.store.get();
          const active = this.activeRoomKey();
          const stale = s.rooms.filter((r) => r.id !== active && this.shelfRooms.get(r.id)?.at !== (r.lastMessage?.createdAt ?? 0));
          // One failing room keeps its previous list (or none); it never empties the shelf.
          const results = await Promise.allSettled(
            stale.map(async (r) => ({ r, raw: await this.c.query(fn.listArtifacts, this.roomArgs(r.id, { limit: 100 })) })),
          );
          for (const res of results) {
            if (res.status !== "fulfilled") continue;
            const parsed = artifactSummarySchema.array().safeParse(res.value.raw);
            if (!parsed.success) continue;
            const r = res.value.r;
            this.shelfRooms.set(r.id, { at: r.lastMessage?.createdAt ?? 0, items: this.shelfItemsFor(r.id, r.name, parsed.data) });
          }
          const shelf = this.composeShelf();
          if (alive && shelf) cb(shelf);
        } while (again && alive);
      } finally {
        running = false;
      }
    };
    const key = () => {
      const s = this.store.get();
      const rooms = s.rooms.map((r) => `${r.id}:${r.lastMessage?.createdAt ?? 0}`).join(",");
      const local = s.phase === "ready" ? Object.values(s.artifacts).map((a) => `${a.id}:${a.currentVersion}:${a.updatedAt}`).join(",") : "…";
      return `${this.activeRoomKey()}|${s.phase === "ready"}|${rooms}|${local}|${s.pins.join(",")}`;
    };
    let last = key();
    const unsub = this.store.subscribe(() => {
      const k = key();
      if (k === last) return;
      last = k;
      void run();
    });
    void run();
    return () => {
      alive = false;
      unsub();
    };
  }

  // ------------------------------------------------------------------ Today (interim, see RoomBackend.watchToday)

  /** Brief text by `briefId:version`: a new version is read once, ticks never re-read it. */
  private readonly briefText = new Map<string, string | null>();

  private async briefTextFor(brief: ArtifactSummary | null): Promise<string | null> {
    if (!brief) return null;
    const key = `${brief.id}:${brief.currentVersion}`;
    if (this.briefText.has(key)) return this.briefText.get(key) ?? null;
    const detail = await this.getArtifact(brief.id).catch(() => null);
    const v = detail?.versions.find((x) => x.n === brief.currentVersion) ?? detail?.versions[0];
    const text = v ? await this.getVersionText(v.id).catch(() => null) : null;
    this.briefText.set(key, text);
    return text;
  }

  watchToday(cb: (data: TodayData) => void): () => void {
    let alive = true;
    let current: TodayData | null = null;
    /** The newest Main message this result already accounts for. */
    let seenAt = 0;
    let running = false;
    let again = false;
    const briefKey = (b: ArtifactSummary | null) => (b ? `${b.id}:${b.currentVersion}` : "");
    const mainRoom = () => this.store.get().rooms.find((r) => r.slug === "main") ?? null;
    const mainOpen = () => {
      const s = this.store.get();
      const main = mainRoom();
      return s.phase === "ready" && (main ? this.activeRoomKey() === main.id : this.activeRoomKey() === (this.mainRoomId ?? MAIN_OUTBOX_KEY));
    };

    const emit = (next: TodayData) => {
      current = next;
      if (alive) cb(next);
    };

    const fromStore = async () => {
      const s = this.store.get();
      const main = mainRoom();
      // The loaded window may not reach back to the rundown: keep the one we have rather than lose it.
      const rundown = findRundown(s.messages) ?? current?.rundown ?? null;
      const brief = Object.values(s.artifacts).find((a) => a.slug === "today") ?? null;
      seenAt = Math.max(seenAt, main?.lastMessage?.createdAt ?? 0, s.messages.at(-1)?.createdAt ?? 0);
      // Same rundown and brief version as the result we have (e.g. back from another room): nothing to do.
      if (current && current.rundown?.id === rundown?.id && briefKey(current.brief) === briefKey(brief)) return;
      emit({ mainRoomId: main?.id ?? this.mainRoomId, rundown, brief, briefText: await this.briefTextFor(brief) });
    };

    const fromServer = async () => {
      const main = mainRoom();
      const mainKey = main?.id ?? this.mainRoomId ?? this.activeRoomKey();
      const [feedRaw, artsRaw] = await Promise.all([
        this.c.query(fn.feed, this.roomArgs(mainKey, { limit: 50 })),
        this.c.query(fn.listArtifacts, this.roomArgs(mainKey, { limit: 100 })),
      ]);
      const feed = feedSchema.safeParse(feedRaw);
      const arts = artifactSummarySchema.array().safeParse(artsRaw);
      const messages = feed.success ? feed.data.messages.map(toRoomMessage) : [];
      const artifacts = arts.success ? arts.data.map(toSummary) : [];
      for (const a of artifacts) this.artifactRoomById.set(a.id, mainKey);
      seenAt = Math.max(seenAt, main?.lastMessage?.createdAt ?? 0);
      const brief = artifacts.find((a) => a.slug === "today") ?? null;
      emit({ mainRoomId: main?.id ?? this.mainRoomId, rundown: findRundown(messages), brief, briefText: await this.briefTextFor(brief) });
    };

    const run = async () => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        do {
          again = false;
          const s = this.store.get();
          if (s.phase === "loading" && !current && s.rooms.length === 0) break;
          if (mainOpen()) {
            await fromStore();
          } else {
            const last = mainRoom()?.lastMessage ?? null;
            // Away from Main: read it once, then only when its keeper (Instinct) has spoken since.
            const keeperSpoke = last !== null && last.author === "instinct" && last.createdAt > seenAt;
            if (!current || keeperSpoke) await fromServer();
          }
        } while (again && alive);
      } catch {
        // Show an empty Today rather than a spinner, but do not keep the failure as the result: the next change
        // (Main opened, the keeper speaks, the rooms list arrives) reads again.
        if (alive && !current) cb({ mainRoomId: this.mainRoomId, rundown: null, brief: null, briefText: null });
      } finally {
        running = false;
      }
    };

    const key = () => {
      const s = this.store.get();
      if (mainOpen()) {
        const brief = Object.values(s.artifacts).find((a) => a.slug === "today") ?? null;
        return `main|${findRundown(s.messages)?.id ?? ""}|${briefKey(brief)}`;
      }
      const last = mainRoom()?.lastMessage;
      return `away|${s.rooms.length}|${last?.author === "instinct" ? last.createdAt : ""}`;
    };
    let lastKey = key();
    const unsub = this.store.subscribe(() => {
      const k = key();
      if (k === lastKey) return;
      lastKey = k;
      void run();
    });
    void run();
    return () => {
      alive = false;
      unsub();
    };
  }

  async getVersionText(versionId: string): Promise<string> {
    const cached = this.textCache.get(versionId);
    if (cached !== undefined) return cached;
    const pending = this.textInFlight.get(versionId);
    if (pending) return pending;
    const load = (async () => {
      const res = await fetchArtifactFile(this.siteUrl, versionId, this.sessionToken);
      if (res.status === 401) {
        this.onSessionInvalid();
        throw new Error("This device's session is no longer valid.");
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new Error(`Couldn't load this version (HTTP ${res.status}).`);
      }
      // The 1 MB cap is enforced while streaming: a bigger body is cancelled, never buffered.
      const text = await readTextCapped(res);
      this.textCache.set(versionId, text);
      return text;
    })().finally(() => this.textInFlight.delete(versionId));
    this.textInFlight.set(versionId, load);
    return load;
  }

  /**
   * The single mint path for file URLs. Cached: the `getSignedUrl` query (cached well inside its expiry). Fresh: the
   * `getContent` action, which signs with the current time on every call; the query cannot, because Convex serves
   * a repeat call with identical arguments from its query cache, and the "forced" retry got the expired URL back.
   * When lane B adds a mutation (or a nonce argument) for minting, only this method changes.
   */
  async mintSignedUrl(versionId: string, opts?: { fresh?: boolean }): Promise<SignedVersionUrl | null> {
    const fresh = Boolean(opts?.fresh);
    if (!fresh) {
      const cached = this.signedUrlCache.get(versionId);
      if (cached && cached.expiresAt > Date.now()) return cached.data;
      const pending = this.signedUrlInFlight.get(versionId);
      if (pending) return pending;
    } else {
      this.signedUrlCache.delete(versionId);
    }
    const roomKey = this.versionRoomById.get(versionId) ?? this.activeRoomKey();
    const load = (async (): Promise<SignedVersionUrl | null> => {
      let result: SignedVersionUrl | null;
      if (fresh) {
        const parsed = contentResultSchema.parse(await this.c.action(act.getContent, this.roomArgs(roomKey, { versionId })));
        result = parsed
          ? {
              versionId: parsed.versionId,
              artifactId: parsed.artifactId,
              kind: parsed.kind,
              title: parsed.title,
              mime: parsed.mime,
              size: parsed.size,
              signedUrl: parsed.signedUrl,
              url: parsed.url,
              inlineContent: parsed.content,
              untrusted: parsed.untrusted,
            }
          : null;
      } else {
        const parsed = signedUrlResultSchema.parse(await this.c.query(fn.getSignedUrl, this.roomArgs(roomKey, { versionId })));
        result = parsed
          ? {
              versionId: parsed.versionId,
              artifactId: parsed.artifactId,
              kind: parsed.kind,
              title: parsed.title,
              mime: parsed.mime,
              size: parsed.size,
              signedUrl: parsed.signedUrl,
              url: parsed.url,
              inlineContent: parsed.inlineContent,
              untrusted: parsed.untrusted,
            }
          : null;
      }
      if (!result) return null;
      // Leave generous margin before server expiry (60m media -> 50m cache, 5m files -> 4m cache).
      const ttlMs = result.kind === "audio" || result.kind === "video" ? 50 * 60_000 : 4 * 60_000;
      this.signedUrlCache.set(versionId, { data: result, expiresAt: Date.now() + ttlMs });
      return result;
    })().finally(() => {
      if (!fresh) this.signedUrlInFlight.delete(versionId);
    });
    if (!fresh) this.signedUrlInFlight.set(versionId, load);
    return load;
  }

  async getVersionBytes(
    versionId: string,
    opts?: { signal?: AbortSignal; maxBytes?: number },
  ): Promise<{ bytes: Uint8Array; mime: string; totalBytes?: number }> {
    const res = await fetchSignedBytes(
      {
        getUrl: async (fresh) => {
          const info = await this.mintSignedUrl(versionId, { fresh });
          return info?.signedUrl ?? null;
        },
        fetchImpl: (url, init) => fetchSignedResource(url, init, this.siteUrl, this.sessionToken),
        ...(opts?.maxBytes !== undefined ? { maxBytes: opts.maxBytes } : {}),
      },
      opts?.signal ? { signal: opts.signal } : undefined,
    );
    return {
      bytes: res.bytes,
      mime: res.mime,
      ...(res.totalBytes !== undefined ? { totalBytes: res.totalBytes } : {}),
    };
  }

  /** Saved in the room the version belongs to (learned when its detail or URL was loaded), not the room on screen. */
  async saveWaveform(versionId: string, peaks: number[]): Promise<{ saved: boolean }> {
    const roomKey = this.versionRoomById.get(versionId) ?? this.activeRoomKey();
    const raw = await this.runRoomCall("mutation", fn.saveWaveform, roomKey, { versionId, peaks });
    return { saved: saveWaveformResultSchema.parse(raw).saved };
  }

  /** Optimistic: the owner's dot appears at once; the feed carries the truth and replaces it. A refusal reverts the owner's toggle on the current state. */
  async toggleReaction(messageId: string, glyph: ReactionGlyph): Promise<void> {
    if (this.store.get().conn !== "online") throw new Error(OFFLINE_SENTENCE);
    const roomKey = this.activeRoomKey();
    const before = this.store.get().reactions[messageId];
    const wasOn = Boolean(before?.some((g) => g.glyph === glyph && g.participants.includes("owner")));
    const apply = (groups: ReactionGroupView[] | undefined) =>
      this.store.update((s) => {
        const reactions = { ...s.reactions };
        if (groups && groups.length > 0) reactions[messageId] = groups;
        else delete reactions[messageId];
        return { ...s, reactions };
      });
    apply(toggleOwnerGlyph(before, glyph));
    try {
      await this.run(fn.toggleReaction, { roomId: roomKey, messageId, glyph });
    } catch (err) {
      if (this.activeRoomKey() === roomKey) {
        const cur = this.store.get().reactions[messageId];
        const isOnNow = Boolean(cur?.some((g) => g.glyph === glyph && g.participants.includes("owner")));
        if (isOnNow !== wasOn) apply(toggleOwnerGlyph(cur, glyph));
      }
      throw err;
    }
  }

  /** The server posts the owner's one slip (a reply to the card) and marks the question answered; nothing goes through the outbox. */
  async answerQuestion(questionId: string, answer: { option?: number; text?: string }): Promise<void> {
    if (this.store.get().conn !== "online") throw new Error(OFFLINE_SENTENCE);
    const roomKey = this.activeRoomKey();
    const found = Object.entries(this.store.get().questions).find(([, q]) => q.id === questionId);
    const raw = await this.runInRoom(fn.answerQuestion, {
      questionId,
      ...(answer.option !== undefined ? { option: answer.option } : {}),
      ...(answer.text !== undefined ? { text: answer.text } : {}),
      clientId: generateClientId(),
    });
    const res = answerQuestionResultSchema.parse(raw);
    const reconciled =
      res.deduped && res.answerIndex !== undefined
        ? res.answerIndex !== null
          ? { option: res.answerIndex }
          : {}
        : answer;
    if (found && this.activeRoomKey() === roomKey) {
      const [messageId] = found;
      this.store.update((s) => {
        const cur = s.questions[messageId];
        return cur && cur.status === "open"
          ? { ...s, questions: { ...s.questions, [messageId]: answeredQuestion(cur, reconciled, Date.now(), res.messageId) } }
          : s;
      });
    }
  }

  async hideMessage(messageId: string, roomId?: string): Promise<void> {
    await this.run(fn.hideMessage, { messageId, ...(roomId ? { roomId } : {}) });
    if (!roomId || roomId === this.activeRoomKey()) {
      this.store.update((s) => ({
        ...s,
        messages: s.messages.filter((m) => m.id !== messageId),
      }));
    }
  }

  async unhideMessage(messageId: string, roomId?: string): Promise<void> {
    await this.run(fn.unhideMessage, { messageId, ...(roomId ? { roomId } : {}) });
  }

  /** Every hidden message, page by page (50 a page, at most 20 pages), not just the first 50. */
  async listHiddenMessages(roomId?: string): Promise<HiddenMessageView[]> {
    try {
      const rows: z.infer<typeof hiddenMessagesPageSchema>["page"] = [];
      let cursor: string | null = null;
      for (let pageNo = 0; pageNo < 20; pageNo += 1) {
        const raw = await this.c.query(
          fn.listHiddenMessages,
          this.args({ ...(roomId ? { roomId } : {}), paginationOpts: { numItems: 50, cursor } }),
        );
        const parsed = hiddenMessagesPageSchema.parse(raw);
        rows.push(...parsed.page);
        if (parsed.isDone) break;
        cursor = parsed.continueCursor;
      }
      return rows.map((m) => ({
        id: m.id,
        roomId: m.roomId,
        seq: m.seq,
        author: m.author,
        text: m.text,
        artifactId: m.artifactId,
        hasControlChars: m.hasControlChars,
        createdAt: m.createdAt,
        hiddenAt: m.hiddenAt,
      }));
    } catch (err) {
      if (isSessionError(err)) this.onSessionInvalid();
      throw new Error(readableError(err), { cause: err });
    }
  }

  /** `artifacts.revert`: writes the previous version again as a new one (history is never rewritten). Maps, boards and lists restore through `live.restore`. */
  async revertArtifact(artifactId: string): Promise<boolean> {
    const roomKey = this.artifactRoomById.get(artifactId) ?? this.activeRoomKey();
    await this.runInRoom(fn.revert, { artifactId }, roomKey);
    return true;
  }

  async setAgentMode(handle: AgentHandle, mode: ParticipantMode): Promise<void> {
    await this.run(fn.setAgentMode, { participant: handle, mode });
  }

  async setAgentPaused(handle: AgentHandle, paused: boolean): Promise<void> {
    await this.run(fn.setAgentPaused, { participant: handle, paused });
  }

  async setRoomPaused(paused: boolean): Promise<void> {
    await this.runInRoom(fn.setRoomPaused, { paused });
  }

  async listTokens(): Promise<AgentToken[]> {
    const raw = await this.c.query(fn.listAgentTokens, this.args());
    return tokensSchema.parse(raw).map((t) => ({
      id: t.id,
      participant: t.participant,
      label: t.label,
      createdAt: t.createdAt,
      revokedAt: t.revokedAt,
      lastUsedAt: t.lastUsedAt,
    }));
  }

  async createToken(handle: AgentHandle): Promise<string> {
    const raw = await this.run(fn.createAgentToken, { participant: handle, revokeExisting: true });
    return createTokenSchema.parse(raw).token;
  }

  async revokeToken(tokenId: string): Promise<void> {
    await this.run(fn.revokeAgentToken, { tokenId });
  }

  async listDevices(): Promise<Device[]> {
    const page = devicesSchema.parse(await this.c.query(fn.listDevices, this.args({ paginationOpts: { numItems: 50, cursor: null } })));
    return page.devices.map((d) => ({ id: d.id, name: d.name, platform: d.platform, createdAt: d.createdAt, lastSeenAt: d.lastSeenAt, revokedAt: d.revokedAt, isCurrent: d.isCurrent }));
  }

  async revokeDevice(deviceId: string): Promise<void> {
    await this.run(fn.revokeDevice, { deviceId });
  }

  async signOut(): Promise<void> {
    const me = (await this.listDevices()).find((d) => d.isCurrent);
    if (!me) throw new Error("Couldn't find this Mac in the device list.");
    this.signingOut = true;
    try {
      await this.run(fn.revokeDevice, { deviceId: me.id });
    } catch (err) {
      this.signingOut = false;
      throw err;
    }
    clearOutbox(this.storage); // explicit sign-out: unsent drafts don't follow the next pairing
    this.end("signed-out");
  }

  dismissNotice(id: string): void {
    this.store.update((s) => ({ ...s, notices: s.notices.filter((n) => n.id !== id) }));
  }

  private async runRoomCall(kind: "mutation" | "query", ref: (typeof fn)[keyof typeof fn], roomKey: string, extra: Record<string, unknown>): Promise<unknown> {
    try {
      return kind === "mutation"
        ? await this.c.mutation(ref as typeof fn.pin, this.roomArgs(roomKey, extra))
        : await this.c.query(ref as typeof fn.feed, this.roomArgs(roomKey, extra));
    } catch (err) {
      if (isSessionError(err)) this.onSessionInvalid();
      throw new Error(readableError(err), { cause: err });
    }
  }

  /** Host makes it while it is the Maker and still on; otherwise the server builds a draft for Duet or Muse. */
  private hostIsMaker(): boolean {
    const s = this.store.get();
    if (s.hostStatus) {
      const h = currentHostStatus(s.hostStatus);
      return h.maker === "host" && h.reason !== "ended" && h.reason !== "disabled";
    }
    return s.settings.maker === "host" && s.settings.hostEnabled && (s.settings.hostEndsAt === null || Date.now() < s.settings.hostEndsAt);
  }

  async make(input: MakeInput): Promise<MakeOutcome> {
    const roomKey = this.activeRoomKey();
    const extra = { kind: input.kind, messageIds: input.messageIds, ...(input.instructions ? { instructions: input.instructions } : {}) };
    if (!this.hostIsMaker()) {
      const d = prepareAgentMakeSchema.parse(await this.runRoomCall("query", fn.prepareAgentMake, roomKey, extra));
      return { mode: "agent_required", target: d.target, displayName: d.displayName, draftText: d.draftText, topic: d.topic };
    }
    return toOutcome(await this.runRoomCall("mutation", fn.make, roomKey, extra));
  }

  async refreshToday(): Promise<MakeOutcome> {
    return toOutcome(await this.runRoomCall("mutation", fn.refreshToday, this.activeRoomKey(), {}));
  }

  async compareAsk(askId: string): Promise<MakeOutcome> {
    return toOutcome(await this.runRoomCall("mutation", fn.asksCompare, this.activeRoomKey(), { askId }));
  }

  /** Runs an ask call and keeps the server's structured code, so the UI says the refusal in its own words. */
  private async askCall(ref: (typeof fn)[keyof typeof fn], extra: Record<string, unknown>): Promise<unknown> {
    try {
      return await this.runRoomCall("mutation", ref, this.activeRoomKey(), extra);
    } catch (err) {
      throw new AskActionError(errorCodeOf(err) ?? "ERROR", err instanceof Error ? err.message : "That didn't go through.");
    }
  }

  async closeAsk(askId: string): Promise<void> {
    askCloseSchema.parse(await this.askCall(fn.asksClose, { askId }));
  }

  async setAskBasis(askId: string, messageId: string | null): Promise<void> {
    await this.askCall(fn.asksSetBasis, { askId, messageId });
  }

  async requestVerdict(askId: string, target: AgentHandle): Promise<{ created: boolean }> {
    const r = askVerdictResultSchema.parse(await this.askCall(fn.asksRequestVerdict, { askId, target }));
    return { created: r.created };
  }

  watchAsk(askId: string, cb: (detail: AskDetail | null) => void): () => void {
    const client = this.client;
    if (!client) return () => undefined;
    const roomKey = this.activeRoomKey();
    return client.onUpdate(
      fn.asksGet,
      this.roomArgs(roomKey, { askId }),
      (raw) => {
        const parsed = askGetSchema.safeParse(raw);
        if (!parsed.success) return;
        const d = parsed.data;
        if (!d) return cb(null);
        cb({
          ask: toAskView(d.ask),
          answers: d.answerPreviews.map((a): AskAnswerView => ({ participant: a.participant, messageId: a.messageId, seq: a.seq, text: a.text, createdAt: a.createdAt, index: a.index, sealed: a.sealed })),
          verdictRequest: d.verdictRequest,
        });
      },
      this.fail,
    );
  }

  async resolvePendingAction(action: PendingActionView, decision: "approve" | "dismiss"): Promise<ActionStatus> {
    const roomKey = this.activeRoomKey();
    let payloadHash: string | undefined;
    if (decision === "approve") {
      // Approval is bound to the exact payload the card showed: hash what we displayed, not what we were told.
      payloadHash = await sha256Hex(action.payload);
      if (payloadHash !== action.payloadHash) throw new Error("This card changed. Look at it again before approving.");
    }
    const raw = await this.runRoomCall("mutation", fn.resolvePendingAction, roomKey, {
      actionId: action.id,
      decision,
      ...(payloadHash ? { payloadHash } : {}),
    });
    const status = resolveActionSchema.parse(raw).status;
    if (this.activeRoomKey() === roomKey) {
      this.store.update((s) => ({ ...s, pendingActions: s.pendingActions.filter((p) => p.id !== action.id) }));
    }
    return status;
  }

  async postAsAgent(handle: AgentHandle, text: string, opts?: { askId?: string; clientId?: string; roomKey?: string }): Promise<void> {
    const clean = text.trim();
    if (!clean) throw new Error("There's nothing to paste.");
    const raw = await this.runRoomCall("mutation", fn.postAsAgent, this.capturedRoomKey(opts?.roomKey), {
      participant: handle,
      text: clean,
      // One id per sheet: a retry after a lost acknowledgement is the same post, not a second one.
      clientId: opts?.clientId ?? generateClientId(),
      ...(opts?.askId ? { askId: opts.askId } : {}),
    });
    postAsAgentSchema.parse(raw);
  }

  // ---------- Connections (global: `args()`, never a roomId; the server's validators refuse extra fields) ----------

  private async callConnections(kind: "query" | "mutation" | "action", ref: unknown, extra: Record<string, unknown>): Promise<unknown> {
    try {
      if (kind === "query") return await this.c.query(ref as typeof fn.connectionsList, this.args(extra));
      if (kind === "mutation") return await this.c.mutation(ref as typeof fn.connectionsSetMode, this.args(extra));
      return await this.c.action(ref as typeof act.connectionsAdd, this.args(extra));
    } catch (err) {
      if (isSessionError(err)) this.onSessionInvalid();
      // No `cause`: a transport error could quote the arguments, and those can hold a key or client secret.
      // The server's structured `code` (a fixed word) is kept so the UI can act on it, e.g. OAUTH_CLIENT_REQUIRED.
      const code = (err as { data?: { code?: unknown } } | null)?.data?.code;
      throw Object.assign(new Error(readableError(err)), typeof code === "string" ? { code } : {});
    }
  }

  async listConnections(): Promise<ConnectionsOverview> {
    const r = connectionsListSchema.parse(await this.callConnections("query", fn.connectionsList, {}));
    return {
      keyConfigured: r.keyConfigured,
      statusNote: r.statusNote,
      agentsCanUseConnections: r.agentsCanUseConnections,
      maxConnectors: r.maxConnectors,
      presets: r.presets.map((p) => ({ id: p.id, name: p.name, url: p.url, authKind: p.authKind, scopes: [...p.scopes], authorizeParams: p.authorizeParams.map((x) => ({ name: x.name, value: x.value })) })),
      connectors: r.connectors.map((c) => ({
        id: c.id,
        name: c.name,
        url: c.url,
        authKind: c.authKind,
        mode: c.mode,
        status: c.status,
        lastError: c.lastError,
        lastUsedAt: c.lastUsedAt,
        createdAt: c.createdAt,
        tools: c.tools.map((t) => ({
          name: t.name,
          description: t.description,
          effectiveKind: t.effectiveKind,
          annotatedKind: t.annotatedKind,
          overridden: t.overridden,
          trusted: t.trusted,
          schemaChanged: t.schemaChanged,
          contentHash: t.contentHash ?? "",
        })),
      })),
    };
  }

  async listToolCalls(limit = 20): Promise<ToolCallView[]> {
    const rows = toolCallsSchema.parse(await this.callConnections("query", fn.connectionsToolCalls, { limit }));
    return rows.map((r) => ({ id: r.id, ts: r.ts, connectorId: r.connectorId, connectorName: r.connectorName, actor: r.actor, tool: r.tool, status: r.status, actionId: r.actionId }));
  }

  async addConnection(input: AddConnectionInput): Promise<AddConnectionResult> {
    const r = addConnectionSchema.parse(
      await this.callConnections("action", act.connectionsAdd, {
        name: input.name,
        url: input.url,
        authKind: input.authKind,
        ...(input.authKind === "bearer" && input.bearerToken !== undefined ? { bearerToken: input.bearerToken } : {}),
      }),
    );
    return { connectorId: r.connectorId, status: r.status, toolCount: r.toolCount, lastError: r.lastError };
  }

  async startConnectionSignIn(connectorId: string, input: StartSignInInput): Promise<StartSignInResult> {
    const r = startOAuthSchema.parse(
      await this.callConnections("action", act.connectionsStartOAuth, {
        connectorId,
        ...(input.clientId ? { clientId: input.clientId } : {}),
        ...(input.clientSecret ? { clientSecret: input.clientSecret } : {}),
        ...(input.scopes ? { scopes: input.scopes } : {}),
        ...(input.authorizeParams ? { authorizeParams: input.authorizeParams } : {}),
        ...(input.confirmCrossOrigin ? { confirmCrossOrigin: true } : {}),
      }),
    );
    return { authorizeUrl: r.authorizeUrl, expiresAt: r.expiresAt, signInHost: r.signInHost, crossOrigin: r.crossOrigin, needsConfirmation: r.needsConfirmation };
  }

  async refreshConnectionTools(connectorId: string): Promise<RefreshToolsResult> {
    const r = refreshToolsSchema.parse(await this.callConnections("action", act.connectionsRefreshTools, { connectorId }));
    return { status: r.status, toolCount: r.toolCount, lastError: r.lastError };
  }

  async setConnectionMode(connectorId: string, mode: ConnectionMode): Promise<void> {
    await this.callConnections("mutation", fn.connectionsSetMode, { connectorId, mode });
  }

  async setConnectionToolMode(connectorId: string, tool: string, mode: ToolKindView | "auto", expectedHash?: string): Promise<void> {
    try {
      await this.callConnections("mutation", fn.connectionsSetToolMode, {
        connectorId,
        tool,
        mode,
        ...(mode === "read" && expectedHash ? { expectedHash } : {}),
      });
    } catch (err) {
      // The server's message names the remote tool; show one fixed calm sentence instead.
      if ((err as { code?: unknown } | null)?.code === "TOOL_CHANGED") {
        throw Object.assign(new Error(TOOL_CHANGED_SENTENCE), { code: "TOOL_CHANGED" });
      }
      throw err;
    }
  }

  async trustConnectionTools(connectorId: string, tools: string[]): Promise<void> {
    await this.callConnections("mutation", fn.connectionsTrustReadTools, { connectorId, tools });
  }

  async removeConnection(connectorId: string): Promise<void> {
    await this.callConnections("mutation", fn.connectionsRemove, { connectorId });
  }

  async setAgentConnectionAccess(enabled: boolean): Promise<void> {
    await this.callConnections("mutation", fn.connectionsSetAgentAccess, { enabled });
  }

  private setUploads(roomKey: string, updater: (rows: UploadRow[]) => UploadRow[]): void {
    const key = this.resolveOutboxKey(roomKey);
    const next = updater(this.uploadsByRoom.get(key) ?? []);
    if (next.length === 0) this.uploadsByRoom.delete(key);
    else this.uploadsByRoom.set(key, next);
    if (this.activeRoomKey() === key) this.store.update((s) => ({ ...s, uploads: next }));
  }

  private patchUpload(roomKey: string, id: string, patch: Partial<UploadRow>): void {
    this.setUploads(roomKey, (rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  dismissUpload(id: string): void {
    this.setUploads(this.activeRoomKey(), (rows) => rows.filter((r) => r.id !== id));
  }

  cancelUpload(id: string): void {
    // Aborting stops the bytes; the row goes either way. runUpload sees the abort and posts nothing further.
    this.uploadAborts.get(id)?.abort();
    this.uploadAborts.delete(id);
    this.setUploads(this.activeRoomKey(), (rows) => rows.filter((r) => r.id !== id));
  }

  async fileIn(draft: FileInDraft, from: AgentHandle, note: string, opts?: { roomKey?: string }): Promise<void> {
    // Convex would queue the requests and run them whenever the connection came back.
    if (this.store.get().conn !== "online") throw new UploadRefused(OFFLINE_SENTENCE);
    const roomKey = this.resolveOutboxKey(this.capturedRoomKey(opts?.roomKey));
    if (draft.isLink) {
      const url = draft.name.trim();
      const created = uploadCreateSchema.parse(
        await this.runRoomCall("mutation", fn.uploadsCreate, roomKey, {
          filename: url.slice(0, 255),
          mime: "text/uri-list",
          size: new TextEncoder().encode(url).byteLength,
          sha256: await sha256Hex(url),
          attributedTo: from,
        }),
      );
      // The server would title a link by its last path segment ("edit"); title it by host and path instead.
      await this.finalize(roomKey, { uploadId: created.uploadId, url, title: linkTitle(url) });
      if (note) this.sendInRoom(roomKey, note);
      return;
    }
    if (!draft.file) throw new UploadRefused("Pick the file again.");
    const prepared = await prepareUpload(draft.file); // throws UploadRefused with one sentence
    const id = `up_${generateClientId()}`;
    this.setUploads(roomKey, (rows) => [
      ...rows,
      { id, name: prepared.filename, size: prepared.size, loaded: 0, phase: "uploading", error: null, startedAt: Date.now() },
    ]);
    const abort = new AbortController();
    this.uploadAborts.set(id, abort);
    void this.runUpload(roomKey, id, prepared, from, note, abort.signal).finally(() => this.uploadAborts.delete(id));
  }

  private async finalize(roomKey: string, extra: Record<string, unknown>): Promise<void> {
    try {
      uploadFinalizeSchema.parse(await this.c.action(act.uploadsFinalize, this.roomArgs(roomKey, extra)));
    } catch (err) {
      if (isSessionError(err)) this.onSessionInvalid();
      throw new Error(readableError(err), { cause: err });
    }
  }

  private sendInRoom(roomKey: string, text: string): void {
    let clientId = "";
    this.updateOutboxForRoom(roomKey, (prev) => {
      const { state, item } = enqueueOutboxMessage(prev, { text });
      clientId = item.clientId;
      return state;
    });
    this.deliver(roomKey, clientId);
  }

  private async runUpload(roomKey: string, id: string, prepared: PreparedUpload, from: AgentHandle, note: string, signal: AbortSignal): Promise<void> {
    try {
      const created = uploadCreateSchema.parse(
        await this.runRoomCall("mutation", fn.uploadsCreate, roomKey, {
          filename: prepared.filename,
          mime: prepared.mime,
          size: prepared.size,
          sha256: prepared.sha256,
          attributedTo: from,
        }),
      );
      if (signal.aborted) return; // cancelled while the upload was being created
      if (!isTrustedUploadUrl(created.uploadUrl, this.siteUrl)) throw new Error("Parley returned an upload address it doesn't trust.");
      const posted = await postUploadBytes(
        created.uploadUrl,
        prepared.bytes,
        prepared.mime,
        (loaded) => this.patchUpload(roomKey, id, { loaded: Math.min(loaded, prepared.size) }),
        signal,
      );
      if (!posted.ok && posted.aborted) return;
      if (!posted.ok) throw new Error(uploadFailureCopy(posted));
      this.patchUpload(roomKey, id, { loaded: prepared.size, phase: "finishing" });
      await this.finalize(roomKey, { uploadId: created.uploadId, storageId: posted.storageId });
      this.patchUpload(roomKey, id, { phase: "done" });
      if (note) this.sendInRoom(roomKey, note);
      setTimeout(() => this.setUploads(roomKey, (rows) => rows.filter((r) => r.id !== id)), UPLOAD_DONE_LINGER_MS);
    } catch (err) {
      if (signal.aborted) return;
      const message = err instanceof Error && err.message ? err.message : "The file didn't upload. Try again.";
      this.patchUpload(roomKey, id, { phase: "failed", error: message });
    }
  }
}

/** Closes a short-lived Convex client; a failed close never masks the caller's result. */
async function closeQuietly(client: ConvexClient): Promise<void> {
  try {
    await client.close();
  } catch {
    /* already closed */
  }
}

/** Pairs this device with the setup code. Returns the session token or a readable failure. */
export async function pairDevice(
  convexUrl: string,
  setupCode: string,
  deviceName: string,
  platform: "mac" | "web",
): Promise<{ ok: true; token: string } | { ok: false; code: string; message: string; retryAfterSeconds?: number }> {
  const client = new ConvexClient(convexUrl);
  try {
    const raw = await client.mutation(fn.pairDevice, { setupCode, deviceName, platform });
    const parsed = pairResultSchema.parse(raw);
    if (parsed.ok) return { ok: true, token: parsed.sessionToken };
    return {
      ok: false,
      code: parsed.code,
      message: parsed.error,
      ...(parsed.retryAfterSeconds !== undefined ? { retryAfterSeconds: parsed.retryAfterSeconds } : {}),
    };
  } catch (err) {
    return { ok: false, code: "NETWORK", message: readableError(err) };
  } finally {
    await closeQuietly(client);
  }
}

/** Checks a stored session is still valid before showing the room. The client is closed on every path, including timeout. */
export async function checkSession(convexUrl: string, token: string, timeoutMs = 4000): Promise<"ok" | "invalid" | "unreachable"> {
  const client = new ConvexClient(convexUrl);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<"unreachable">((resolve) => {
      timer = setTimeout(() => resolve("unreachable"), timeoutMs);
    });
    const check = client.query(fn.sessionInfo, { sessionToken: token }).then(
      () => "ok" as const,
      (err: unknown) => (isSessionError(err) ? ("invalid" as const) : ("unreachable" as const)),
    );
    return await Promise.race([check, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
    await closeQuietly(client);
  }
}
