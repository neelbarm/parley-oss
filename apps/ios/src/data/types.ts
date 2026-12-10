// Ownership: The single room state + actions contract that both the demo room and the live Convex room implement.
import type {
  AgentHandle,
  ArtifactKind,
  MakeRecipe,
  OutboxState,
  ParticipantHandle,
  ParticipantMode,
  QuestionStatus,
  ReactionGlyph,
  ReadCursorEntry,
  RoomArtifact,
  RoomAsk,
  RoomMessage,
  SuggestionChip,
  VersionPreview,
} from "@parley/core";
import type { PickedFile } from "../lib/upload";
import type { RoomMember } from "./rooms";

/** One glyph on a message: who set it, in the order they reacted, with an agent's one-line notes. Never an emoji. */
export type GlyphView = { glyph: ReactionGlyph; participants: ParticipantHandle[]; notes: { participant: ParticipantHandle; note: string }[] };

/** An agent's question card, served with the card message; the card renders from this, never from the message text. */
export type QuestionView = {
  id: string;
  agent: AgentHandle;
  text: string;
  options: string[];
  allowText: boolean;
  status: QuestionStatus;
  answerIndex: number | null;
  answerText: string | null;
  answeredAt: number | null;
  answerMessageId: string | null;
  expiresAt: number;
  createdAt: number;
};

export type FeedMessage = RoomMessage & {
  /** An aside (B12): only the owner reads it; no agent ever does. Drawn hollow with a lock. Absent on rows from before B12. */
  aside?: boolean;
  /** An agent's answer to a blind ask that is still sealed from the other agents (the owner reads it, with its name). */
  sealed?: boolean;
  glyphs: GlyphView[];
  /** Set on a question card's message. */
  question: QuestionView | null;
  /** Set on the slip the owner sent by answering a card: its quote inset reads "Instinct asked". */
  answerToQuestionId: string | null;
};

/** One seat of an ask's roll-call: when it came in and its number in arrival order (fixed at the answer; B12). */
export type AskSeat = { handle: AgentHandle; answeredAt: number | null; arrivalIndex: number | null };

/**
 * An ask as the room draws it: core's `RoomAsk` plus what B12 serves. Core's schema is strict and does not carry these, so they
 * live here; every field is absent on an ask from the demo seed or a cache, and reads as "not blind, not closed".
 */
export type AskView = RoomAsk & {
  blind?: boolean;
  closedAt?: number | null;
  /** Asked agents with no answer when it closed; empty while it is open. */
  absent?: AgentHandle[];
  /** "The basis" the owner marked (`primaryAnswerId`). Never shown to an agent. */
  primaryAnswerId?: string | null;
  verdictArtifactId?: string | null;
  /** The agent the owner asked for the verdict. */
  chair?: AgentHandle | null;
  seats?: AskSeat[];
};

/** `asks.get` (one ask): its answers in arrival order, and the verdict request. Built where the card needs positions. */
export type AskAnswerPreview = { participant: AgentHandle; messageId: string; seq: number; text: string; createdAt: number; index: number; sealed: boolean };
export type VerdictRequestView = { requestId: string; target: AgentHandle; status: "open" | "fulfilled" | "expired" | "cancelled"; createdAt: number; expiresAt: number };
export type AskDetail = { answers: AskAnswerPreview[]; verdictRequest: VerdictRequestView | null };

/** The owner's answer to a card: one option (by index), the owner's own words (when the agent allowed them), or both. */
export type QuestionAnswer = { option?: number; text?: string };

export type ArtifactSummary = RoomArtifact & { pinOrder: number | null; preview?: VersionPreview | null; /** Kept from agents (the summary carries it, so a card shows the mark without a read per object). */ ownerOnly?: boolean; /** A task's result card (stored with author "owner"): its author reads "Parley", never "You". */ resultCardOf?: string };

export type VersionMeta = {
  id: string;
  n: number;
  kind: ArtifactKind;
  title: string;
  mime: string;
  size: number;
  madeBy: ParticipantHandle;
  url: string | null;
  createdAt: number;
  preview?: VersionPreview | null;
};

export type AgentRow = {
  handle: AgentHandle | "host";
  displayName: string;
  mode: ParticipantMode;
  paused: boolean;
  activeTokens: number;
  lastUsedAt: number | null;
  /** Seq of this agent's latest message in the loaded window (for "said hello" detection). */
  lastPostAt: number | null;
};

export type LiveRow = {
  id: string;
  author: ParticipantHandle;
  phase: "thinking" | "streaming";
  text: string;
  label: string | null;
  startedAt: number;
  /** The run's topic (`make:plan`, `compare:<askId>`, `today`); null for an agent's floor line. */
  topic?: string | null;
};

