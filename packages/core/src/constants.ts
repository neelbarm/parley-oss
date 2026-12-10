/**
 * Ownership: Shared Parley domain constants, participant metadata, limits, and quotas (`packages/core/src/constants.ts`).
 */

export const PARTICIPANT_HANDLES = [
  "owner",
  "host",
  "muse",
  "instinct",
  "dots",
  "duet",
] as const;
export type ParticipantHandle = (typeof PARTICIPANT_HANDLES)[number];

export const AGENT_HANDLES = ["muse", "instinct", "dots", "duet"] as const;
export type AgentHandle = (typeof AGENT_HANDLES)[number];

export const ROOM_MEMBER_HANDLES = [
  "muse",
  "instinct",
  "dots",
  "duet",
  "host",
] as const;
export type RoomMemberHandle = (typeof ROOM_MEMBER_HANDLES)[number];

export const MAKER_OPTIONS = ["host", "duet", "muse"] as const;
export type MakerOption = (typeof MAKER_OPTIONS)[number];

export const PARTICIPANT_MODES = ["connected", "ping", "paste"] as const;
export type ParticipantMode = (typeof PARTICIPANT_MODES)[number];

export const TOKEN_SCOPES = [
  "chat:read",
  "chat:post",
  "artifacts:write",
  // Schema v2: granted per agent, never by default.
  "artifacts:read",
  "objects:write",
  "today:write",
] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];

/**
 * Scopes a new token gets when the owner names none. Never widened with the v2 scopes: those are
 * granted per agent by the owner.
 */
export const DEFAULT_TOKEN_SCOPES: readonly TokenScope[] = ["chat:read", "chat:post", "artifacts:write"];

export const ALL_ARTIFACT_KINDS = [
  "blocks",
  "markdown",
  "html",
  "app",
  "svg",
  "csv",
  "json",
  "code",
  "image",
  "pdf",
  "office",
  "link",
  "audio",
  "video",
] as const;
export type AllArtifactKind = (typeof ALL_ARTIFACT_KINDS)[number];

/**
 * Live kinds: maps, boards and lists. Known to parsers so a client never
 * throws on them; the backend does not create them yet (no behaviour behind these names).
 */
export const LIVE_ARTIFACT_KINDS = ["map", "board", "list"] as const;
export type LiveArtifactKind = (typeof LIVE_ARTIFACT_KINDS)[number];

/** Every kind a client may meet: stored kinds plus live kinds. */
export const KNOWN_ARTIFACT_KINDS = [...ALL_ARTIFACT_KINDS, ...LIVE_ARTIFACT_KINDS] as const;
export type KnownArtifactKind = (typeof KNOWN_ARTIFACT_KINDS)[number];

/** What a client draws for a kind it does not know: a plain file card. */
export type ArtifactCardKind = KnownArtifactKind | "file";

const KNOWN_ARTIFACT_KIND_SET: ReadonlySet<string> = new Set(KNOWN_ARTIFACT_KINDS);

/** True for a stored or live kind this build knows about. */
export function isKnownArtifactKind(kind: unknown): kind is KnownArtifactKind {
  return typeof kind === "string" && KNOWN_ARTIFACT_KIND_SET.has(kind);
}

/** True for `map`, `board` or `list`. */
export function isLiveArtifactKind(kind: unknown): kind is LiveArtifactKind {
  return kind === "map" || kind === "board" || kind === "list";
}

/** Maps any string from a server to a kind the client can draw; unknown becomes `file`. */
export function normalizeArtifactKind(kind: unknown): ArtifactCardKind {
  return isKnownArtifactKind(kind) ? kind : "file";
}

/** Who an artifact lets agents change directly; absent means `open`. */
export const ARTIFACT_POLICIES = ["open", "propose_only"] as const;
export type ArtifactPolicy = (typeof ARTIFACT_POLICIES)[number];

/**
 * Per-member reply mode. `after_owner` is today's rule and the default
 * when a member has no `roomMembers` row; `mentioned` posts only when @mentioned; `muted` reads only.
 */
export const REPLY_MODES = ["mentioned", "after_owner", "muted"] as const;
export type ReplyMode = (typeof REPLY_MODES)[number];
export const DEFAULT_REPLY_MODE: ReplyMode = "after_owner";

