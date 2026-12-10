// Ownership: in-memory multi-room demo backend for `?demo=1` — simulates per-room feeds, acks, thinking → streaming replies, outbox, pins, and room management.
import { findRundown } from "../today";
import {
  MAX_ACTIVE_ROOMS,
  DOCUMENT_PROPOSAL_KINDS,
  UNREAD_CAP,
  enqueueOutboxMessage,
  extractMentions,
  formatQuestionAnswerText,
  hasEveryoneMention,
  markOutboxFailed,
  markOutboxSent,
  reconcileOutboxWithFeed,
  retryOutboxMessage,
  dismissOutboxMessage,
  stripMarkdownForPreview,
  type ActionStatus,
  type AgentHandle,
  type InlineArtifactKind,
  type MakeKind,
  type OutboxState,
  type ParticipantHandle,
  type ParticipantMode,
  type ReactionGlyph,
  type ReadCursorEntry,
  type ReplyMode,
  type RoomMemberHandle,
  type RoomMessage,
} from "@parley/core";
import { Store, mergeMessages } from "../store";
import {
  INITIAL_SETTINGS,
  emptyRoomState,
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
  type HostStatusView,
  type MemberSettingView,
  type MakeInput,
  type MakeOutcome,
  type Participant,
  type PendingActionView,
  type PlaygroundArtifactItem,
  type QuestionView,
  type ReactionGroupView,
  type RoomBackend,
  type RoomNotice,
  type RoomState,
  type RoomSummary,
  type SignedVersionUrl,
  type TodayData,
  type HiddenMessageView,
  type ThinkingRow,
  type UpdateRoomInput,
  type UploadRow,
} from "../types";
import { UploadRefused, prepareUpload, sha256Hex } from "../uploadCheck";
import { buildPresenceFacts, scenarioLastUsed, scenarioPaused, scenarioSettings, type PresenceScenario } from "./presenceFixtures";
import { DemoAlerts } from "./demoAlerts";
import { DemoTasks } from "./demoTasks";
import { DemoObjects } from "./demoObjects";
import { DEMO_TOOL_CARD_ID, DEMO_TOOL_CARD_PAYLOAD, DemoConnections } from "./demoConnections";
import { OFFLINE_SENTENCE } from "../offline";
import { buildCouncilFixture } from "./councilFixtures";
import { AskActionError, outboxFlagsOf, withOutboxFlags, type AskDetail, type AskView, type MessageMark, type VerdictRequestView } from "../asks";
import { DemoRunner, RUNNER_SCENES, type RunnerScene } from "./demoRunner";
import type { RunnerNative } from "../runner/types";
import { answeredQuestion, toggleOwnerGlyph } from "../annotations";
import {
  DEMO_PARTICIPANTS,
  buildDemoRoomsFixture,
  demoRunbook,
  RUNBOOK_SUGGESTED,
  buildLargeFixture,
  buildReactionsFixture,
  type DemoArtifact,
  type DemoRoomFixture,
} from "./fixtures";

/** `nodue`: the full demo with the rundown but no Today brief, so Today shows "Nothing is due today." */
export type DemoVariant = "full" | "empty" | "loading" | "offline" | "error" | "paused" | "nodue" | "reactions" | "aside" | "blind" | "closed" | "verdict" | "quiet" | "quietplain";

const REPLIES: Record<string, string> = {
  duet: "Done — I added `StartCalendarInterval` so a sleeping Mac still runs the job on wake, and kept the script at **38 lines**.",
  muse: "Looks good to me. One nit: log to `~/Library/Logs/parley-backup.log` so Console picks it up.",
  instinct: "Ran it against a scratch repo: 0 errors, 1.9 s per GB. Comfortable margin for the 03:00 window.",
  host: "I turned the last few messages into a to-do list so nothing slips:\n\n- Add `StartCalendarInterval` fallback\n- Log to `~/Library/Logs`\n- Re-run `restic check` after the first week",
};

type DemoRoomData = {
  id: string;
  slug: string;
  name: string;
  purpose: string | null;
  members: RoomMemberHandle[];
  order: number;
  paused: boolean;
  guidance: string | null;
  guidanceUpdatedAt: number | null;
  /** The room's ledger list while it is on (B10). */
  ledgerArtifactId: string | null;
  archivedAt: number | null;
  messages: RoomMessage[];
  reactions: Record<string, ReactionGroupView[]>;
  questions: Record<string, QuestionView>;
  hiddenMessages: HiddenMessageView[];
  artifacts: Record<string, ArtifactSummary>;
  pins: string[];
  asks: Record<string, AskView>;
  /** The owner's asides and sealed answers, by message id. */
  marks: Record<string, MessageMark>;
  thinking: ThinkingRow[];
  streaming: Record<string, string>;
  notices: RoomNotice[];
  pendingActions: PendingActionView[];
  uploads: UploadRow[];
  outbox: OutboxState;
  lastReadSeq: number;
  unreadAnchorSeq: number;
  cursors: ReadCursorEntry[];
  unreadCount: number;
  unreadCapped: boolean;
};

const DEMO_MAIN_GUIDANCE = "Plan the March trip. Keep answers short. Instinct owns the numbers, Muse owns the days. Ask before booking anything.";

const MAKE_LABEL: Record<MakeKind, string> = { todo: "to-do list", compare: "comparison", memo: "memo", plan: "plan", draft: "draft" };
const MAKE_TITLE: Record<MakeKind, string> = { todo: "To-do list", compare: "Compare the answers", memo: "Memo", plan: "Plan", draft: "Draft reply" };

/** Demo Make: one checklist item (or line) per source message, so the card reads like the room it came from. */
function makeBlocks(kind: MakeKind, sources: readonly string[] = []): string {
  const lines = sources.map((t) => stripMarkdownForPreview(t).slice(0, 160)).filter((t) => t.length > 0).slice(-4);
  if (kind === "todo" && lines.length > 0) {
    return JSON.stringify({
      blocks: [{ type: "heading", text: MAKE_TITLE.todo }, { type: "checklist", items: lines.map((text, i) => ({ id: `item-${i + 1}`, text })) }],
    });
  }
  return JSON.stringify({ blocks: [{ type: "heading", text: MAKE_TITLE[kind] }, { type: "text", text: lines.join("\n\n") || "Made from the last few messages in the room." }] });
}

/** Demo Host spend: $1.42 of a $2.00 daily cap, with no end date. */
const DEMO_HOST_STATUS: HostStatusView = {
  status: "active",
  reason: "ok",
  statusMessage: "Host is active",
  maker: "host",
  spentTodayCents: 142,
  reservedTodayCents: 0,
  dailyCapCents: INITIAL_SETTINGS.hostDailyCapCents,
  hostEndsAt: INITIAL_SETTINGS.hostEndsAt,
  asOf: Date.now(),
};

function makeSlug(existing: Iterable<string>, name: string): string {
  const taken = new Set(existing);
  const base =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "room";
  if (!taken.has(base)) return base;
  for (let i = 2; i < 1000; i += 1) {
    const candidate = `${base}-${i}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${base}-${Date.now()}`;
}

function lastMessageSummary(messages: readonly RoomMessage[], marks: Readonly<Record<string, { aside?: boolean }>> = {}) {
  const last = messages[messages.length - 1];
  if (!last) return null;
  return {
    author: last.author,
    preview: stripMarkdownForPreview(last.text).slice(0, 120),
    createdAt: last.createdAt,
    mentionsOwner: last.mentions.includes("owner"),
    isQuestion: typeof last.questionId === "string" && last.questionId.length > 0,
    isRundown: last.topic === "rundown",
    pasted: last.via === "paste",
    ...(marks[last.id]?.aside ? { aside: true } : {}),
  };
}

function toRoomSummary(r: DemoRoomData): RoomSummary {
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    purpose: r.purpose,
    members: [...r.members],
    paused: r.paused,
    order: r.order,
    guidance: r.guidance,
    guidanceUpdatedAt: r.guidanceUpdatedAt,
    ledgerArtifactId: r.ledgerArtifactId,
    unreadCount: r.unreadCount,
    unreadCapped: r.unreadCapped,
    lastMessage: lastMessageSummary(r.messages, r.marks),
  };
}

function toArchivedSummary(r: DemoRoomData): ArchivedRoomSummary {
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    purpose: r.purpose,
    members: [...r.members],
    paused: r.paused,
    order: r.order,
    guidance: r.guidance,
    guidanceUpdatedAt: r.guidanceUpdatedAt,
    archivedAt: r.archivedAt ?? Date.now(),
    lastMessage: lastMessageSummary(r.messages, r.marks),
  };
}

function sortRooms(rooms: RoomSummary[]): RoomSummary[] {
  return [...rooms].sort((a, b) => {
    if (a.slug === "main" && b.slug !== "main") return -1;
    if (b.slug === "main" && a.slug !== "main") return 1;
    return a.order - b.order;
  });
}