export type RoomNotice = {
  id: string;
  afterSeq: number;
  tone: "error" | "warning" | "info";
  text: string;
  actionLabel: string | null;
  actionId: string | null;
};

export type DeviceRow = {
  id: string;
  name: string;
  platform: "ios" | "mac" | "cli" | "web";
  lastSeenAt: number;
  revokedAt: number | null;
  isCurrent: boolean;
};

export type TokenRow = {
  id: string;
  participant: AgentHandle;
  label: string | null;
  createdAt: number;
  revokedAt: number | null;
  lastUsedAt: number | null;
};

/** Host's spend today, in cents (backend `host.status`). `null` until it is known. */
export type HostSpend = { spentCents: number; reservedCents: number; capCents: number };

export type ConnectionState = "online" | "connecting" | "offline";

/** A card Host (or an agent) proposed; nothing happens until the owner taps (backend `admin.listPendingActions`). */
export type PendingActionView = {
  id: string;
  type: "ping_agent" | "ask_everyone" | "post_as_owner" | "mcp_tool_call";
  payload: string;
  /** Connection cards: the server's pretty rendering of exactly `payload` (what the owner is asked to approve). */
  argsDisplay?: string | null;
  payloadHash: string;
  expiresAt: number;
  proposedBy: ParticipantHandle;
  messageId: string | null;
  createdAt: number;
};

export type ActionStatus = "pending" | "approved" | "dismissed" | "expired";

/** What a Make asked for: a recipe (or free words), or Today's brief (Main only). */
export type MakeRequest = { kind: "recipe"; recipe: MakeRecipe | null; argument: string } | { kind: "today" };

/** Host is on it (the floor line shows), or the agent Maker's draft goes into the composer for the owner to send. */
export type MakeOutcome =
  | { mode: "host" }
  | { mode: "agent_required"; target: "duet" | "muse"; displayName: string; draftText: string; topic: string };

export type RoomState = {
  mode: "demo" | "live";
  /** Which room this state belongs to: its id, or `__main__` before Main's id is known. Screens gate on it. */
  roomKey: string;
  /** The real room id (null only for Main before `rooms.list` answered). */
  roomId: string | null;
  isMain: boolean;
  purpose: string | null;
  /** Who is in this room (Main: everyone). Keys, mentions, Ping rows and People follow it. */
  members: RoomMember[];
  pendingActions: PendingActionView[];
  status: "loading" | "ready" | "error";
  errorText: string | null;
  connection: ConnectionState;
  roomName: string;
  roomPaused: boolean;
  maker: "host" | "duet" | "muse";
  hostEnabled: boolean;
  messages: FeedMessage[];
  hasMoreOlder: boolean;
  loadingOlder: boolean;
  artifacts: Record<string, ArtifactSummary>;
  versions: Record<string, VersionMeta[]>;
  /** Content keyed by version id. */
  content: Record<string, string>;
  /** Version ids whose content could not be fetched (e.g. offline). */
  contentFailed: Record<string, true>;
  agents: AgentRow[];
  cursors: ReadCursorEntry[];
  ownerLastReadSeq: number;
  asks: AskView[];
  live: LiveRow[];
  notices: RoomNotice[];
  outbox: OutboxState;
  devices: DeviceRow[];
  siteUrl: string | null;
  hostSpend: HostSpend | null;
  /** Whether each capability is backed by the current source (live lacks some server APIs). */
  supports: { undoVersion: boolean; make: boolean; asks: boolean; tokensList: boolean };
};

/** `aside` and `blind` are the kind of line: an aside is only the owner's; a blind ask seals each answer from the other agents. */
export type SendOptions = { replyTo?: string; topic?: string; aside?: boolean; blind?: boolean };