export const QUESTION_STATUSES = ["open", "answered", "expired", "withdrawn"] as const;
export type QuestionStatus = (typeof QUESTION_STATUSES)[number];

export const PROPOSAL_KINDS = ["ops", "content"] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];
export const PROPOSAL_STATUSES = [
  "open",
  "accepted",
  "partly",
  "rejected",
  "stale",
  "withdrawn",
  "expired",
] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

export const REQUEST_KINDS = ["expand", "critique", "council", "verdict", "extract_due"] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];
export const REQUEST_STATUSES = ["open", "fulfilled", "expired", "cancelled"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const DUE_ITEM_KINDS = ["todo", "deadline", "event"] as const;
export type DueItemKind = (typeof DUE_ITEM_KINDS)[number];
export const DUE_ITEM_STATUSES = ["suggested", "open", "done", "dismissed"] as const;
export type DueItemStatus = (typeof DUE_ITEM_STATUSES)[number];

export const DESK_KEYS = ["growth", "news", "jobs"] as const;
export type DeskKey = (typeof DESK_KEYS)[number];

export const JOB_LISTING_STATES = ["new", "kept", "dismissed"] as const;
export type JobListingState = (typeof JOB_LISTING_STATES)[number];

/** Length and count caps for the v2 tables. Enforced by the mutations that write them. */
export const SCHEMA_V2_LIMITS = {
  roomGuidanceChars: 1000,
  memberRoleChars: 40,
  reactionNoteChars: 140,
  lastChangeSummaryChars: 160,
  ledeChars: 240,
  thumbBytes: 24 * 1024,
  questionTextChars: 280,
  questionOptionsMin: 2,
  questionOptionsMax: 4,
  questionOptionChars: 40,
  liveChangeSummaryChars: 160,
  opsJsonBytes: 16 * 1024,
  proposalNoteChars: 280,
  requestNoteChars: 280,
  dueItemTextChars: 160,
  dueItemNoteChars: 120,
  deskPayloadBytes: 8 * 1024,
  deskPostsKept: 14,
  jobFitChars: 160,
  agentReadGapsKept: 8,
  agentStateWriteIntervalMs: 30_000,
} as const;

export const INLINE_ARTIFACT_KINDS = [
  "markdown",
  "blocks",
  "code",
  "json",
  "csv",
] as const;
export type InlineArtifactKind = (typeof INLINE_ARTIFACT_KINDS)[number];

export const VIA_VALUES = [
  "app",
  "mcp",
  "rest",
  "paste",
  "host",
  "cli",
] as const;
export type MessageVia = (typeof VIA_VALUES)[number];

export const MESSAGE_STATUS_VALUES = [
  "pending",
  "sent",
  "failed",
  "thinking",
  "streaming",
  "done",
  "resting",
] as const;
export type MessageStatus = (typeof MESSAGE_STATUS_VALUES)[number];

export const PRESENCE_STATES = [
  "idle",
  "thinking",
  "streaming",
  "done",
  "resting",
] as const;
export type PresenceState = (typeof PRESENCE_STATES)[number];

export const HOST_MODELS = ["claude-sonnet-5-5", "claude-haiku-5-5"] as const;
export type HostModel = (typeof HOST_MODELS)[number];
export const DEFAULT_HOST_MODEL: HostModel = "claude-sonnet-5-5";

export const MAKE_KINDS = ["todo", "compare", "memo", "plan", "draft"] as const;
export type MakeKind = (typeof MAKE_KINDS)[number];

export const ACTION_TYPES = [
  "ping_agent",
  "ask_everyone",
  "post_as_owner",
  "mcp_tool_call",
] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export const ACTION_STATUSES = [
  "pending",
  "approved",
  "dismissed",
  "expired",
] as const;
export type ActionStatus = (typeof ACTION_STATUSES)[number];

export const DEVICE_PLATFORMS = ["ios", "mac", "cli", "web"] as const;
export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number];