export class DemoBackend implements RoomBackend {
  readonly mode = "demo" as const;
  private readonly store = new Store<RoomState>(emptyRoomState());
  private roomsMap = new Map<string, DemoRoomData>();
  private currentRoomId = "room-main";
  private artifacts = new Map<string, DemoArtifact>();
  private demoUrls = new Map<string, string>();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private tokens: AgentToken[] = [];
  private devices: Device[] = [];
  private participants: Participant[] = [];
  private hostStatus: HostStatusView = DEMO_HOST_STATUS;
  /** Demo/QA only: holds uploads at their current progress so a screenshot can catch them mid-way. */
  holdUploads = false;
  readonly connections = new DemoConnections();
  /** The runner (demo: off; `?runner=` picks a This Mac scene for shots). Never claims or runs anything. */
  readonly runner: DemoRunner = new DemoRunner(demoRunnerScene());
  readonly runnerNative: RunnerNative = this.runner.nativeRunner;
  /** Alerts: D3's numbers, quiet hours and previews in memory. */
  readonly alerts: DemoAlerts = new DemoAlerts();
  /** Tasks, the two owner switches and Keep from agents (demo: off until switched on, like live). */
  readonly tasks: DemoTasks = new DemoTasks({
    roomId: () => this.currentRoomId,
    postCard: (roomId, text, at) => {
      const room = this.roomsMap.get(roomId);
      if (!room) return "";
      const id = `task-card-${room.messages.length + 1}-${at}`;
      const seq = this.nextSeq(roomId);
      room.messages = [
        ...room.messages,
        { id, roomId, seq, author: "owner", authorType: "human", text, mentions: [], via: "app", hop: 0, topic: "task", status: "sent", createdAt: at },
      ];
      this.publish();
      return id;
    },
    setCardText: (messageId, text) => {
      for (const room of this.roomsMap.values()) {
        const i = room.messages.findIndex((m) => m.id === messageId);
        if (i < 0) continue;
        room.messages = room.messages.map((m, j) => (j === i ? { ...m, text } : m));
        this.publish();
        return;
      }
    },
    nameOf: (h) => this.participants.find((p) => p.handle === h)?.displayName ?? h.charAt(0).toUpperCase() + h.slice(1),
    modeOf: (h) => this.participants.find((p) => p.handle === h)?.mode ?? "connected",
    membersOf: (roomId) => (this.roomsMap.get(roomId)?.members ?? []).filter((h) => h !== "host"),
    fileResult: (roomId, title, content, at) => {
      const room = this.roomsMap.get(roomId);
      if (!room) return "";
      const seq = this.nextSeq(roomId);
      const id = `a-result-${roomId}-${seq}`;
      const summary: ArtifactSummary = { id, author: "duet", title, kind: "blocks", currentVersion: 1, filedBy: null, ticks: {}, slug: null, hasControlChars: false, createdAt: at, updatedAt: at };
      this.artifacts.set(id, { summary, versions: [{ id: `${id}-v1`, n: 1, kind: "blocks", title, size: content.length, madeBy: "duet", url: null, createdAt: at, content }] });
      room.artifacts = { ...room.artifacts, [id]: summary };
      room.messages = mergeMessages(room.messages, [
        { id: `${roomId}-m${seq}`, seq, author: "duet", authorType: "agent", text: title, mentions: [], via: "mcp", hop: 0, createdAt: at, status: "done", artifactId: id, artifactVersion: 1 },
      ]);
      this.publish();
      return id;
    },
  });

  /** Maps, boards and lists: the real core engine in memory. Off until switched on, like live. */
  readonly objects: DemoObjects = new DemoObjects({
    docText: (artifactId, n) => {
      const a = this.artifacts.get(artifactId);
      const sum = this.findArtifactRoom(artifactId)?.artifacts[artifactId];
      if (!a || !sum) return null;
      if (!(DOCUMENT_PROPOSAL_KINDS as readonly string[]).includes(sum.kind)) return null;
      const kind = sum.kind as InlineArtifactKind;
      const want = n ?? sum.currentVersion;
      const v = a.versions.find((x) => x.n === want);
      return v ? { kind, version: v.n, text: v.content } : null;
    },
    docWrite: (artifactId, text, credit) => {
      const a = this.artifacts.get(artifactId);
      const r = this.findArtifactRoom(artifactId);
      const sum = r?.artifacts[artifactId];
      if (!a || !r || !sum) return 0;
      const n = sum.currentVersion + 1;
      const now = Date.now();
      a.versions = [{ id: `${artifactId}-v${n}`, n, kind: sum.kind, title: sum.title, size: text.length, madeBy: credit, url: null, createdAt: now, content: text }, ...a.versions];
      r.artifacts = { ...r.artifacts, [artifactId]: { ...sum, currentVersion: n, updatedAt: now } };
      this.publish();
      return n;
    },
    ledgerChanged: (roomId, artifactId) => {
      const r = this.roomsMap.get(roomId);
      if (!r) return;
      r.ledgerArtifactId = artifactId;
      this.publish();
    },
    summaryChanged: (roomId, id, patch) => {
      const room = this.roomsMap.get(roomId);
      if (!room) return;
      const cur: ArtifactSummary = room.artifacts[id] ?? { id, author: patch.author, title: patch.title, kind: patch.kind, currentVersion: 0, filedBy: null, ticks: {}, slug: null, hasControlChars: false, createdAt: patch.createdAt, updatedAt: patch.updatedAt };
      room.artifacts = { ...room.artifacts, [id]: { ...cur, currentVersion: patch.currentVersion, updatedAt: patch.updatedAt } };
      this.publish();
    },
  });

  /** Role words and reply modes per room (`roomMembers`), and who is watching them. */
  private memberSettings = new Map<string, Map<AgentHandle, MemberSettingView>>();
  private readonly memberWatchers = new Map<string, Set<(s: MemberSettingView[]) => void>>();
  /** The moment the demo's presence facts are measured from: fixed, so the client's clock does the ageing. */
  private presenceNow = Date.now();
  /** The latest verdict request on each ask (`asks.get`), and who is watching an ask. */
  private verdictRequests = new Map<string, VerdictRequestView>();
  private readonly askWatchers = new Set<() => void>();

  constructor(
    private readonly variant: DemoVariant = "full",
    private readonly size = 0,
    scenario: PresenceScenario | null = null,
  ) {
    this.scenarioGiven = scenario !== null;
    this.scenario = scenario ?? "mixed";
  }
  /** An explicit `?scenario=` is a clean room for presence shots: no seeded failed draft under the owner's latest slip. */
  private readonly scenarioGiven: boolean;
  private readonly scenario: PresenceScenario;

  getState = (): RoomState => this.store.get();
  subscribe = (l: () => void) => this.store.subscribe(l);

  start(): () => void {
    const now = Date.now();
    if (this.variant === "loading") return () => this.stop();
    if (this.variant === "error") {
      this.store.update((s) => ({ ...s, phase: "error", error: "Couldn't load the room. Check your connection and try again." }));
      return () => this.stop();
    }

    const empty = this.variant === "empty";
    const large = this.size > 0;
    const dinner = this.variant === "reactions" ? buildReactionsFixture(now) : null;
    const council = this.variant === "aside" || this.variant === "blind" || this.variant === "closed" || this.variant === "verdict" || this.variant === "quiet" || this.variant === "quietplain"
        ? buildCouncilFixture(now, this.variant)
        : null;
    this.verdictRequests = new Map(Object.entries(council?.verdictRequests ?? {}));
    const allFixtures: DemoRoomFixture[] = buildDemoRoomsFixture(now);
    const seedList = empty || large ? [allFixtures[0]!] : allFixtures;

    this.roomsMap.clear();
    this.artifacts.clear();
    // Three live objects (a map, a board, a list) seeded through the real engine, shown as cards in their rooms.
    const liveSeeds = empty || large ? [] : this.objects.seed(now);

    for (const fx of seedList) {
      fx.artifacts = [
        ...fx.artifacts,
        ...(fx.slug === "main" && !empty && !large ? [demoRunbook(now)] : []),
        ...(fx.slug === "main" && council ? council.artifacts : []),
        ...liveSeeds
          .filter((s) => s.roomId === fx.id)
          .map((s) => ({
            summary: { id: s.id, author: s.author, title: s.title, kind: s.kind, currentVersion: s.version, filedBy: null, ticks: {}, slug: s.id === this.objects.ledgerOf(s.roomId) ? "ledger" : null, hasControlChars: false, createdAt: s.createdAt, updatedAt: s.updatedAt } as ArtifactSummary,
            versions: [],
          })),
      ];
      for (const a of fx.artifacts) this.artifacts.set(a.summary.id, a);
      const isMain = fx.slug === "main";
      // The floor row in the thread follows the scenario: whoever presence says has the floor is the one thinking.
      const floorHolder: AgentHandle | null = !this.scenarioGiven ? "instinct" : this.scenario === "mixed" ? "instinct" : this.scenario === "floor" ? "muse" : null;
      const messages = empty && isMain ? [] : large && isMain ? buildLargeFixture(now, this.size) : dinner && isMain ? dinner.messages : council && isMain ? council.messages : fx.messages;
      const lastSeq = messages[messages.length - 1]?.seq ?? 0;
      const outbox: OutboxState =
        isMain && !empty && !large && !dinner && !council && !this.scenarioGiven
          ? {
              items: [
                {
                  clientId: "cli_demo_failed",
                  text: "Also check that the 03:00 wake schedule survives a reboot.",
                  status: this.variant === "offline" ? "pending" : "failed",
                  attempts: 1,
                  createdAt: now - 60_000,
                  updatedAt: now - 60_000,
                  error: "Network error",
                },
              ],
            }
          : { items: [] };

      this.roomsMap.set(fx.id, {
        id: fx.id,
        slug: fx.slug,
        name: empty && isMain ? "Parley" : fx.name,
        purpose: fx.purpose,
        members: [...fx.members],
        order: fx.order,
        paused: isMain ? this.variant === "paused" : fx.paused,
        guidance: isMain && !empty ? DEMO_MAIN_GUIDANCE : null,
        guidanceUpdatedAt: isMain && !empty ? now - 26 * 3_600_000 : null,
        ledgerArtifactId: this.objects.ledgerOf(fx.id),
        archivedAt: fx.archivedAt,
        messages,
        reactions: dinner && isMain ? dinner.reactions : {},
        questions: dinner && isMain ? dinner.questions : {},
        hiddenMessages: [],
        artifacts:
          empty && isMain
            ? {}
            : Object.fromEntries(
                fx.artifacts
                  .filter((a) => !(this.variant === "nodue" && isMain && a.summary.slug === "today"))
                  .map((a) => [a.summary.id, a.summary]),
              ),
        pins: empty && isMain ? [] : fx.pins.filter((id) => !(this.variant === "nodue" && isMain && id === "a-today")),
        asks: council && isMain ? council.asks : empty || large || (dinner && isMain) ? {} : { ...fx.asks },
        marks: council && isMain ? { ...council.marks } : {},
        thinking: isMain && !empty && !large && !dinner && !council && floorHolder ? [{ id: `think-${floorHolder}`, handle: floorHolder, startedAt: now }] : [],
        streaming: {},
        notices: empty || large || (dinner && isMain) || (council && isMain) ? [] : [...fx.notices],
        pendingActions: [],
        uploads: [],
        outbox,
        lastReadSeq: large || (council && isMain) ? lastSeq : fx.lastReadSeq,
        unreadAnchorSeq: large || (council && isMain) ? lastSeq : fx.lastReadSeq,
        cursors:
          empty && isMain
            ? []
            : [
                { participant: "duet", lastSeq: large ? lastSeq : 218, updatedAt: now },
                { participant: "muse", lastSeq: large ? lastSeq : 218, updatedAt: now },
              ],
        unreadCount: fx.unreadCount,
        unreadCapped: fx.unreadCapped,
      });
    }

    if (!empty && !large) this.objects.addDocProposal("a-runbook", "muse", RUNBOOK_SUGGESTED, { note: "Tightened the restore test and the failure alert.", at: now - 22 * 60_000 });

    // An empty demo is a first run: no agent has been set up yet, so Agents opens on the Invite list.
    this.presenceNow = now;
    this.memberSettings = new Map();
    const pausedByScenario = new Set<string>(empty ? [] : scenarioPaused(this.scenario));
    this.participants = DEMO_PARTICIPANTS.map((p) =>
      empty && p.kind === "agent"
        ? { ...p, mode: "connected", activeTokens: 0, lastUsedAt: null }
        : {
            ...p,
            paused: p.paused || pausedByScenario.has(p.handle),
            lastUsedAt: this.scenarioGiven && p.kind === "agent" && scenarioLastUsed(this.scenario, p.handle as AgentHandle, now) !== undefined
              ? scenarioLastUsed(this.scenario, p.handle as AgentHandle, now)!
              : p.mode === "connected" ? now - 20 * 60_000 : null,
          },
    );
    // Role words in Main, as the D1 mock draws them. Reply modes start at the default unless the scenario gates one.
    if (!empty) {
      const main = new Map<AgentHandle, MemberSettingView>();
      for (const [h, role] of [["muse", "Days and places"], ["instinct", "Numbers"], ["dots", "Second opinion"]] as const) {
        main.set(h, { participant: h, role, replyMode: scenarioSettings(this.scenario)[h] ?? "after_owner", updatedAt: now - 26 * 3_600_000 });
      }
      this.memberSettings.set("room-main", main);
    }
    // `rl-pass`: Duet read the owner's latest message and passed on it (a Pass draws nothing on the slip; the read line carries it).
    if (this.scenario === "rl-pass") {
      const main = this.roomsMap.get("room-main");
      const latest = main ? [...main.messages].reverse().find((m) => m.author === "owner") : undefined;
      if (main && latest) {
        main.reactions = { ...main.reactions, [latest.id]: [{ glyph: "pass", participants: ["duet"], notes: [{ participant: "duet", note: "Not my area. Instinct has the numbers." }] }] };
      }
    }
    this.tokens = empty ? [] : [
      { id: "tok-duet", participant: "duet", label: "Claude connector", createdAt: now - 3 * 86_400_000, revokedAt: null, lastUsedAt: now - 20 * 60_000 },
      { id: "tok-muse", participant: "muse", label: "Muse connector", createdAt: now - 3 * 86_400_000, revokedAt: null, lastUsedAt: now - 22 * 60_000 },
      { id: "tok-instinct", participant: "instinct", label: null, createdAt: now - 2 * 86_400_000, revokedAt: null, lastUsedAt: now - 25 * 60_000 },
    ];
    this.devices = [
      { id: "dev-mac", name: "Parley Mac", platform: "mac", createdAt: now - 3 * 86_400_000, lastSeenAt: now, revokedAt: null, isCurrent: true },
      { id: "dev-ios", name: "iPhone", platform: "ios", createdAt: now - 3 * 86_400_000, lastSeenAt: now - 2 * 3_600_000, revokedAt: null, isCurrent: false },
      { id: "dev-cli", name: "Parley CLI", platform: "cli", createdAt: now - 4 * 86_400_000, lastSeenAt: now - 86_400_000, revokedAt: null, isCurrent: false },
    ];

    this.currentRoomId = "room-main";
    this.connections.reset(now);
    this.publish();

    if (!empty && !large && !dinner && !council) {
      // Duet's pending connection card (§9.18), hash-bound like the live server's.
      void sha256Hex(DEMO_TOOL_CARD_PAYLOAD).then((payloadHash) => {
        const main = this.roomsMap.get("room-main");
        if (!main || main.pendingActions.some((a) => a.id === DEMO_TOOL_CARD_ID)) return;
        main.pendingActions = [
          ...main.pendingActions,
          {
            id: DEMO_TOOL_CARD_ID,
            type: "mcp_tool_call",
            payload: DEMO_TOOL_CARD_PAYLOAD,
            payloadHash,
            expiresAt: Date.now() + 24 * 3_600_000,
            proposedBy: "duet",
            messageId: null,
            createdAt: Date.now() - 3 * 60_000,
            argsDisplay: JSON.stringify(JSON.parse(DEMO_TOOL_CARD_PAYLOAD), null, 2),
          },
        ];
        this.publish();
      });
    }

    if (!empty && !large && this.variant !== "offline") {
      // Instinct's thinking ring morphs into its roll-call answer a few seconds after opening (moments 3, 4, 7).
      this.later(6000, () =>
        this.streamReply(
          "room-main",
          "instinct",
          "think-instinct",
          "Pick one. My dry run shows Time Machine and restic contend for the disk between 02:00 and 04:00.\n\n- Restic only, nightly at 03:00.\n- Both, with Time Machine paused 02:00 to 04:00.",
          "ask-tm",
        ),
      );
    }
    return () => this.stop();
  }

