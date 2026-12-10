// Ownership: room state shape and the backend contract shared by demo and live (Convex) sources.
import {
  ROOM_MEMBER_HANDLES,
  type ActionStatus,
  type ActionType,
  type AgentHandle,
  type AllArtifactKind,
  type DevicePlatform,
  type MakeKind,
  type MakerOption,
  type OutboxState,
  type ParticipantHandle,
  type ParticipantMode,
  type ReadCursorEntry,
  type RoomMemberHandle,
  type ReactionGlyph,
  type ReplyMode,
  type RoomMessage,
} from "@parley/core";
import type { ObjectsPort } from "./objects/types";
import type { AlertsPort } from "./alerts/types";
import type { TasksPort } from "./tasks/types";
import type { RunnerNative, RunnerPort } from "./runner/types";
import type { AskDetail, AskView, MessageMark } from "./asks";
export type { AskDetail, AskView, MessageMark } from "./asks";

/** One glyph on one message: who set it, in the order they did, with any agent notes (plain text, one line). */
export type ReactionGroupView = {
  glyph: ReactionGlyph;
  participants: ParticipantHandle[];
  notes: Array<{ participant: ParticipantHandle; note: string }>;
};

export type QuestionStatusView = "open" | "answered" | "expired" | "withdrawn" | "unknown";

/** The card's question, from `messages.feed`. Every string is untrusted plain text. */
export type QuestionView = {
  id: string;
  agent: AgentHandle;
  text: string;
  options: string[];
  allowText: boolean;
  status: QuestionStatusView;
  answerIndex: number | null;
  answerText: string | null;
  answeredAt: number | null;
  answerMessageId: string | null;
  expiresAt: number;
  createdAt: number;
};

/**
 * What `presence:forRoom` holds for one agent in one room (B3). The client adds its own clock and hands this to core
 * `derivePresence`; nothing here is a claim by itself. Absent facts are absent, never guessed.
 */
export type PresenceFactsView = {
  participant: AgentHandle;
  displayName: string;
  mode: "connected" | "ping" | "paste";
  agentPaused: boolean;
  roomPaused: boolean;
  replyMode: ReplyMode;
  role: string | null;
  addressed: boolean;
  cooldownUntil: number | null;
  cooldownPosts: number;
  lastReadAt: number | null;
  lastReadAnywhereAt: number | null;
  lastCheckInAt: number | null;
  lastPostAt: number | null;
  readGapsMs: number[];
  cursorSeq: number;
  ownerLastSeq: number;
  ownerUnread: number;
  hasFloor: boolean;
  floorUntil: number | null;
  roomName: string;
  refusalStreak: number;
  lastRefusalCode: string | null;
  lastRefusalAt: number | null;
  repeatedPost: boolean;
};

/** The open room's presence facts, from the room's one `presence:forRoom` subscription. */
export type RoomPresence = { roomId: string; facts: PresenceFactsView[] };

/** One agent's role word and reply mode in one room (`roomMembers:list`). */
export type MemberSettingView = { participant: AgentHandle; role: string | null; replyMode: ReplyMode; updatedAt: number | null };

export type ConnState = "online" | "reconnecting" | "offline";

export type Participant = {
  handle: ParticipantHandle;
  kind: "owner" | "agent" | "host";
  displayName: string;
  mode: ParticipantMode;
  paused: boolean;
  activeTokens: number;
  lastUsedAt: number | null;
};

export type ArtifactKind = AllArtifactKind | (string & {});

export type VersionPreview = {
  bytes: number;
  mime: string;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  pageCount: number | null;
  waveform: number[] | null;
};

export type ArtifactSummary = {
  id: string;
  author: ParticipantHandle;
  title: string;
  kind: ArtifactKind;
  currentVersion: number;
  filedBy: ParticipantHandle | null;
  ticks: Record<string, boolean>;
  slug: string | null;
  hasControlChars: boolean;
  createdAt: number;
  updatedAt: number;
  /** Kept from agents (the summary carries it, so a card shows the mark with no read per object). Absent on a source that has none. */
  ownerOnly?: boolean;
  /** The task this is the result card of (stored with author "owner", but Parley made it): its author reads "Parley". */
  resultCardOf?: string | null;
  preview?: VersionPreview | null;
};