export const MAX_MESSAGE_CHARS = 4000;
export const MAX_ARTIFACT_TITLE_CHARS = 200;
export const MAX_ARTIFACT_BYTES = 200 * 1024; // 200 KB inline cap
export const MAX_DOCUMENT_STORAGE_BYTES = 1024 * 1024; // 1 MiB
export const MAX_REQUEST_BYTES = 256 * 1024; // 256 KB HTTP body cap
export const MAX_READ_LIMIT = 50;
export const MAX_IDEMPOTENCY_KEY_CHARS = 128;
export const MAX_CLIENT_ID_CHARS = 128;
export const MAX_REPLY_TO_CHARS = 128;
export const MAX_ARTIFACT_ID_CHARS = 128;
export const MAX_TOPIC_CHARS = 80;
export const MAX_EMOJI_CHARS = 32;
export const MAX_DEVICE_NAME_CHARS = 80;
export const MAX_SETUP_CODE_CHARS = 256;
export const MAX_TOKEN_LABEL_CHARS = 80;
export const MAX_ARTIFACT_VERSIONS_KEPT = 10;
export const MAX_PINS = 4;
export const MESSAGE_GROUP_WINDOW_MS = 3 * 60 * 1000;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB per file (every kind except audio/video)
export const MAX_AUDIO_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB per audio file
export const MAX_VIDEO_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB per video file
/** Largest single upload of any kind (the per-kind cap is applied after sniffing). */
export const MAX_ANY_UPLOAD_BYTES = MAX_VIDEO_UPLOAD_BYTES;
/** Number of peaks stored for an audio waveform preview (each 0-255). */
export const WAVEFORM_PEAK_COUNT = 48;
export const MAX_ACCOUNT_STORAGE_BYTES = 500 * 1024 * 1024; // 500 MB account-wide total
export const MAX_ROOM_STORAGE_BYTES = MAX_ACCOUNT_STORAGE_BYTES; // backwards-compat alias
export const MAX_ACTIVE_ROOMS = 20;
export const MAX_ROOM_NAME_CHARS = 40;
export const MAX_ROOM_PURPOSE_CHARS = 280;
export const MAX_ROOM_SLUG_CHARS = 80;
export const UNREAD_CAP = 99;
export const UPLOAD_URL_TTL_MS = 15 * 60 * 1000; // 15 min
/**
 * A finalize that STARTED before the upload URL expired may still commit this long after expiry
 * (slow Node inspections of 50 MB media); the expiry cron also waits this long before deleting.
 */
export const UPLOAD_FINALIZE_GRACE_MS = 10 * 60 * 1000;
export const PRESENCE_THINKING_TTL_MS = 2 * 60 * 1000; // 2 min
export const MAX_EXPO_PUSH_TOKEN_CHARS = 256;

export const RATE_LIMITS = {
  readPerMin: 30,
  // Audit #3: reads per agent per New York day, across rooms (1M function calls a month on the
  // free plan; each agent read costs 2: the HTTP action and its mutation).
  readPerDay: 3000,
  postPerMin: 4,
  postPerHour: 40,
  artifactPerHour: 6,
  postCooldownMs: 20_000,
} as const;

export const PAIRING_RATE_LIMIT = {
  // Global ceiling (not per-caller): enough headroom that a stranger's few bad guesses
  // cannot lock the owner out, while still capping brute force at 50 guesses/hour.
  maxFailedPerWindow: 50,
  maxTotalPerWindow: 100,
  windowMs: 60 * 60 * 1000,
  setupCodeTtlMs: 24 * 60 * 60 * 1000,
} as const;

/** Pending owner actions expire after this long unless an explicit `expiresAt` is stored. */
export const PENDING_ACTION_TTL_MS = 24 * 60 * 60 * 1000;

export const LOOP_LIMITS = {
  maxAgentHop: 3,
  maxConsecutiveAgentPosts: 4,
} as const;

/**
 * QUIET: an asked agent with no answer this long after an open Ask everyone (plain or blind) was created is "quiet". The roll-call
 * says so in one line and offers Ping and Close without it. Both apps read this one constant.
 */
export const ASK_QUIET_AFTER_MS = 15 * 60 * 1000;
/** QUIET: an open ask this old (or seven calendar days back) no longer says who is quiet; its close action still names them. */
export const ASK_QUIET_STALE_MS = 7 * 24 * 60 * 60 * 1000;
export const DEFAULT_HOST_DAILY_CAP_CENTS = 200;
/**
 * Host has no end date by default: it keeps running, limited by its daily cap. A deployment can set one with the
 * Convex env var `HOST_ENDS_AT`, read on the server (`parseHostEndsAt` in `hostEngine.ts`). Clients get the value
 * from `admin.getSettings` and `host.status` as `hostEndsAt: number | null`.
 */