  private stop(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.objects.stop();
    for (const url of this.demoUrls.values()) {
      if (url.startsWith("blob:") && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(url);
    }
    this.demoUrls.clear();
  }

  private later(ms: number, fn: () => void): void {
    const t = setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, ms);
    this.timers.add(t);
  }

  private pendingTotal(): number {
    let total = 0;
    for (const r of this.roomsMap.values()) {
      for (const i of r.outbox.items) if (i.status === "pending") total += 1;
    }
    return total;
  }

  private publish(connOverride?: RoomState["conn"]): void {
    const active = this.roomsMap.get(this.currentRoomId);
    if (!active) return;
    const allRooms = Array.from(this.roomsMap.values());
    const rooms = sortRooms(allRooms.filter((r) => r.archivedAt === null).map(toRoomSummary));
    const archivedRooms = allRooms
      .filter((r) => r.archivedAt !== null)
      .sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0))
      .map(toArchivedSummary);

    this.store.update((s) => ({
      ...s,
      phase: "ready",
      conn: connOverride ?? (s.phase === "loading" && this.variant === "offline" ? "offline" : s.conn),
      currentRoomId: active.id,
      currentRoomSlug: active.slug,
      currentRoomPurpose: active.purpose,
      currentRoomMembers: [...active.members],
      currentRoomArchived: active.archivedAt !== null,
      rooms,
      archivedRooms,
      roomName: active.name,
      roomPaused: active.paused,
      participants: this.participants,
      messages: active.messages,
      reactions: active.reactions,
      questions: active.questions,
      hasOlder: false,
      artifacts: active.artifacts,
      pins: active.pins,
      asks: active.asks,
      messageMarks: active.marks,
      thinking: active.thinking,
      streaming: active.streaming,
      notices: active.notices,
      askThinking: {},
      pendingActions: active.pendingActions,
      hostStatus: active.members.includes("host") ? this.hostStatus : { ...this.hostStatus, status: "resting", reason: "disabled", statusMessage: "Host is not a member of this room." },
      uploads: active.uploads,
      outbox: active.outbox,
      pendingSendTotal: this.pendingTotal(),
      lastReadSeq: active.lastReadSeq,
      unreadAnchorSeq: active.unreadAnchorSeq,
      cursors: active.cursors,
      presence: this.presenceFor(active),
    }));
    for (const w of this.askWatchers) w();
  }

  private nextSeq(roomId: string): number {
    const r = this.roomsMap.get(roomId);
    if (!r) return 1;
    const last = r.messages[r.messages.length - 1];
    return last ? last.seq + 1 : 1;
  }

  switchRoom(roomId: string): void {
    const target = this.roomsMap.get(roomId);
    if (!target || this.currentRoomId === roomId) return;
    this.currentRoomId = roomId;
    this.publish();
  }

  /** Demo helper: exposes a room's outbox for per-room tests. */
  getOutboxForRoom(roomId: string): OutboxState {
    return this.roomsMap.get(roomId)?.outbox ?? { items: [] };
  }

  /** Demo helper: simulates a new unread agent message arriving in a specific room (including unreadCapped testing). */
  simulateIncoming(roomId: string, author: ParticipantHandle, text: string): void {
    const r = this.roomsMap.get(roomId);
    if (!r) return;
    const seq = this.nextSeq(roomId);
    const m: RoomMessage = {
      id: `${roomId}-m${seq}`,
      seq,
      author,
      authorType: "agent",
      text,
      mentions: [],
      via: author === "host" ? "host" : "mcp",
      hop: 1,
      createdAt: Date.now(),
      status: "sent",
    };
    r.messages = mergeMessages(r.messages, [m]);
    if (this.currentRoomId !== roomId && author !== "owner") {
      const unread = r.messages.filter((msg) => msg.seq > r.lastReadSeq && msg.author !== "owner").length;
      r.unreadCapped = unread > UNREAD_CAP;
      r.unreadCount = Math.min(unread, UNREAD_CAP);
    }
    this.publish();
  }

  async createRoom(input: CreateRoomInput): Promise<RoomSummary> {
    const active = Array.from(this.roomsMap.values()).filter((r) => r.archivedAt === null);
    if (active.length >= MAX_ACTIVE_ROOMS) {
      throw new Error(`At most ${MAX_ACTIVE_ROOMS} active rooms are allowed`);
    }
    const maxOrder = active.reduce((max, r) => Math.max(max, r.order), 0);
    const id = `room-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const slug = makeSlug(active.map((r) => r.slug), input.name);
    const room: DemoRoomData = {
      id,
      slug,
      name: input.name.trim(),
      purpose: input.purpose && input.purpose.trim().length > 0 ? input.purpose.trim() : null,
      members: [...new Set(input.members)],
      order: maxOrder + 1,
      paused: false,
      guidance: null,
      guidanceUpdatedAt: null,
      ledgerArtifactId: null,
      archivedAt: null,
      messages: [],
      reactions: {},
      questions: {},
      hiddenMessages: [],
      artifacts: {},
      pins: [],
      asks: {},
      marks: {},
      thinking: [],
      streaming: {},
      notices: [],
      pendingActions: [],
      uploads: [],
      outbox: { items: [] },
      lastReadSeq: 0,
      unreadAnchorSeq: 0,
      cursors: [],
      unreadCount: 0,
      unreadCapped: false,
    };
    this.roomsMap.set(id, room);
    this.currentRoomId = id;
    this.publish();
    return toRoomSummary(room);
  }

  async updateRoom(roomId: string, patch: UpdateRoomInput): Promise<void> {
    const r = this.roomsMap.get(roomId);
    if (!r) throw new Error("Room not found");
    if (r.archivedAt !== null) throw new Error("Cannot update an archived room; unarchive it first");
    if (patch.name !== undefined) r.name = patch.name.trim();
    if (patch.purpose !== undefined) r.purpose = patch.purpose && patch.purpose.trim().length > 0 ? patch.purpose.trim() : null;
    if (patch.members !== undefined) r.members = [...new Set(patch.members)];
    if (patch.order !== undefined) r.order = patch.order;
    if (patch.paused !== undefined) r.paused = patch.paused;
    if (patch.guidance !== undefined) {
      const next = patch.guidance === null ? "" : patch.guidance.trim();
      if (next.length > 1000) throw new Error("Guidance can be at most 1,000 characters");
      const value = next.length > 0 ? next : null;
      if (value !== r.guidance) {
        r.guidance = value;
        r.guidanceUpdatedAt = Date.now();
      }
    }
    this.publish();
  }

  watchMemberSettings(roomId: string, cb: (settings: MemberSettingView[]) => void): () => void {
    const set = this.memberWatchers.get(roomId) ?? new Set();
    set.add(cb);
    this.memberWatchers.set(roomId, set);
    cb(this.memberSettingsOf(roomId));
    return () => {
      set.delete(cb);
    };
  }

  private memberSettingsOf(roomId: string): MemberSettingView[] {
    const room = this.roomsMap.get(roomId);
    if (!room) return [];
    const mine = this.memberSettings.get(roomId);
    return room.members
      .filter((h): h is AgentHandle => h !== "host")
      .map((h) => mine?.get(h) ?? { participant: h, role: null, replyMode: "after_owner" as ReplyMode, updatedAt: null });
  }

  async setMemberSettings(roomId: string, handle: AgentHandle, patch: { role?: string | null; replyMode?: ReplyMode }): Promise<void> {
    const room = this.roomsMap.get(roomId);
    if (!room) throw new Error("Room not found");
    if (!room.members.includes(handle)) throw new Error(`@${handle} is not a member of this room`);
    const role = patch.role === undefined ? undefined : patch.role === null ? null : patch.role.trim();
    if (typeof role === "string" && (role.length > 40 || /[\r\n]/.test(role))) throw new Error("A role is one line, at most 40 characters");
    const byHandle = this.memberSettings.get(roomId) ?? new Map<AgentHandle, MemberSettingView>();
    const prev = byHandle.get(handle) ?? { participant: handle, role: null, replyMode: "after_owner" as ReplyMode, updatedAt: null };
    byHandle.set(handle, {
      participant: handle,
      role: role === undefined ? prev.role : role === "" ? null : role,
      replyMode: patch.replyMode ?? prev.replyMode,
      updatedAt: Date.now(),
    });
    this.memberSettings.set(roomId, byHandle);
    this.notifyMembers(roomId);
    this.publish();
  }

  private notifyMembers(roomId: string): void {
    const list = this.memberSettingsOf(roomId);
    for (const cb of this.memberWatchers.get(roomId) ?? []) cb(list);
  }

  /** The open room's presence facts for the scenario, measured from the demo's start (the client's clock does the ageing). */
  private presenceFor(room: DemoRoomData): { roomId: string; facts: ReturnType<typeof buildPresenceFacts> } {
    const settings = new Map<AgentHandle, { role: string | null; replyMode: ReplyMode }>();
    const gated = scenarioSettings(this.scenario);
    for (const h of room.members) {
      if (h === "host") continue;
      const own = this.memberSettings.get(room.id)?.get(h);
      settings.set(h, { role: own?.role ?? null, replyMode: own?.replyMode ?? gated[h] ?? "after_owner" });
    }
    const paused = new Set<AgentHandle>(this.participants.filter((p) => p.kind === "agent" && p.paused).map((p) => p.handle as AgentHandle));
    const ownerSeqs = room.messages.filter((m) => m.author === "owner" && m.seq > 0).map((m) => m.seq);
    const members = room.members.filter((h): h is AgentHandle => h !== "host");
    return {
      roomId: room.id,
      facts: buildPresenceFacts(this.scenario, members, {
        now: this.presenceNow,
        roomName: room.name,
        roomPaused: room.paused,
        ownerSeqs,
        settings,
        pausedHandles: paused,
      }),
    };
  }

  async reorderRooms(orderedRoomIds: string[]): Promise<void> {
    const main = Array.from(this.roomsMap.values()).find((r) => r.slug === "main");
    if (main) main.order = 0;
    const activeNonMain = Array.from(this.roomsMap.values()).filter((r) => r.archivedAt === null && r.id !== main?.id);
    const seen = new Set<string>();
    let order = 1;
    for (const id of orderedRoomIds) {
      const r = this.roomsMap.get(id);
      if (r && r.archivedAt === null && r.id !== main?.id && !seen.has(id)) {
        r.order = order++;
        seen.add(id);
      }
    }
    for (const r of activeNonMain) {
      if (!seen.has(r.id)) r.order = order++;
    }
    this.publish();
  }

  async archiveRoom(roomId: string): Promise<void> {
    const r = this.roomsMap.get(roomId);
    if (!r) throw new Error("Room not found");
    if (r.slug === "main") throw new Error("The main room cannot be archived");
    r.archivedAt = Date.now();
    if (this.currentRoomId === roomId) {
      const main = Array.from(this.roomsMap.values()).find((x) => x.slug === "main") ?? Array.from(this.roomsMap.values())[0];
      if (main) this.currentRoomId = main.id;
    }
    this.publish();
  }

  async unarchiveRoom(roomId: string): Promise<void> {
    const r = this.roomsMap.get(roomId);
    if (!r) throw new Error("Room not found");
    const active = Array.from(this.roomsMap.values()).filter((x) => x.archivedAt === null);
    if (active.length >= MAX_ACTIVE_ROOMS) throw new Error(`At most ${MAX_ACTIVE_ROOMS} active rooms are allowed`);
    r.archivedAt = null;
    this.publish();
  }

  send(text: string, clientId?: string, opts?: { topic?: string; aboutArtifactId?: string; aside?: boolean; blind?: boolean }): void {
    const roomId = this.currentRoomId;
    const r = this.roomsMap.get(roomId);
    if (!r || r.archivedAt !== null) return;
    const { state, item } = enqueueOutboxMessage(r.outbox, clientId ? { text, clientId } : { text });
    const flags = opts?.aside ? { aside: true } : opts?.blind ? { blind: true } : {};
    r.outbox = flags.aside || flags.blind ? { items: state.items.map((i) => (i.clientId === item.clientId ? withOutboxFlags(i, flags) : i)) } : state;
    this.publish();
    this.deliver(roomId, item.clientId);
  }

  private deliver(roomId: string, clientId: string): void {
    if (this.store.get().conn === "offline") return; // stays queued until reconnect
    this.later(420, () => {
      const r = this.roomsMap.get(roomId);
      if (!r) return;
      const item = r.outbox.items.find((i) => i.clientId === clientId);
      if (!item) return;
      if (/\bfail\b/i.test(item.text) && item.attempts < 2) {
        r.outbox = markOutboxFailed(r.outbox, clientId, "Network error");
        this.publish();
        return;
      }
      const seq = this.nextSeq(roomId);
      const flags = outboxFlagsOf(item);
      // An aside is never an ask: "@everyone" in one is plain text.
      const everyone = !flags.aside && hasEveryoneMention(item.text);
      const askId = everyone ? `ask-${roomId}-${seq}` : null;
      const message: RoomMessage = {
        id: `${roomId}-m${seq}`,
        seq,
        author: "owner",
        authorType: "human",
        text: item.text,
        mentions: flags.aside ? [] : extractMentions(item.text),
        via: "app",
        hop: 0,
        createdAt: Date.now(),
        clientId,
        status: "sent",
        askId,
      };
      if (flags.aside) r.marks = { ...r.marks, [message.id]: { aside: true, sealed: false } };
      const sentOutbox = markOutboxSent(r.outbox, clientId, { messageId: message.id, seq });
      r.messages = mergeMessages(r.messages, [message]);
      r.outbox = reconcileOutboxWithFeed(sentOutbox, r.messages);
      r.lastReadSeq = Math.max(r.lastReadSeq, seq);
      if (askId) {
        const targets = r.members.filter((h): h is AgentHandle => h !== "host");
        r.asks = {
          ...r.asks,
          [askId]: {
            id: askId,
            messageId: message.id,
            question: item.text.replace(/[@＠]everyone\s*/i, ""),
            targets,
            answers: {},
            compareArtifactId: null,
            createdAt: message.createdAt,
            updatedAt: message.createdAt,
            ...(flags.blind ? { blind: true, closedAt: null, absent: [], primaryAnswerId: null, verdictArtifactId: null, chair: null, arrivals: [] } : {}),
          },
        };
      }
      this.publish();
      // An aside wakes no agent: nothing reads it, nobody answers it.
      if (!flags.aside) this.respondTo(roomId, message);
    });
  }

  private respondTo(roomId: string, m: RoomMessage): void {
    const r = this.roomsMap.get(roomId);
    if (!r || r.paused) return;
    if (m.mentions.includes("host") && !r.members.includes("host")) {
      const seq = this.nextSeq(roomId);
      r.messages = mergeMessages(r.messages, [
        {
          id: `${roomId}-m${seq}`,
          seq,
          author: "host",
          authorType: "agent",
          text: "Host isn't in this room.",
          mentions: [],
          via: "host",
          hop: 0,
          createdAt: Date.now(),
          status: "resting",
        },
      ]);
      this.publish();
      return;
    }
    if (m.askId) {
      const askId = m.askId;
      const targets = r.members.filter((h): h is AgentHandle => h !== "host" && h !== "dots");
      targets.forEach((h, i) => {
        this.agentReply(roomId, h, 900 + i * 1100, REPLIES[h] ?? "On it.", askId);
      });
      return;
    }
    const mentioned = m.mentions.filter((h): h is AgentHandle => h !== "owner" && h !== "host" && r.members.includes(h));
    const fallbackAgent = r.members.find((h): h is AgentHandle => h !== "host" && h !== "dots");
    const target: ParticipantHandle | undefined = /^\/make\b/i.test(m.text)
      ? r.members.includes("host")
        ? "host"
        : fallbackAgent
      : mentioned.find((h) => this.participants.find((p) => p.handle === h)?.mode === "connected") ??
        (mentioned.length === 0 ? (r.members.includes("duet") ? "duet" : fallbackAgent) : undefined);
    if (!target) return;
    this.agentReply(roomId, target, 300, REPLIES[target] ?? "On it.", null);
  }

  private agentReply(roomId: string, handle: ParticipantHandle, delay: number, full: string, askId: string | null): void {
    const thinkingId = `think-${roomId}-${handle}-${Date.now()}`;
    this.later(delay, () => {
      const r = this.roomsMap.get(roomId);
      if (!r) return;
      r.thinking = [...r.thinking.filter((t) => t.handle !== handle), { id: thinkingId, handle, startedAt: Date.now() }];
      this.publish();
      this.later(1400, () => this.streamReply(roomId, handle, thinkingId, full, askId));
    });
  }

  private streamReply(roomId: string, handle: ParticipantHandle, thinkingId: string, full: string, askId: string | null): void {
    const r = this.roomsMap.get(roomId);
    if (!r) return;
    const seq = this.nextSeq(roomId);
    const id = `${roomId}-m${seq}`;
    const words = full.match(/\S+\s*|\s+/g) ?? [full];
    let shown = 0;
    const base: RoomMessage = {
      id,
      seq,
      author: handle,
      authorType: "agent",
      text: "",
      mentions: [],
      via: handle === "host" ? "host" : "mcp",
      hop: 1,
      createdAt: Date.now(),
      status: "sent",
    };
    const tick = () => {
      const room = this.roomsMap.get(roomId);
      if (!room) return;
      shown = Math.min(words.length, shown + 2);
      const text = words.slice(0, shown).join("");
      const done = shown >= words.length;
      const streaming = { ...room.streaming };
      if (done) delete streaming[id];
      else streaming[id] = full;
      const asks = done && askId && handle !== "owner" && handle !== "host" ? this.recordAnswer(room, askId, handle, id) : room.asks;
      room.thinking = room.thinking.filter((t) => t.id !== thinkingId);
      room.messages = mergeMessages(room.messages, [{ ...base, text }]);
      room.streaming = streaming;
      room.asks = asks;
      if (done && this.currentRoomId !== roomId) {
        const unread = room.messages.filter((msg) => msg.seq > room.lastReadSeq && msg.author !== "owner").length;
        room.unreadCapped = unread > UNREAD_CAP;
        room.unreadCount = Math.min(unread, UNREAD_CAP);
      }
      this.publish();
      if (!done) this.later(70, tick);
    };
    tick();
  }

  retry(clientId: string): void {
    const roomId = this.currentRoomId;
    const r = this.roomsMap.get(roomId);
    if (!r) return;
    r.outbox = retryOutboxMessage(r.outbox, clientId);
    this.publish();
    this.deliver(roomId, clientId);
  }

  dismissOutbox(clientId: string): void {
    const r = this.roomsMap.get(this.currentRoomId);
    if (!r) return;
    r.outbox = dismissOutboxMessage(r.outbox, clientId);
    this.publish();
  }

  async loadOlder(): Promise<void> {
    /* the demo fixture is fully loaded */
  }

  markRead(seq: number, roomId?: string | null): void {
    if (roomId !== undefined && roomId !== null && roomId !== this.currentRoomId) return;
    const r = this.roomsMap.get(this.currentRoomId);
    if (!r) return;
    let changed = false;
    if (seq > r.lastReadSeq) {
      r.lastReadSeq = seq;
      changed = true;
    }
    const unread = r.messages.filter((m) => m.seq > r.lastReadSeq && m.author !== "owner").length;
    const nextCount = Math.min(unread, UNREAD_CAP);
    const nextCapped = unread > UNREAD_CAP;
    if (r.unreadCount !== nextCount || r.unreadCapped !== nextCapped) {
      r.unreadCount = nextCount;
      r.unreadCapped = nextCapped;
      changed = true;
    }
    if (changed) this.publish();
  }

  private findArtifactRoom(artifactId: string): DemoRoomData | undefined {
    const active = this.roomsMap.get(this.currentRoomId);
    if (active?.artifacts[artifactId]) return active;
    for (const r of this.roomsMap.values()) {
      if (r.artifacts[artifactId]) return r;
    }
    return undefined;
  }

  async pin(artifactId: string): Promise<void> {
    const r = this.findArtifactRoom(artifactId) ?? this.roomsMap.get(this.currentRoomId);
    if (!r) return;
    if (r.pins.includes(artifactId)) return;
    if (r.pins.length >= 4) throw new Error("At most 4 artifacts can be pinned. Unpin one first.");
    r.pins = [...r.pins, artifactId];
    this.publish();
  }

  async unpin(artifactId: string): Promise<void> {
    const r = this.findArtifactRoom(artifactId) ?? this.roomsMap.get(this.currentRoomId);
    if (!r) return;
    r.pins = r.pins.filter((p) => p !== artifactId);
    this.publish();
  }

  async tick(artifactId: string, itemId: string, done: boolean): Promise<void> {
    const r = this.findArtifactRoom(artifactId);
    const a = r?.artifacts[artifactId];
    if (!r || !a) return;
    r.artifacts = { ...r.artifacts, [artifactId]: { ...a, ticks: { ...a.ticks, [itemId]: done } } };
    this.publish();
  }

  async getArtifact(artifactId: string): Promise<ArtifactDetail | null> {
    const a = this.artifacts.get(artifactId);
    const r = this.findArtifactRoom(artifactId);
    const summary = r?.artifacts[artifactId];
    if (!a || !summary) return null;
    return { artifact: summary, versions: a.versions.map(({ content: _c, bytes: _b, ...v }) => v) };
  }

  private shelfNow(): PlaygroundArtifactItem[] {
    const out: PlaygroundArtifactItem[] = [];
    for (const r of this.roomsMap.values()) {
      if (r.archivedAt !== null) continue;
      for (const summary of Object.values(r.artifacts)) {
        out.push({
          artifact: summary,
          roomId: r.id,
          roomName: r.name,
          pinned: r.pins.includes(summary.id),
        });
      }
    }
    return out.sort((a, b) => b.artifact.updatedAt - a.artifact.updatedAt);
  }

  private todayNow(): TodayData {
    const main = Array.from(this.roomsMap.values()).find((r) => r.slug === "main") ?? null;
    if (!main) return { mainRoomId: null, rundown: null, brief: null, briefText: null };
    const brief = Object.values(main.artifacts).find((a) => a.slug === "today") ?? null;
    const versions = brief ? this.artifacts.get(brief.id)?.versions : undefined;
    const briefText = versions?.find((v) => v.n === brief?.currentVersion)?.content ?? versions?.[0]?.content ?? null;
    return { mainRoomId: main.id, rundown: findRundown(main.messages), brief, briefText };
  }

  /** Calls back with `compute()` now and after every publish whose result differs (by a cheap key). */
  private watch<T>(compute: () => T, keyOf: (v: T) => string, cb: (v: T) => void): () => void {
    let last: string | null = null;
    const fire = () => {
      const v = compute();
      const k = keyOf(v);
      if (k === last) return;
      last = k;
      cb(v);
    };
    const unsub = this.store.subscribe(fire);
    fire();
    return unsub;
  }

  watchShelf(cb: (items: PlaygroundArtifactItem[]) => void): () => void {
    return this.watch(
      () => this.shelfNow(),
      (items) => items.map((i) => `${i.roomId}:${i.artifact.id}:${i.artifact.currentVersion}:${i.artifact.updatedAt}:${i.pinned ? 1 : 0}`).join(","),
      cb,
    );
  }

  watchToday(cb: (data: TodayData) => void): () => void {
    return this.watch(
      () => this.todayNow(),
      (d) => `${d.mainRoomId}|${d.rundown?.id ?? ""}|${d.rundown?.text.length ?? 0}|${d.brief ? `${d.brief.id}:${d.brief.currentVersion}` : ""}`,
      cb,
    );
  }

  async getVersionText(versionId: string): Promise<string> {
    for (const a of this.artifacts.values()) {
      const v = a.versions.find((x) => x.id === versionId);
      if (v) return v.content;
    }
    throw new Error("Version not found");
  }

  private findDemoVersion(versionId: string): { artifact: DemoArtifact; version: DemoArtifact["versions"][number] } | null {
    for (const a of this.artifacts.values()) {
      const v = a.versions.find((x) => x.id === versionId);
      if (v) return { artifact: a, version: v };
    }
    return null;
  }

  async mintSignedUrl(versionId: string, _opts?: { fresh?: boolean }): Promise<SignedVersionUrl | null> {
    const found = this.findDemoVersion(versionId);
    if (!found) return null;
    const { artifact, version } = found;
    const mime = version.preview?.mime ?? "application/octet-stream";
    const untrusted = version.kind === "html" || version.kind === "app" || version.kind === "svg";
    let signedUrl: string | null = null;
    if (!untrusted && version.bytes) {
      let cached = this.demoUrls.get(versionId);
      if (!cached) {
        if (typeof URL.createObjectURL === "function") {
          const copy = new Uint8Array(version.bytes.byteLength);
          copy.set(version.bytes);
          cached = URL.createObjectURL(new Blob([copy], { type: mime }));
        } else {
          cached = `data:${mime};base64,`;
        }
        this.demoUrls.set(versionId, cached);
      }
      signedUrl = cached;
    }
    return {
      versionId: version.id,
      artifactId: artifact.summary.id,
      kind: version.kind,
      title: version.title,
      mime,
      size: version.size,
      signedUrl,
      url: version.url,
      inlineContent: version.content || null,
      untrusted,
    };
  }

  async getVersionBytes(
    versionId: string,
    opts?: { signal?: AbortSignal; maxBytes?: number },
  ): Promise<{ bytes: Uint8Array; mime: string; totalBytes?: number }> {
    const found = this.findDemoVersion(versionId);
    if (!found) throw new Error("Version not found");
    const { version } = found;
    const mime = version.preview?.mime ?? "application/octet-stream";
    const raw = version.bytes ?? new TextEncoder().encode(version.content);
    if (opts?.maxBytes !== undefined && raw.byteLength > opts.maxBytes) throw new Error("File is larger than Parley allows.");
    return { bytes: raw, mime, totalBytes: raw.byteLength };
  }

  async saveWaveform(versionId: string, peaks: number[]): Promise<{ saved: boolean }> {
    if (peaks.length !== 48 || peaks.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
      throw new Error("peaks must be exactly 48 integers between 0 and 255");
    }
    const found = this.findDemoVersion(versionId);
    if (!found) throw new Error("Artifact version not found in room");
    if (found.version.kind !== "audio") throw new Error("Waveforms can only be saved on audio versions");
    if (found.version.preview?.waveform) return { saved: false };
    const nextPreview = {
      bytes: found.version.preview?.bytes ?? found.version.size,
      mime: found.version.preview?.mime ?? "audio/mpeg",
      durationMs: found.version.preview?.durationMs ?? null,
      width: null,
      height: null,
      pageCount: null,
      waveform: [...peaks],
    };
    found.version.preview = nextPreview;
    if (found.artifact.summary.currentVersion === found.version.n) {
      found.artifact.summary = { ...found.artifact.summary, preview: nextPreview };
      for (const r of this.roomsMap.values()) {
        if (r.artifacts[found.artifact.summary.id]) {
          r.artifacts = { ...r.artifacts, [found.artifact.summary.id]: found.artifact.summary };
        }
      }
      this.publish();
    }
    return { saved: true };
  }

  async toggleReaction(messageId: string, glyph: ReactionGlyph): Promise<void> {
    if (this.store.get().conn !== "online") throw new Error(OFFLINE_SENTENCE);
    const r = this.roomsMap.get(this.currentRoomId);
    if (!r || !r.messages.some((m) => m.id === messageId)) throw new Error("Message not found");
    const next = toggleOwnerGlyph(r.reactions[messageId], glyph);
    const reactions = { ...r.reactions };
    if (next.length > 0) reactions[messageId] = next;
    else delete reactions[messageId];
    r.reactions = reactions;
    this.publish();
  }

  /** One slip per question: a second call returns without posting (the live server dedupes the same way). */
  async answerQuestion(questionId: string, answer: { option?: number; text?: string }): Promise<void> {
    if (this.store.get().conn !== "online") throw new Error(OFFLINE_SENTENCE);
    const r = this.roomsMap.get(this.currentRoomId);
    const entry = r ? Object.entries(r.questions).find(([, q]) => q.id === questionId) : undefined;
    if (!r || !entry) throw new Error("Question not found");
    const [cardId, q] = entry;
    if (q.status === "answered") return;
    if (q.status !== "open" || Date.now() >= q.expiresAt) throw new Error("This question is closed. Reply in the room instead.");
    const option = answer.option !== undefined ? q.options[answer.option] : undefined;
    if (answer.option !== undefined && option === undefined) throw new Error("That option does not exist.");
    const words = answer.text?.trim() ?? "";
    if (words && !q.allowText) throw new Error("This question takes one of its options.");
    const text = formatQuestionAnswerText(option ?? null, words || null);
    if (!text) throw new Error("Choose an option or say it in your own words.");
    const seq = this.nextSeq(r.id);
    const now = Date.now();
    const slip: RoomMessage = {
      id: `${r.id}-m${seq}`,
      seq,
      author: "owner",
      authorType: "human",
      text,
      replyTo: cardId,
      mentions: [],
      via: "app",
      hop: 0,
      createdAt: now,
      status: "sent",
    };
    r.messages = mergeMessages(r.messages, [slip]);
    r.questions = { ...r.questions, [cardId]: answeredQuestion(q, answer, now, slip.id) };
    r.lastReadSeq = Math.max(r.lastReadSeq, seq);
    this.publish();
  }

  async hideMessage(messageId: string, roomId?: string): Promise<void> {
    const rooms = roomId ? [this.roomsMap.get(roomId)].filter((x): x is DemoRoomData => Boolean(x)) : Array.from(this.roomsMap.values());
    for (const r of rooms) {
      const target = r.messages.find((m) => m.id === messageId);
      if (!target) continue;
      r.messages = r.messages.filter((m) => m.id !== messageId);
      r.hiddenMessages = [
        {
          id: target.id,
          roomId: r.id,
          seq: target.seq,
          author: target.author,
          text: target.text,
          artifactId: target.artifactId ?? null,
          hasControlChars: Boolean(target.hasControlChars),
          createdAt: target.createdAt,
          hiddenAt: Date.now(),
        },
        ...r.hiddenMessages.filter((h) => h.id !== target.id),
      ];
      this.publish();
      return;
    }
    // Idempotent if already hidden.
    for (const r of rooms) {
      if (r.hiddenMessages.some((h) => h.id === messageId)) return;
    }
    throw new Error("Message not found");
  }

  async unhideMessage(messageId: string, roomId?: string): Promise<void> {
    const rooms = roomId ? [this.roomsMap.get(roomId)].filter((x): x is DemoRoomData => Boolean(x)) : Array.from(this.roomsMap.values());
    for (const r of rooms) {
      const hidden = r.hiddenMessages.find((h) => h.id === messageId);
      if (!hidden) continue;
      r.hiddenMessages = r.hiddenMessages.filter((h) => h.id !== messageId);
      const restored: RoomMessage = {
        id: hidden.id,
        seq: hidden.seq,
        author: hidden.author,
        authorType: hidden.author === "owner" ? "human" : "agent",
        text: hidden.text,
        mentions: extractMentions(hidden.text),
        via: hidden.author === "owner" ? "app" : hidden.author === "host" ? "host" : "mcp",
        hop: hidden.author === "owner" ? 0 : 1,
        createdAt: hidden.createdAt,
        status: "sent",
        hasControlChars: hidden.hasControlChars,
        ...(hidden.artifactId ? { artifactId: hidden.artifactId } : {}),
      };
      r.messages = mergeMessages(r.messages, [restored]);
      this.publish();
      return;
    }
  }

  async listHiddenMessages(roomId?: string): Promise<HiddenMessageView[]> {
    const rooms = roomId ? [this.roomsMap.get(roomId)].filter((x): x is DemoRoomData => Boolean(x)) : Array.from(this.roomsMap.values());
    return rooms.flatMap((r) => r.hiddenMessages).sort((a, b) => b.hiddenAt - a.hiddenAt);
  }

  async revertArtifact(artifactId: string): Promise<boolean> {
    const r = this.roomsMap.get(this.currentRoomId);
    const a = this.artifacts.get(artifactId);
    const summary = r?.artifacts[artifactId];
    if (!r || !a || !summary || a.versions.length < 2) return false;
    const prev = a.versions[1];
    if (!prev) return false;
    const n = summary.currentVersion + 1;
    const now = Date.now();
    a.versions = [{ ...prev, id: `${prev.id}-r${n}`, n, createdAt: now, madeBy: "owner" }, ...a.versions];
    r.artifacts = { ...r.artifacts, [artifactId]: { ...summary, currentVersion: n, updatedAt: now } };
    this.publish();
    return true;
  }

  async setAgentMode(handle: AgentHandle, mode: ParticipantMode): Promise<void> {
    this.participants = this.participants.map((p) => (p.handle === handle ? { ...p, mode } : p));
    this.publish();
  }

  async setAgentPaused(handle: AgentHandle, paused: boolean): Promise<void> {
    this.participants = this.participants.map((p) => (p.handle === handle ? { ...p, paused } : p));
    this.publish();
  }

  async setRoomPaused(paused: boolean): Promise<void> {
    const r = this.roomsMap.get(this.currentRoomId);
    if (!r) return;
    r.paused = paused;
    this.publish();
  }

  async listTokens(): Promise<AgentToken[]> {
    return this.tokens;
  }

  async createToken(handle: AgentHandle): Promise<string> {
    const now = Date.now();
    this.tokens = [
      ...this.tokens.map((t) => (t.participant === handle && !t.revokedAt ? { ...t, revokedAt: now } : t)),
      { id: `tok-${handle}-${now}`, participant: handle, label: null, createdAt: now, revokedAt: null, lastUsedAt: null },
    ];
    if (handle !== "dots") this.agentReply(this.currentRoomId, handle, 2400, "Hello! I'm connected and can read the room.", null);
    return `parley_tok_DEMO_${handle}_not_a_real_token`;
  }

  async revokeToken(tokenId: string): Promise<void> {
    this.tokens = this.tokens.map((t) => (t.id === tokenId ? { ...t, revokedAt: Date.now() } : t));
  }

  async listDevices(): Promise<Device[]> {
    return this.devices;
  }

  async revokeDevice(deviceId: string): Promise<void> {
    this.devices = this.devices.map((d) => (d.id === deviceId ? { ...d, revokedAt: Date.now() } : d));
  }

  async signOut(): Promise<void> {
    throw new Error("The demo room has no device to sign out.");
  }

  dismissNotice(id: string): void {
    const r = this.roomsMap.get(this.currentRoomId);
    if (!r) return;
    r.notices = r.notices.filter((n) => n.id !== id);
    this.publish();
  }

  async fileIn(draft: FileInDraft, from: AgentHandle, note: string, opts?: { roomKey?: string }): Promise<void> {
    if (this.store.get().conn !== "online") throw new UploadRefused(OFFLINE_SENTENCE);
    const roomId = this.roomFor(opts?.roomKey);
    const r = this.roomsMap.get(roomId);
    if (!r || r.archivedAt !== null) return;
    if (draft.isLink) {
      this.fileArtifact(roomId, { name: draft.name, size: draft.name.length, kind: "link", url: draft.name }, from, note);
      return;
    }
    // The same checks the live app runs (10 MB, byte sniff); a draft with no file is metadata-only demo data.
    const prepared = draft.file ? await prepareUpload(draft.file) : null;
    const name = prepared?.filename ?? draft.name;
    const size = prepared?.size ?? draft.size;
    const kind =
      prepared?.kind ??
      (draft.mime === "application/pdf"
        ? "pdf"
        : draft.mime.startsWith("image/")
          ? "image"
          : draft.mime.startsWith("audio/")
            ? "audio"
            : draft.mime.startsWith("video/")
              ? "video"
              : "office");
    const id = `up-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    r.uploads = [...r.uploads, { id, name, size, loaded: 0, phase: "uploading", error: null, startedAt: Date.now() }];
    this.publish();
    const step = () => {
      const room = this.roomsMap.get(roomId);
      const row = room?.uploads.find((u) => u.id === id);
      if (!room || !row) return;
      if (this.holdUploads) return this.later(200, step);
      const loaded = Math.min(size, row.loaded + Math.max(1, Math.ceil(size / 6)));
      const phase: UploadRow["phase"] = loaded >= size ? "finishing" : "uploading";
      room.uploads = room.uploads.map((u) => (u.id === id ? { ...u, loaded, phase } : u));
      this.publish();
      if (phase === "uploading") return this.later(180, step);
      this.later(300, () => {
        const rr = this.roomsMap.get(roomId);
        if (!rr) return;
        rr.uploads = rr.uploads.map((u) => (u.id === id ? { ...u, phase: "done" } : u));
        this.fileArtifact(roomId, { name, size, kind, url: null }, from, note);
        this.later(1500, () => {
          const r3 = this.roomsMap.get(roomId);
          if (!r3) return;
          r3.uploads = r3.uploads.filter((u) => u.id !== id);
          this.publish();
        });
      });
    };
    this.later(180, step);
  }

  /** Mirrors the server: an owner line "Filed … from @agent" carrying the new artifact card. */
  private fileArtifact(
    roomId: string,
    f: { name: string; size: number; kind: ArtifactSummary["kind"]; url: string | null },
    from: AgentHandle,
    note: string,
  ): void {
    const r = this.roomsMap.get(roomId);
    if (!r) return;
    const seq = this.nextSeq(roomId);
    const id = `a-file-${roomId}-${seq}`;
    const now = Date.now();
    const summary: ArtifactSummary = {
      id,
      author: from,
      title: f.name,
      kind: f.kind,
      currentVersion: 1,
      filedBy: "owner",
      ticks: {},
      slug: null,
      hasControlChars: false,
      createdAt: now,
      updatedAt: now,
    };
    this.artifacts.set(id, {
      summary,
      versions: [{ id: `${id}-v1`, n: 1, kind: f.kind, title: f.name, size: f.size, madeBy: from, url: f.url, createdAt: now, content: "" }],
    });
    r.artifacts = { ...r.artifacts, [id]: summary };
    const messages: RoomMessage[] = [
      {
        id: `${roomId}-m${seq}`,
        seq,
        author: "owner",
        authorType: "human",
        text: `Filed "${f.name}" (${f.kind}, v1) from @${from}`,
        mentions: [from],
        via: "app",
        hop: 0,
        createdAt: now,
        status: "sent",
        artifactId: id,
        artifactVersion: 1,
      },
    ];
    if (note) {
      messages.push({ id: `${roomId}-m${seq + 1}`, seq: seq + 1, author: "owner", authorType: "human", text: note, mentions: extractMentions(note), via: "app", hop: 0, createdAt: now, status: "sent" });
    }
    r.messages = mergeMessages(r.messages, messages);
    r.lastReadSeq = Math.max(r.lastReadSeq, seq + messages.length - 1);
    this.publish();
  }

  /** The room a sheet was opened in, if it still exists; otherwise the one on screen. */
  private roomFor(key: string | undefined): string {
    return key && this.roomsMap.has(key) ? key : this.currentRoomId;
  }

  cancelUpload(id: string): void {
    for (const r of this.roomsMap.values()) r.uploads = r.uploads.filter((u) => u.id !== id);
    this.publish();
  }

  dismissUpload(id: string): void {
    const r = this.roomsMap.get(this.currentRoomId);
    if (!r) return;
    r.uploads = r.uploads.filter((u) => u.id !== id);
    this.publish();
  }

  private hostCanMake(r: DemoRoomData): boolean {
    return r.members.includes("host") && !r.paused && this.hostStatus.status === "active";
  }

  private agentDraft(kind: string, text: string): MakeOutcome {
    return { mode: "agent_required", target: "duet", displayName: "Duet", draftText: text, topic: kind };
  }

  /** Host's floor line, then its reply lands with the new artifact card (§9.11 → §9.6). */
  private hostMakes(roomId: string, title: string, content: string, reply: string, onDone?: (artifactId: string) => void): void {
    const r = this.roomsMap.get(roomId);
    if (!r) return;
    const thinkingId = `think-host-${Date.now()}`;
    r.thinking = [...r.thinking.filter((t) => t.handle !== "host"), { id: thinkingId, handle: "host", startedAt: Date.now() }];
    this.publish();
    this.later(1800, () => {
      const room = this.roomsMap.get(roomId);
      if (!room) return;
      const seq = this.nextSeq(roomId);
      const artifactId = `a-make-${roomId}-${seq}`;
      const now = Date.now();
      const summary: ArtifactSummary = { id: artifactId, author: "host", title, kind: "blocks", currentVersion: 1, filedBy: null, ticks: {}, slug: null, hasControlChars: false, createdAt: now, updatedAt: now };
      this.artifacts.set(artifactId, { summary, versions: [{ id: `${artifactId}-v1`, n: 1, kind: "blocks", title, size: content.length, madeBy: "host", url: null, createdAt: now, content }] });
      room.artifacts = { ...room.artifacts, [artifactId]: summary };
      room.thinking = room.thinking.filter((t) => t.id !== thinkingId);
      room.messages = mergeMessages(room.messages, [
        { id: `${roomId}-m${seq}`, seq, author: "host", authorType: "agent", text: reply, mentions: [], via: "host", hop: 0, createdAt: now, status: "done", artifactId, artifactVersion: 1 },
      ]);
      onDone?.(artifactId);
      this.publish();
    });
  }

  async make(input: MakeInput): Promise<MakeOutcome> {
    const roomId = this.currentRoomId;
    const r = this.roomsMap.get(roomId);
    if (!r) throw new Error("Room not found");
    if (!this.hostCanMake(r)) {
      return this.agentDraft(`make:${input.kind}`, `@duet please make a ${MAKE_LABEL[input.kind]} from the last ${input.messageIds.length} messages${input.instructions ? `: ${input.instructions}` : "."}`);
    }
    const ids = new Set(input.messageIds);
    const sources = r.messages.filter((m) => ids.has(m.id) && m.author !== "host").map((m) => m.text);
    this.hostMakes(roomId, MAKE_TITLE[input.kind], makeBlocks(input.kind, sources), `Here's the ${MAKE_LABEL[input.kind]}.`);
    return { mode: "host" };
  }

  async refreshToday(): Promise<MakeOutcome> {
    const r = this.roomsMap.get(this.currentRoomId);
    if (!r || r.slug !== "main") throw new Error("Today brief is available in the main room only.");
    if (!this.hostCanMake(r)) return this.agentDraft("rundown", "@duet please refresh today's brief.");
    this.hostMakes(this.currentRoomId, "Today", makeBlocks("memo"), "Today is up to date.");
    return { mode: "host" };
  }

  async compareAsk(askId: string): Promise<MakeOutcome> {
    const roomId = this.currentRoomId;
    const r = this.roomsMap.get(roomId);
    const ask = r?.asks[askId];
    if (!r || !ask) throw new Error("Ask not found in room");
    // As `asks.compare` does (B12): a blind ask still open is sealed, so nothing compares its answers yet.
    if (ask.blind === true && ask.closedAt == null) throw new AskActionError("ASK_SEALED", "This ask is blind and still open. Close it first.");
    if (Object.keys(ask.answers).length < 2) throw new Error("At least 2 answers are required before comparing");
    if (!this.hostCanMake(r)) return this.agentDraft(`compare:${askId}`, "@duet please compare the answers to my question.");
    this.hostMakes(roomId, "Compare: the answers", makeBlocks("compare"), "Here's how the answers compare.", (artifactId) => {
      const room = this.roomsMap.get(roomId);
      const a = room?.asks[askId];
      if (room && a) room.asks = { ...room.asks, [askId]: { ...a, compareArtifactId: artifactId, updatedAt: Date.now() } };
    });
    return { mode: "host" };
  }

  async resolvePendingAction(action: PendingActionView, decision: "approve" | "dismiss"): Promise<ActionStatus> {
    const r = this.roomsMap.get(this.currentRoomId);
    if (!r) throw new Error("Room not found");
    if (!r.pendingActions.some((p) => p.id === action.id)) throw new Error("Pending action not found");
    if (decision === "approve" && action.payloadHash !== "" && (await sha256Hex(action.payload)) !== action.payloadHash) {
      throw new Error("This card changed. Look at it again before approving.");
    }
    r.pendingActions = r.pendingActions.filter((p) => p.id !== action.id);
    this.publish();
    if (Date.now() >= action.expiresAt) return "expired";
    if (decision === "approve" && action.type === "mcp_tool_call") {
      try {
        const p = JSON.parse(action.payload) as { connectorId?: string; tool?: string };
        if (p.connectorId && p.tool) this.connections.logCall(p.connectorId, "owner", p.tool, "ok", action.id);
      } catch {
        /* malformed cards are dismiss-only in the UI */
      }
    }
    return decision === "approve" ? "approved" : "dismissed";
  }

  private postedClientIds = new Set<string>();

  async postAsAgent(handle: AgentHandle, text: string, opts?: { askId?: string; clientId?: string; roomKey?: string }): Promise<void> {
    const roomId = this.roomFor(opts?.roomKey);
    if (opts?.clientId) {
      if (this.postedClientIds.has(opts.clientId)) return; // a retry of the same post
      this.postedClientIds.add(opts.clientId);
    }
    const r = this.roomsMap.get(roomId);
    const clean = text.trim();
    if (!r || r.archivedAt !== null) throw new Error("This room is archived.");
    if (!clean) throw new Error("There's nothing to paste.");
    if (!r.members.includes(handle)) throw new Error(`@${handle} is not a member of this room`);
    const seq = this.nextSeq(roomId);
    const id = `${roomId}-m${seq}`;
    r.messages = mergeMessages(r.messages, [
      { id, seq, author: handle, authorType: "agent", text: clean, mentions: [], via: "paste", hop: 1, createdAt: Date.now(), status: "sent" },
    ]);
    const ask = opts?.askId ? r.asks[opts.askId] : undefined;
    if (ask && ask.targets.includes(handle) && !ask.answers[handle] && ask.closedAt == null) r.asks = this.recordAnswer(r, ask.id, handle, id);
    r.lastReadSeq = Math.max(r.lastReadSeq, seq);
    this.publish();
  }

  /**
   * An asked agent's answer lands. In an open blind ask it is sealed (the owner still reads it) and the ask settles by itself once every
   * asked agent has answered. Returns the room's next asks; the caller assigns them.
   */
  private recordAnswer(room: DemoRoomData, askId: string, handle: AgentHandle, messageId: string): Record<string, AskView> {
    const ask = room.asks[askId];
    if (!ask || ask.closedAt != null) return room.asks;
    const answers = { ...ask.answers, [handle]: messageId };
    const arrivals = [...(ask.arrivals ?? []), { handle, messageId, index: (ask.arrivals?.length ?? 0) + 1, answeredAt: Date.now() }];
    let next: AskView = { ...ask, answers, arrivals, updatedAt: Date.now() };
    if (ask.blind === true) {
      room.marks = { ...room.marks, [messageId]: { aside: false, sealed: true } };
      if (ask.targets.every((t) => t in answers)) next = this.closedAsk(room, next);
    }
    return { ...room.asks, [askId]: next };
  }

  /** Closing opens every sealed answer of the ask at once and names who did not answer. */
  private closedAsk(room: DemoRoomData, ask: AskView): AskView {
    const marks = { ...room.marks };
    for (const id of Object.values(ask.answers)) if (marks[id]) marks[id] = { ...marks[id], sealed: false };
    room.marks = marks;
    const now = Date.now();
    return { ...ask, closedAt: now, absent: ask.targets.filter((t) => !(t in ask.answers)), updatedAt: now };
  }

  async closeAsk(askId: string): Promise<void> {
    const r = this.roomsMap.get(this.currentRoomId);
    const ask = r?.asks[askId];
    if (!r || !ask) throw new AskActionError("NOT_FOUND", "Ask not found in room");
    if (ask.closedAt != null) return;
    r.asks = { ...r.asks, [askId]: this.closedAsk(r, ask) };
    this.publish();
  }

  async setAskBasis(askId: string, messageId: string | null): Promise<void> {
    const r = this.roomsMap.get(this.currentRoomId);
    const ask = r?.asks[askId];
    if (!r || !ask) throw new AskActionError("NOT_FOUND", "Ask not found in room");
    if (messageId !== null && !Object.values(ask.answers).includes(messageId)) throw new AskActionError("BAD_BASIS", "Only an answer to this ask can be the basis.");
    r.asks = { ...r.asks, [askId]: { ...ask, primaryAnswerId: messageId, updatedAt: Date.now() } };
    this.publish();
  }

  async requestVerdict(askId: string, target: AgentHandle): Promise<{ created: boolean }> {
    const roomId = this.currentRoomId;
    const r = this.roomsMap.get(roomId);
    const ask = r?.asks[askId];
    if (!r || !ask) throw new AskActionError("NOT_FOUND", "Ask not found in room");
    if (ask.blind === true && ask.closedAt == null) throw new AskActionError("ASK_SEALED", "blind and still open");
    if (Object.keys(ask.answers).length < 2) throw new AskActionError("NOT_ENOUGH_ANSWERS", "At least 2 answers are needed");
    if (!r.members.includes(target)) throw new AskActionError("NOT_A_MEMBER", "not in this room");
    if (this.participants.find((p) => p.handle === target)?.mode !== "connected") throw new AskActionError("NOT_CONNECTED", "reached by Ping");
    const open = this.verdictRequests.get(askId);
    if (open && open.status === "open" && open.target === target && open.expiresAt > Date.now()) return { created: false };
    const now = Date.now();
    this.verdictRequests.set(askId, { requestId: `req-${askId}-${now}`, target, status: "open", createdAt: now, expiresAt: now + 48 * 3_600_000 });
    r.asks = { ...r.asks, [askId]: { ...ask, chair: target, updatedAt: now } };
    this.publish();
    // The agent picks the request up a few seconds later and files the verdict (four headings, as the server requires).
    this.later(2600, () => {
      const room = this.roomsMap.get(roomId);
      const cur = room?.asks[askId];
      const req = this.verdictRequests.get(askId);
      if (!room || !cur || !req || req.status !== "open") return;
      const artifactId = `a-verdict-${now}`;
      const title = "The verdict on the ask";
      const content = JSON.stringify({
        blocks: [
          { type: "heading", level: 2, text: "The call" },
          { type: "text", text: "Go with the answer you marked as the basis." },
          { type: "heading", level: 2, text: "How sure" },
          { type: "text", text: "Fairly. Both answers would work." },
          { type: "heading", level: 2, text: "Where we still disagree" },
          { type: "text", text: "They differ on what a bad day looks like: one answer protects the restore, the other protects against the vendor." },
          { type: "heading", level: 2, text: "What would change the answer" },
          { type: "text", text: "A restore test that takes longer than an evening." },
        ],
      });
      const summary: ArtifactSummary = { id: artifactId, author: target, title, kind: "blocks", currentVersion: 1, filedBy: null, ticks: {}, slug: null, hasControlChars: false, createdAt: Date.now(), updatedAt: Date.now() };
      this.artifacts.set(artifactId, { summary, versions: [{ id: `${artifactId}-v1`, n: 1, kind: "blocks", title, size: content.length, madeBy: target, url: null, createdAt: Date.now(), content }] });
      room.artifacts = { ...room.artifacts, [artifactId]: summary };
      const seq = this.nextSeq(roomId);
      room.messages = mergeMessages(room.messages, [
        { id: `${roomId}-m${seq}`, seq, author: target, authorType: "agent", text: `Filed the verdict: ${title}`, mentions: [], via: "mcp", hop: 1, createdAt: Date.now(), status: "sent", artifactId, artifactVersion: 1 },
      ]);
      room.asks = { ...room.asks, [askId]: { ...cur, verdictArtifactId: artifactId, updatedAt: Date.now() } };
      this.verdictRequests.set(askId, { ...req, status: "fulfilled" });
      this.publish();
    });
    return { created: true };
  }

  watchAsk(askId: string, cb: (detail: AskDetail | null) => void): () => void {
    const emit = () => {
      const r = this.roomsMap.get(this.currentRoomId);
      const ask = r?.asks[askId];
      if (!r || !ask) return cb(null);
      const answers = [...(ask.arrivals ?? [])]
        .sort((a, b) => a.index - b.index)
        .flatMap((a) => {
          const m = r.messages.find((x) => x.id === a.messageId);
          return m ? [{ participant: a.handle, messageId: m.id, seq: m.seq, text: m.text, createdAt: m.createdAt, index: a.index, sealed: r.marks[m.id]?.sealed === true }] : [];
        });
      const req = this.verdictRequests.get(askId) ?? null;
      cb({ ask, answers, verdictRequest: req && req.status === "open" && req.expiresAt <= Date.now() ? { ...req, status: "expired" } : req });
    };
    this.askWatchers.add(emit);
    emit();
    return () => void this.askWatchers.delete(emit);
  }

  async listConnections(): Promise<ConnectionsOverview> {
    return this.connections.overview();
  }

  async listToolCalls(limit = 20): Promise<ToolCallView[]> {
    return this.connections.toolCalls(limit);
  }

  async addConnection(input: AddConnectionInput): Promise<AddConnectionResult> {
    return this.connections.add(input);
  }

  async startConnectionSignIn(connectorId: string, input: StartSignInInput): Promise<StartSignInResult> {
    return this.connections.startSignIn(connectorId, input);
  }

  async refreshConnectionTools(connectorId: string): Promise<RefreshToolsResult> {
    return this.connections.refreshTools(connectorId);
  }

  async setConnectionMode(connectorId: string, mode: ConnectionMode): Promise<void> {
    this.connections.setMode(connectorId, mode);
  }

  async setConnectionToolMode(connectorId: string, tool: string, mode: ToolKindView | "auto", expectedHash?: string): Promise<void> {
    this.connections.setToolMode(connectorId, tool, mode, expectedHash);
  }

  async trustConnectionTools(connectorId: string, tools: string[]): Promise<void> {
    this.connections.trust(connectorId, tools);
  }

  async removeConnection(connectorId: string): Promise<void> {
    this.connections.remove(connectorId);
  }

  async setAgentConnectionAccess(enabled: boolean): Promise<void> {
    this.connections.setAgentAccess(enabled);
  }

  /** Demo/test only: simulates a remote tool changing its description and contentHash. */
  rewriteConnectionTool(connectorId: string, tool: string, description: string): void {
    this.connections.rewriteTool(connectorId, tool, description);
  }

  /** Demo/QA only: a Host-proposed card in the current room. */
  proposeAction(type: PendingActionView["type"], payload: Record<string, unknown>): void {
    const r = this.roomsMap.get(this.currentRoomId);
    if (!r) return;
    const now = Date.now();
    r.pendingActions = [
      ...r.pendingActions,
      { id: `act-${now}-${r.pendingActions.length}`, type, payload: JSON.stringify(payload), payloadHash: "", expiresAt: now + 24 * 3_600_000, proposedBy: "host", messageId: null, createdAt: now },
    ];
    this.publish();
  }

  /** Demo/QA only: Host's floor line held in place (no reply), for screenshots. */
  holdThinking(): void {
    const r = this.roomsMap.get(this.currentRoomId);
    if (!r) return;
    r.thinking = [...r.thinking.filter((t) => t.handle !== "host"), { id: `think-host-hold`, handle: "host", startedAt: Date.now() }];
    this.publish();
  }

  /** Demo/QA only: set today's Host spend (cents). */
  setHostSpend(spentTodayCents: number, reason: HostStatusView["reason"] = "ok", reservedTodayCents = 0): void {
    this.hostStatus = { ...this.hostStatus, spentTodayCents, reservedTodayCents, reason, status: reason === "ok" ? "active" : "resting" };
    this.publish();
  }

  /** Demo-only: toggle connectivity to show "Reconnecting…" and queued sends. */
  setConn(conn: RoomState["conn"]): void {
    this.publish(conn);
    if (conn === "online") {
      for (const r of this.roomsMap.values()) {
        for (const i of r.outbox.items) if (i.status === "pending") this.deliver(r.id, i.clientId);
      }
    }
  }
}

function demoRunnerScene(): RunnerScene {
  try {
    const v = new URLSearchParams(window.location.search).get("runner");
    return v && (RUNNER_SCENES as readonly string[]).includes(v) ? (v as RunnerScene) : "off";
  } catch {
    return "off";
  }
}