export type ArtifactVersion = {
  id: string;
  n: number;
  kind: ArtifactKind;
  title: string;
  size: number;
  madeBy: ParticipantHandle;
  url: string | null;
  createdAt: number;
  preview?: VersionPreview | null;
};

/** A live "is thinking" row; turns into the message that replaces it. */
export type ThinkingRow = {
  id: string;
  handle: ParticipantHandle;
  startedAt: number;
};

/** An inline system notice (loop rule 409, cooldown 429, Host cap). */
export type RoomNotice = {
  id: string;
  afterSeq: number;
  tone: "error" | "warning" | "info";
  text: string;
  action?: { label: string; kind: "retry" | "use-duet" | "dismiss" };
};

export type RoomSettingsView = {
  maker: MakerOption;
  hostEnabled: boolean;
  /** Host's end date (the server's `HOST_ENDS_AT`), or null: no end date, Host runs under its daily cap. */
  hostEndsAt: number | null;
  hostDailyCapCents: number;
};

/** `host:status` for the current room: availability, resting reason and today's global spend. */
export type HostStatusView = {
  status: "active" | "resting";
  reason: "ok" | "missing_key" | "cap_reached" | "ended" | "disabled" | "room_paused";
  statusMessage: string;
  maker: MakerOption;
  spentTodayCents: number;
  reservedTodayCents: number;
  dailyCapCents: number;
  /** Null when the deployment sets no end date. */
  hostEndsAt: number | null;
  /** When the client received this status (ms): the server answers for the day it was asked on. */
  asOf: number;
};

/** A pending action awaiting the owner's tap. `payload` is untrusted JSON text (Host or an Ask). */
export type PendingActionView = {
  id: string;
  type: ActionType;
  payload: string;
  payloadHash: string;
  expiresAt: number;
  proposedBy: ParticipantHandle;
  messageId: string | null;
  createdAt: number;
  /** `mcp_tool_call` only: the server's pretty JSON of exactly `payload` (the card shows it in full). */
  argsDisplay?: string;
};

// ---------- Connections (Settings → Connections, v4 §9.18). Tool names and descriptions are untrusted text. ----------
export type ConnectionMode = "read" | "ask" | "off";
export type ConnectionStatus = "needs_auth" | "active" | "error" | "removed";
export type ConnectionAuthKind = "none" | "bearer" | "oauth";
export type ToolKindView = "read" | "write";

export const TOOL_CHANGED_SENTENCE = "This tool changed since you looked. Review it again.";

export type ConnectionTool = {
  name: string;
  description: string;
  effectiveKind: ToolKindView;
  annotatedKind: ToolKindView;
  overridden: boolean;
  trusted: boolean;
  schemaChanged: boolean;
  /** Hash of description + input schema as stored now; sent back as `expectedHash` on a "read" override. */
  contentHash: string;
};

export type ConnectionView = {
  id: string;
  name: string;
  /** Already shown without its query string by the server. */
  url: string;
  authKind: ConnectionAuthKind;
  mode: ConnectionMode;
  status: ConnectionStatus;
  lastError: string | null;
  lastUsedAt: number | null;
  createdAt: number;
  tools: ConnectionTool[];
};

export type ConnectionPreset = {
  id: string;
  name: string;
  url: string;
  authKind: ConnectionAuthKind;
  scopes: string[];
  authorizeParams: Array<{ name: string; value: string }>;
};

export type ConnectionsOverview = {
  keyConfigured: boolean;
  statusNote: string | null;
  agentsCanUseConnections: boolean;
  maxConnectors: number;
  presets: ConnectionPreset[];
  connectors: ConnectionView[];
};

/** One logged tool call. Argument values are never part of it. */
export type ToolCallView = {
  id: string;
  ts: number;
  connectorId: string;
  connectorName: string;
  /** "host" | "owner" | "agent:<handle>" */
  actor: string;
  tool: string;
  status: "ok" | "pending_tap" | "denied" | "error";
  actionId: string | null;
};