export const DEFAULT_HOST_ENDS_AT: number | null = null;
export const HOST_MAX_TOOL_LOOPS = 6;
/**
 * Audit #9: no new model call starts after this long in one run (6 loops of up to 2 x 90 s could
 * pass Convex's 10-minute action limit). The last call can still take about 3 minutes.
 */
export const HOST_RUN_DEADLINE_MS = 6 * 60 * 1000;
/** Audit #9: a run still thinking or streaming this long after it was queued is reaped. */
export const HOST_REAPER_DELAY_MS = 12 * 60 * 1000;
/**
 * Audit #4: Host's streamed text is written to its message at most every 400 characters or 500 ms
 * (each write re-runs the feed on every device).
 */
export const HOST_STREAM_FLUSH_CHARS = 400;
export const HOST_STREAM_FLUSH_MS = 500;
export const HOST_MAX_OUTPUT_TOKENS = 2000;
export const HOST_MAX_TURN_CHARS = 120_000;
export const HOST_GET_ARTIFACT_MAX_CHARS = 16_000;
export const HOST_MAX_GET_ARTIFACT_CALLS_PER_RESPONSE = 3;
export const HOST_MAX_PROPOSE_ACTION_PER_TURN = 2;
/** Audit #23: create_artifact + update_artifact calls allowed in one Host turn. */
export const HOST_MAX_ARTIFACT_WRITES_PER_TURN = 3;
export const HOST_RESERVE_CHARS_PER_TOKEN = 3;
export const HOST_RESERVE_MIN_TOOL_SCHEMA_TOKENS = 1000;
export const HOST_RESERVE_FIXED_OVERHEAD_TOKENS = 500;
/**
 * Conservative safety multiplier applied ONLY to pre-call budget reservations (not settlement)
 * to absorb Anthropic tokenizer variance, system framing, and adaptive thinking output variance.
 */
export const HOST_RESERVE_SAFETY_MULTIPLIER = 1.5;
export const SIGNED_FILE_TOKEN_TTL_MS = 5 * 60 * 1000; // 5 min max (every kind except audio/video)
/** Audio/video players cannot swap URLs mid-playback or seek, so their signed URLs last longer. */
export const SIGNED_MEDIA_TOKEN_TTL_MS = 60 * 60 * 1000;

/** Signed-URL lifetime for an artifact kind: 60 min for audio/video, 5 min for everything else. */
export function signedFileTtlMs(kind: string): number {
  return kind === "audio" || kind === "video" ? SIGNED_MEDIA_TOKEN_TTL_MS : SIGNED_FILE_TOKEN_TTL_MS;
}

/**
 * Published Anthropic Sonnet 5.5 ($2/$10) and Haiku 5.5 ($0.10/$0.50) token pricing in USD cents per 1M tokens.
 * Settlement uses these exact prices; pre-call reservations apply conservative buffers in `estimateHostTurnReserveCents`.
 */
export const HOST_MODEL_PRICING_CENTS_PER_1M: Record<
  HostModel,
  { readonly inputCentsPer1M: number; readonly outputCentsPer1M: number }
> = {
  "claude-sonnet-5-5": {
    inputCentsPer1M: 200, // $2.00 / 1M input tokens
    outputCentsPer1M: 1000, // $10.00 / 1M output tokens
  },
  "claude-haiku-5-5": {
    inputCentsPer1M: 10, // $0.10 / 1M input tokens
    outputCentsPer1M: 50, // $0.50 / 1M output tokens
  },
};

export type ParticipantDefaults = {
  readonly handle: ParticipantHandle;
  readonly kind: "owner" | "agent" | "host";
  readonly displayName: string;
  readonly initial: string;
  readonly accent: string;
  readonly mode: ParticipantMode;
};