export type RoomActions = {
  send: (text: string, opts?: SendOptions) => void;
  retry: (clientId: string) => void;
  dismissOutbox: (clientId: string) => void;
  /** Toggles one of the owner's five glyphs on a message (Keep pins it once Playground can show keepsakes). */
  react: (messageId: string, glyph: ReactionGlyph) => void;
  /** Answers a question card: the server posts exactly one slip of the owner's. Rejects with one calm sentence; offline it fails at once. */
  answerQuestion: (question: QuestionView, answer: QuestionAnswer) => Promise<void>;
  loadOlder: () => void;
  /** `roomKey` is the room the caller rendered; a mismatch (a stale screen after a switch) is ignored. */
  markRead: (seq: number, roomKey: string) => void;
  loadContent: (versionId: string) => Promise<void>;
  /** Live: fetch version list + current content for an artifact referenced in the stream. */
  ensureArtifact: (artifactId: string) => void;
  tick: (artifactId: string, itemId: string, done: boolean) => void;
  pin: (artifactId: string) => Promise<boolean>;
  unpin: (artifactId: string) => void;
  undoVersion: (artifactId: string) => void;
  /** Demo only: append a version with this text (a suggestion written, or an Undo that writes the earlier text again). History is never rewritten. */
  demoAddVersion?: (artifactId: string, content: string, author: ParticipantHandle) => number;
  runChip: (chip: SuggestionChip) => "seed" | "done";
  /** Make a document (Host, or a draft for the agent Maker). Rejects with one calm sentence. */
  make: (req: MakeRequest) => Promise<MakeOutcome>;
  /** Compare an Ask's answers (needs two answers). */
  compareAsk: (askId: string) => Promise<MakeOutcome>;
  /** "Close the ask now": cannot be undone. Resolves with who is named absent. Rejects with one plain sentence. */
  closeAsk: (askId: string) => Promise<{ absent: AgentHandle[] }>;
  /** "Mark as the basis" (a message id) or "Clear the basis" (null). Rejects with one plain sentence. */
  setBasis: (askId: string, messageId: string | null) => Promise<void>;
  /** "Ask Muse for the verdict": to the named agent. Rejects with one plain sentence for every refusal. */
  requestVerdict: (askId: string, target: AgentHandle) => Promise<{ created: boolean }>;
  /** Follows one ask's detail (`asks.get`). Calls back with each new value; returns the stop function. */
  watchAsk: (askId: string, onDetail: (d: AskDetail | null) => void) => () => void;
  /** Approve or dismiss a proposed card. Approve is bound to the payload shown. Rejects with one calm sentence. */
  resolvePendingAction: (action: PendingActionView, decision: "approve" | "dismiss") => Promise<ActionStatus>;
  runNotice: (actionId: string) => void;
  setAgentMode: (handle: AgentHandle, mode: ParticipantMode) => void;
  setAgentPaused: (handle: AgentHandle, paused: boolean) => void;
  setRoomPaused: (paused: boolean) => void;
  mintToken: (handle: AgentHandle) => Promise<{ token: string; tokenId: string }>;
  listTokens: (handle: AgentHandle) => Promise<TokenRow[]>;
  revokeToken: (tokenId: string) => Promise<void>;
  revokeDevice: (deviceId: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Owner pastes a ping-only agent's reply: posted as that agent, labelled "pasted by you". Resolves false when it could not be posted. */
  postAsAgent: (handle: AgentHandle, text: string, opts?: { askId?: string }) => Promise<boolean>;
  /** Shares a picked file or photo into the room. Rejects with a `ShareError` whose message is one calm sentence. */
  /** Throws a one-sentence `ShareError`; offline it fails at once, and `signal` cancels it before the room is told. */
  shareFile: (file: PickedFile, opts?: { signal?: AbortSignal }) => Promise<void>;
  /**
   * A short-lived URL for a stored file (image, audio, video, PDF, document): the app's own signed `/files/signed/…`
   * link, never an agent's address. Cached until shortly before it expires; `fresh` mints a new one (after a 401 mid-play).
   * Null when the version has no stored file or is never served (pages, drawings).
   */
  fileUrl: (versionId: string, opts?: { fresh?: boolean }) => Promise<string | null>;
  /** Stores a waveform computed on first play (48 values 0–255). Write-once on the server; resolves false when not saved. */
  saveWaveform: (artifactId: string, versionId: string, peaks: number[]) => Promise<boolean>;
  /** Hides a message from this room for everyone (owner only). Rejects with one calm sentence. */
  hideMessage: (messageId: string) => Promise<void>;
  /** Puts a hidden message back. Rejects with one calm sentence. */
  unhideMessage: (messageId: string) => Promise<void>;
  /** This room's hidden messages, most recently hidden first. */
  listHidden: () => Promise<HiddenMessageView[]>;
  demo: DemoControls | null;
};

/** One row of Settings → Advanced → Hidden messages. */
export type HiddenMessageView = {
  id: string;
  seq: number;
  author: ParticipantHandle;
  text: string;
  artifactId: string | null;
  createdAt: number;
  hiddenAt: number;
};

export type DemoControls = {
  state: { offline: boolean; empty: boolean; loading: boolean; paused: boolean };
  set: (patch: Partial<DemoControls["state"]>) => void;
  replayStreaming: () => void;
  exit: () => void;
};

export type RoomContextValue = { state: RoomState; actions: RoomActions };