/** `bearerToken` is passed straight through to the server once and never kept anywhere. */
export type AddConnectionInput = { name: string; url: string; authKind: ConnectionAuthKind; bearerToken?: string };
export type AddConnectionResult = { connectorId: string; status: ConnectionStatus; toolCount: number; lastError: string | null };
export type StartSignInInput = {
  clientId?: string;
  clientSecret?: string;
  scopes?: string[];
  authorizeParams?: Array<{ name: string; value: string }>;
  confirmCrossOrigin?: boolean;
};
export type StartSignInResult = {
  authorizeUrl: string | null;
  expiresAt: number | null;
  signInHost: string;
  crossOrigin: boolean;
  needsConfirmation: boolean;
};
export type RefreshToolsResult = { status: ConnectionStatus; toolCount: number; lastError: string | null };

/** One file on its way into the room (local progress only; the room message arrives through the feed). */
export type UploadRow = {
  id: string;
  name: string;
  size: number;
  loaded: number;
  phase: "uploading" | "finishing" | "done" | "failed";
  error: string | null;
  startedAt: number;
};

/** What a Make / Compare / Today request turned into: Host is working, or a draft for an agent Maker the owner sends. */
export type MakeOutcome =
  | { mode: "host" }
  | { mode: "agent_required"; target: "duet" | "muse"; displayName: string; draftText: string; topic: string };

export type MakeInput = { kind: MakeKind; messageIds: string[]; instructions?: string };

export type RoomLastMessage = {
  author: ParticipantHandle;
  preview: string;
  createdAt: number;
  /** Why it would alert (MAC11 review; `rooms.list`). Absent from an older server: then it is a plain message. */
  mentionsOwner?: boolean;
  isQuestion?: boolean;
  isRundown?: boolean;
  /** The owner's own paste of an agent's words: never alerts. */
  pasted?: boolean;
  /** The card of an approval (MAC13): the approval alerts as Needs you, so the card never alerts as a message too. */
  approvalCard?: boolean;
  /** Host is still writing it (MAC13): it alerts, if at all, when the words land. */
  inProgress?: boolean;
  /** The owner's own aside (B12): the preview is marked and the room does not count it as unread. */
  aside?: boolean;
};

export type RoomSummary = {
  id: string;
  slug: string;
  name: string;
  purpose: string | null;
  members: RoomMemberHandle[];
  paused: boolean;
  order: number;
  /** Owner guidance served to agents as owner text (at most 1,000 characters), or null. */
  guidance?: string | null;
  guidanceUpdatedAt?: number | null;
  /** The room's ledger list when it is on (B10), else null or absent. */
  ledgerArtifactId?: string | null;
  unreadCount: number;
  unreadCapped: boolean;
  lastMessage: RoomLastMessage | null;
};

export type ArchivedRoomSummary = {
  id: string;
  slug: string;
  name: string;
  purpose: string | null;
  members: RoomMemberHandle[];
  paused: boolean;
  order: number;
  guidance?: string | null;
  guidanceUpdatedAt?: number | null;
  archivedAt: number;
  lastMessage: RoomLastMessage | null;
};

export type RoomState = {
  phase: "loading" | "ready" | "error";
  error: string | null;
  conn: ConnState;
  currentRoomId: string | null;
  currentRoomSlug: string | null;
  currentRoomPurpose: string | null;
  currentRoomMembers: RoomMemberHandle[];
  currentRoomArchived: boolean;
  rooms: RoomSummary[];
  archivedRooms: ArchivedRoomSummary[];
  roomName: string;
  roomPaused: boolean;
  settings: RoomSettingsView;
  messages: RoomMessage[];
  /** Glyphs by message id (every glyph, Pass included: a Pass draws no capsule, the read line reads it). */
  reactions: Record<string, ReactionGroupView[]>;
  /** Question cards by the id of the message that carries them. */
  questions: Record<string, QuestionView>;
  hasOlder: boolean;
  loadingOlder: boolean;
  outbox: OutboxState;
  /** Total pending outbox sends across ALL rooms (used for Quit confirmation). */
  pendingSendTotal: number;
  participants: Participant[];
  artifacts: Record<string, ArtifactSummary>;
  pins: string[];
  asks: Record<string, AskView>;
  /** The owner's asides and sealed answers, by message id (`messages.feed`). A message with no entry is neither. */
  messageMarks: Record<string, MessageMark>;
  thinking: ThinkingRow[];
  /** messageId → full target text while an agent message is streaming in. */
  streaming: Record<string, string>;
  /** Owner read cursor (seq) at the moment the room opened — anchors the unread divider. */
  unreadAnchorSeq: number;
  lastReadSeq: number;
  cursors: ReadCursorEntry[];
  notices: RoomNotice[];
  /** Agents the server reports as thinking on an ask (presence is not in the feed). askId → handles. */
  askThinking: Record<string, AgentHandle[]>;
  pendingActions: PendingActionView[];
  hostStatus: HostStatusView | null;
  /** Uploads started in the current room. */
  uploads: UploadRow[];
  /** The open room's agents' presence facts, or null until the room's one subscription has answered. */
  presence: RoomPresence | null;
};