export const PARTICIPANT_DEFAULTS: Record<ParticipantHandle, ParticipantDefaults> = {
  owner: {
    handle: "owner",
    kind: "owner",
    displayName: "Owner",
    initial: "Y",
    accent: "#D89B56",
    mode: "connected",
  },
  host: {
    handle: "host",
    kind: "host",
    displayName: "Host",
    initial: "H",
    accent: "#9BB968",
    mode: "connected",
  },
  duet: {
    handle: "duet",
    kind: "agent",
    displayName: "Duet",
    initial: "D",
    accent: "#DF8264",
    mode: "connected",
  },
  muse: {
    handle: "muse",
    kind: "agent",
    displayName: "Muse",
    initial: "M",
    accent: "#68B994",
    mode: "connected",
  },
  instinct: {
    handle: "instinct",
    kind: "agent",
    displayName: "Instinct",
    initial: "I",
    accent: "#DAA64C",
    mode: "connected",
  },
  dots: {
    handle: "dots",
    kind: "agent",
    displayName: "Dots",
    initial: "•",
    accent: "#6BAED0",
    mode: "ping",
  },
};

/** Nominal MIME per kind. Live kinds keep their content in `liveDocs`, never in file storage. */
export const ARTIFACT_MIME_BY_KIND: Record<KnownArtifactKind, string> = {
  blocks: "application/vnd.parley.blocks+json; charset=utf-8",
  markdown: "text/markdown; charset=utf-8",
  code: "text/plain; charset=utf-8",
  json: "application/json; charset=utf-8",
  csv: "text/csv; charset=utf-8",
  html: "text/html; charset=utf-8",
  app: "text/html; charset=utf-8",
  svg: "image/svg+xml; charset=utf-8",
  image: "application/octet-stream",
  pdf: "application/pdf",
  office: "application/octet-stream",
  link: "text/uri-list; charset=utf-8",
  audio: "application/octet-stream",
  video: "application/octet-stream",
  map: "application/vnd.parley.live+json; charset=utf-8",
  board: "application/vnd.parley.live+json; charset=utf-8",
  list: "application/vnd.parley.live+json; charset=utf-8",
};

/**
 * Tasks. Defaults, the ranges the owner can set and the hard ceilings in code.
 * A pair is one ordered pair A to B (hand-offs and mentions together) without the owner's action between:
 * three each way, so two members trading the work are paid six hand-offs and the seventh turn lands
 * without its hand-off.
 */
export const TASK_LIMITS = {
  membersMin: 2,
  membersMax: 5,
  goalChars: 1000,
  titleChars: 80,
  roleChars: 40,
  stepsMax: 12,
  stepsAddedPerTurn: 6,
  stepUpdatesPerTurn: 4,
  stepTextChars: 160,
  noteChars: 280,
  messageChars: 4000,
  logTextChars: 280,
  attachedMax: 6,
  turnsDefault: 24,
  turnsMin: 8,
  turnsCeiling: 60,
  writesDefault: 12,
  writesMin: 4,
  writesCeiling: 30,
  perAgentDefault: 10,
  perAgentCeiling: 20,
  checkpointDefault: 8,
  checkpointMin: 4,
  checkpointMax: 24,
  pairPerDirection: 3,
  paceMs: 10_000,
  agentCooldownMs: 20_000,
  deadlineDefaultMs: 24 * 60 * 60 * 1000,
  deadlineMinMs: 60 * 60 * 1000,
  deadlineCeilingMs: 7 * 24 * 60 * 60 * 1000,
  extendTurns: 12,
  extendWrites: 6,
  extendDeadlineMs: 24 * 60 * 60 * 1000,
  runningTasksMax: 3,
  dailyTurnsTotal: 120,
  dailyTurnsPerAgent: 40,
  refusalsPerTicket: 3,
  /** Retry-later refusals logged per ticket within one pace period; past it they are silent (review C2). */
  refusalsLoggedPerWindow: 5,
  briefBytes: 16 * 1024,
  briefExcerptBytes: 4 * 1024,
  briefExcerptsMax: 2,
  briefRecentTurns: 12,
  resultBytes: 50 * 1024,
  artifactBytes: 50 * 1024,
  foldedLogBytes: 8 * 1024,
  councilPhaseMs: 2 * 60 * 60 * 1000,
  idempotencyKeyChars: 128,
  /** FINISH: the owner's finish line ("Done when"): at most 5 lines, each 1 to 140 characters. */
  doneWhenMax: 5,
  doneWhenChars: 140,
  /** FINISH: an agent's note on one check of the finish line (untrusted text). */
  checkNoteChars: 200,
} as const;