export type AgentToken = {
  id: string;
  participant: AgentHandle;
  label: string | null;
  createdAt: number;
  revokedAt: number | null;
  lastUsedAt: number | null;
};

export type Device = {
  id: string;
  name: string;
  platform: DevicePlatform;
  createdAt: number;
  lastSeenAt: number;
  revokedAt: number | null;
  isCurrent: boolean;
};

export type ArtifactDetail = {
  artifact: ArtifactSummary;
  versions: ArtifactVersion[];
};

export type PlaygroundArtifactItem = {
  artifact: ArtifactSummary;
  roomId: string;
  roomName: string;
  pinned: boolean;
};

/** Today v0: Main's latest rundown message and the existing Today brief (`slug: "today"`). */
export type TodayData = {
  mainRoomId: string | null;
  rundown: RoomMessage | null;
  brief: ArtifactSummary | null;
  briefText: string | null;
};

export type SignedVersionUrl = {
  versionId: string;
  artifactId: string;
  kind: ArtifactKind;
  title: string;
  mime: string;
  size: number;
  signedUrl: string | null;
  url: string | null;
  inlineContent: string | null;
  untrusted: boolean;
};

export type HiddenMessageView = {
  id: string;
  roomId: string;
  seq: number;
  author: ParticipantHandle;
  text: string;
  artifactId: string | null;
  hasControlChars: boolean;
  createdAt: number;
  hiddenAt: number;
};

export type FileInDraft = {
  name: string;
  size: number;
  mime: string;
  isLink: boolean;
  /** The local file (never serialized). Absent for links. */
  file?: File;
};

export type CreateRoomInput = {
  name: string;
  purpose?: string;
  members: RoomMemberHandle[];
};

export type UpdateRoomInput = {
  name?: string;
  purpose?: string | null;
  members?: RoomMemberHandle[];
  order?: number;
  paused?: boolean;
  /** Omitted leaves it; null or "" clears it. */
  guidance?: string | null;
};

export interface RoomBackend {
  readonly mode: "demo" | "live";
  /** Tasks, the owner switches and Keep from agents. A backend without it shows no task UI. */
  readonly tasks?: TasksPort;
  /** Alerts: badge counts, timed to-dos, quiet hours, previews. A backend without it shows no Alerts pane and no Dock count. */
  readonly alerts?: AlertsPort;
  /** The runner (TB6): its switches, status and queue. A backend without it shows no This Mac panel. */
  readonly runner?: RunnerPort;
  /** Demo only: a fake native runner so the This Mac panel can be seen in a browser. The Mac app uses Rust (`runner.rs`). */
  readonly runnerNative?: RunnerNative;
  /** Maps, boards and lists, and their owner switch. A backend without it shows none of that UI. */
  readonly objects?: ObjectsPort;
  getState(): RoomState;
  subscribe(listener: () => void): () => void;
  start(): () => void;
  switchRoom(roomId: string): void;
  createRoom(input: CreateRoomInput): Promise<RoomSummary>;
  updateRoom(roomId: string, patch: UpdateRoomInput): Promise<void>;
  reorderRooms(orderedRoomIds: string[]): Promise<void>;
  /** Role words and reply modes for one room's agents: calls back now and whenever they change (`roomMembers:list`). */
  watchMemberSettings(roomId: string, cb: (settings: MemberSettingView[]) => void): () => void;
  /** Sets an agent's role word (null or "" clears it) and/or reply mode in one room. */
  setMemberSettings(roomId: string, handle: AgentHandle, patch: { role?: string | null; replyMode?: ReplyMode }): Promise<void>;
  archiveRoom(roomId: string): Promise<void>;
  unarchiveRoom(roomId: string): Promise<void>;
  /** `clientId` lets the composer pre-render the send-rise ghost with the same id. A `topic` rides along (agent Make drafts). */
  send(
    text: string,
    clientId?: string,
    opts?: {
      topic?: string;
      /** "Ask about it": the live object the message is about (`messages.send` `aboutArtifactId`). */
      aboutArtifactId?: string;
      /** An aside: a note only the owner can read (`messages.send` `aside: true`). It travels with the queued message, so a retry is still an aside. */
      aside?: boolean;
      /** A blind ask (`asks.create` `blind: true`); only meaningful when the text starts with @everyone. Also kept across a retry. */
      blind?: boolean;
    },
  ): void;
  retry(clientId: string): void;
  dismissOutbox(clientId: string): void;
  loadOlder(): Promise<void>;
  markRead(seq: number, roomId?: string | null): void;
  pin(artifactId: string): Promise<void>;
  unpin(artifactId: string): Promise<void>;
  tick(artifactId: string, itemId: string, done: boolean): Promise<void>;
  getArtifact(artifactId: string): Promise<ArtifactDetail | null>;
  /**
   * Every room's objects, newest first: calls back now and whenever the shelf changes. Interim (live): per-room lists
   * cached by each room's last-message time, the open room from the store. Lane B swaps the body for one paginated
   * `artifacts.listAll` subscription; callers do not change.
   */
  watchShelf?(cb: (items: PlaygroundArtifactItem[]) => void): () => void;
  /**
   * Today's data (Main's rundown and brief): calls back now and whenever it changes. Interim (live): read from the store
   * while Main is open; while away, re-read only when Main's last message is from the keeper. Lane B swaps the body for
   * one `today.summary` subscription; callers do not change.
   */
  watchToday?(cb: (data: TodayData) => void): () => void;
  getVersionText(versionId: string): Promise<string>;
  /**
   * The one way to get a file URL. Without `fresh` it may return a cached URL (well inside its expiry); with
   * `fresh: true` it always signs a new one (after a 401, or a media element's error mid-play).
   */
  mintSignedUrl(versionId: string, opts?: { fresh?: boolean }): Promise<SignedVersionUrl | null>;
  /** Whole-file read, capped at `maxBytes` (default: the upload cap). Media seeking uses the element's own Range requests. */
  getVersionBytes(
    versionId: string,
    opts?: { signal?: AbortSignal; maxBytes?: number },
  ): Promise<{ bytes: Uint8Array; mime: string; totalBytes?: number }>;
  saveWaveform(versionId: string, peaks: number[]): Promise<{ saved: boolean }>;
  /** Sets or clears one of the owner's five glyphs on a message (a toggle). Refused offline. */
  toggleReaction(messageId: string, glyph: ReactionGlyph): Promise<void>;
  /** Answers a question card with an option (index) or the owner's words. The server posts the one slip; nothing goes through `send`. Refused offline. */
  answerQuestion(questionId: string, answer: { option?: number; text?: string }): Promise<void>;
  hideMessage(messageId: string, roomId?: string): Promise<void>;
  unhideMessage(messageId: string, roomId?: string): Promise<void>;
  listHiddenMessages(roomId?: string): Promise<HiddenMessageView[]>;
  /** Restores the previous version as a new version. Returns false when the backend cannot do it. */
  revertArtifact(artifactId: string): Promise<boolean>;
  setAgentMode(handle: AgentHandle, mode: ParticipantMode): Promise<void>;
  setAgentPaused(handle: AgentHandle, paused: boolean): Promise<void>;
  setRoomPaused(paused: boolean): Promise<void>;
  listTokens(): Promise<AgentToken[]>;
  createToken(handle: AgentHandle): Promise<string>;
  revokeToken(tokenId: string): Promise<void>;
  listDevices(): Promise<Device[]>;
  revokeDevice(deviceId: string): Promise<void>;
  /** Revokes this device on the server and ends the local session (live only). */
  signOut(): Promise<void>;
  dismissNotice(id: string): void;
  /** Checks the file (size, type) and starts filing it; resolves once it is accepted, progress shows in `uploads`.
   *  `roomKey`: the room the sheet was opened in, so a late confirm never files into another room. */
  fileIn(draft: FileInDraft, from: AgentHandle, note: string, opts?: { roomKey?: string }): Promise<void>;
  dismissUpload(id: string): void;
  /** Stops an upload that is still sending bytes and removes its row. */
  cancelUpload(id: string): void;
  /** Make a document from messages: Host when it is the Maker, otherwise a draft for Duet or Muse. */
  make(input: MakeInput): Promise<MakeOutcome>;
  /** Main room only. */
  refreshToday(): Promise<MakeOutcome>;
  compareAsk(askId: string): Promise<MakeOutcome>;
  /** "Close the ask now" (`asks.close`). Cannot be undone: the sealed answers open to every agent in the room at once. */
  closeAsk(askId: string): Promise<void>;
  /** "Mark as the basis" / "Clear the basis" (`asks.setBasis`; null clears). */
  setAskBasis(askId: string, messageId: string | null): Promise<void>;
  /** "Ask <Maker> for the verdict" (`asks.requestVerdict`). Throws an `AskActionError` whose `code` is the server's refusal. */
  requestVerdict(askId: string, target: AgentHandle): Promise<{ created: boolean }>;
  /** One ask with its answers in arrival order and the verdict request (`asks.get`): calls back now and whenever it changes. */
  watchAsk(askId: string, cb: (detail: AskDetail | null) => void): () => void;
  /** Approve or dismiss after the owner's tap. Returns the resulting status ("expired" when it ran out). */
  resolvePendingAction(action: PendingActionView, decision: "approve" | "dismiss"): Promise<ActionStatus>;
  /** Posts a reply the owner pasted for a ping-only agent, labelled "pasted by you".
   *  `clientId` makes a retried post the same post; `roomKey` is the room the sheet was opened in. */
  postAsAgent(handle: AgentHandle, text: string, opts?: { askId?: string; clientId?: string; roomKey?: string }): Promise<void>;

  // Connections are global (not room-scoped). Loaded on demand, like keys and devices.
  listConnections(): Promise<ConnectionsOverview>;
  listToolCalls(limit?: number): Promise<ToolCallView[]>;
  addConnection(input: AddConnectionInput): Promise<AddConnectionResult>;
  /** OAuth: a cross-site sign-in first comes back with `needsConfirmation`; call again with `confirmCrossOrigin`. */
  startConnectionSignIn(connectorId: string, input: StartSignInInput): Promise<StartSignInResult>;
  refreshConnectionTools(connectorId: string): Promise<RefreshToolsResult>;
  setConnectionMode(connectorId: string, mode: ConnectionMode): Promise<void>;
  /** "auto" clears the owner's override and the owner's trust; `expectedHash` binds a "read" override to what the owner saw. */
  setConnectionToolMode(connectorId: string, tool: string, mode: ToolKindView | "auto", expectedHash?: string): Promise<void>;
  trustConnectionTools(connectorId: string, tools: string[]): Promise<void>;
  removeConnection(connectorId: string): Promise<void>;
  setAgentConnectionAccess(enabled: boolean): Promise<void>;
}

export const INITIAL_SETTINGS: RoomSettingsView = {
  maker: "host",
  hostEnabled: true,
  hostEndsAt: null,
  hostDailyCapCents: 200,
};

/** Returns participants filtered to the active room's member handles. */
export function getRoomParticipants(state: Pick<RoomState, "participants" | "currentRoomMembers">): Participant[] {
  if (state.currentRoomMembers.length === 0) return state.participants;
  const set = new Set<string>(state.currentRoomMembers);
  return state.participants.filter((p) => set.has(p.handle));
}

export function emptyRoomState(): RoomState {
  return {
    phase: "loading",
    error: null,
    conn: "online",
    currentRoomId: null,
    currentRoomSlug: null,
    currentRoomPurpose: null,
    currentRoomMembers: [...ROOM_MEMBER_HANDLES],
    currentRoomArchived: false,
    rooms: [],
    archivedRooms: [],
    roomName: "Parley",
    roomPaused: false,
    settings: INITIAL_SETTINGS,
    messages: [],
    reactions: {},
    questions: {},
    hasOlder: false,
    loadingOlder: false,
    outbox: { items: [] },
    pendingSendTotal: 0,
    participants: [],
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
    messageMarks: {},
    pendingActions: [],
    hostStatus: null,
    uploads: [],
    presence: null,
  };
}
