/**
 * Ownership: Pure view-models for Artifact cards, Viewer security states, and Ask-everyone roll-calls (`packages/core/src/viewModels.ts`).
 */

import { AGENT_SETUP } from "./agentSetup";
import {
  ASK_QUIET_AFTER_MS,
  ASK_QUIET_STALE_MS,
  PARTICIPANT_DEFAULTS,
  type AgentHandle,
  type ArtifactCardKind,
  type KnownArtifactKind,
  type ParticipantHandle,
  normalizeArtifactKind,
} from "./constants";
import { COPY } from "./copy";
import { blocksArtifactSchema, type ArtifactVersionMeta, type BlocksArtifact, type RoomArtifact, type RoomAsk, type RoomMessage } from "./schemas";

export type ArtifactIconName =
  | "file-text"
  | "check-square"
  | "table"
  | "code-2"
  | "globe"
  | "link-2"
  | "image"
  | "file";

export type ArtifactSecurityState =
  | { mode: "native" }
  | { mode: "sandboxed_static"; banner: string; allowRun: false }
  | { mode: "sandboxed_app"; banner: string; allowRun: true; runLabel: string }
  | { mode: "external_link"; host: string; url: string };

export type ArtifactCardViewModel = {
  id: string;
  title: string;
  kind: ArtifactCardKind;
  icon: ArtifactIconName;
  versionLabel: string;
  versionNumber: number;
  authorHandle: ParticipantHandle;
  authorLabel: string;
  attributionLabel: string;
  filedByYou: boolean;
  isPinned: boolean;
  canUndo: boolean;
  checklistProgress: { done: number; total: number } | null;
  security: ArtifactSecurityState;
  hasControlChars: boolean;
};

/** Live kinds (map, board, list) are drawn by their own sheets; until then they take the file icon. */
function resolveArtifactIcon(
  kind: KnownArtifactKind | "file",
  parsedBlocks: BlocksArtifact | null,
): ArtifactIconName {
  if (kind === "blocks" && parsedBlocks) {
    if (parsedBlocks.blocks.some((b) => b.type === "checklist")) {
      return "check-square";
    }
    if (parsedBlocks.blocks.some((b) => b.type === "table")) {
      return "table";
    }
    return "file-text";
  }
  switch (kind) {
    case "markdown":
    case "blocks":
      return "file-text";
    case "code":
    case "json":
    case "csv":
      return "code-2";
    case "html":
    case "app":
    case "svg":
      return "globe";
    case "link":
      return "link-2";
    case "image":
      return "image";
    case "pdf":
    case "office":
    case "audio":
    case "video":
    case "map":
    case "board":
    case "list":
      return "file";
    default:
      // Unknown kinds from a newer server render as a plain file card, never a crash.
      return "file";
  }
}

export function extractChecklistProgress(
  blocksContent: string | undefined,
  ticks: Record<string, boolean> | undefined,
): { done: number; total: number } | null {
  if (!blocksContent) return null;
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(blocksContent);
  } catch {
    return null;
  }
  const parsed = blocksArtifactSchema.safeParse(parsedJson);
  if (!parsed.success) return null;

  let total = 0;
  let done = 0;
  for (const block of parsed.data.blocks) {
    if (block.type === "checklist") {
      for (const item of block.items) {
        total += 1;
        const isDone = ticks && item.id in ticks ? Boolean(ticks[item.id]) : Boolean(item.done);
        if (isDone) done += 1;
      }
    }
  }
  return total > 0 ? { done, total } : null;
}

/** Builds a presentation view-model for an Artifact card and viewer header. */
export function buildArtifactCardViewModel(input: {
  artifact: RoomArtifact;
  latestVersion?: ArtifactVersionMeta | null;
  blocksJsonText?: string;
  isPinned: boolean;
}): ArtifactCardViewModel {
  const { artifact, latestVersion, blocksJsonText, isPinned } = input;
  // A kind from a newer server (or anything unknown at runtime) draws as a plain file card.
  const cardKind = normalizeArtifactKind(artifact.kind);

  let parsedBlocks: BlocksArtifact | null = null;
  if (artifact.kind === "blocks" && blocksJsonText) {
    try {
      const res = blocksArtifactSchema.safeParse(JSON.parse(blocksJsonText));
      if (res.success) parsedBlocks = res.data;
    } catch {
      parsedBlocks = null;
    }
  }

  const authorName = PARTICIPANT_DEFAULTS[artifact.author].displayName;
  const filedByYou = artifact.filedBy === "owner";
  const attributionLabel =
    artifact.author === "host"
      ? COPY.attribution.madeByHost
      : filedByYou
        ? `${authorName} · ${COPY.attribution.filedByYou}`
        : authorName;

  let security: ArtifactSecurityState = { mode: "native" };
  if (artifact.kind === "html" || artifact.kind === "svg") {
    security = {
      mode: "sandboxed_static",
      banner: COPY.status.sandboxedBanner,
      allowRun: false,
    };
  } else if (artifact.kind === "app") {
    security = {
      mode: "sandboxed_app",
      banner: COPY.status.sandboxedBanner,
      allowRun: true,
      runLabel: COPY.status.runScripts,
    };
  } else if (artifact.kind === "link") {
    const rawUrl = latestVersion?.url ?? "";
    let host: string;
    try {
      host = new URL(rawUrl).host;
    } catch {
      host = "";
    }
    security = {
      mode: "external_link",
      host,
      url: rawUrl,
    };
  }

  return {
    id: artifact.id,
    title: artifact.title,
    kind: cardKind,
    icon: resolveArtifactIcon(cardKind, parsedBlocks),
    versionLabel: `v${artifact.currentVersion}`,
    versionNumber: artifact.currentVersion,
    authorHandle: artifact.author,
    authorLabel: authorName,
    attributionLabel,
    filedByYou,
    isPinned,
    canUndo: artifact.currentVersion > 1,
    checklistProgress: extractChecklistProgress(blocksJsonText, artifact.ticks),
    security,
    hasControlChars: Boolean(
      artifact.hasControlChars || latestVersion?.hasControlChars,
    ),
  };
}

export type AskCellStatus = "pending_ping" | "thinking" | "answered";

export type AskRollCallCell = {
  handle: AgentHandle;
  displayName: string;
  status: AskCellStatus;
  answerMessageId: string | null;
  answerSeq: number | null;
  statusLabel: string;
};

export type AskRollCallViewModel = {
  askId: string;
  question: string;
  cells: readonly AskRollCallCell[];
  answeredCount: number;
  canCompare: boolean;
  compareArtifactId: string | null;
  /** QUIET: seats with no answer `ASK_QUIET_AFTER_MS` after the ask, in roll-call order. Empty when closed, all in, or no `now`. */
  quiet: readonly AskQuietSeat[];
};

/** QUIET: one asked agent that has not answered, for how many whole minutes, and since when (the ask's creation). */
export type AskQuietSeat = { handle: AgentHandle; minutes: number; since: number };

/**
 * QUIET: the seats of an open ask (plain or blind) that have not answered `ASK_QUIET_AFTER_MS` after it was created, in roll-call
 * order. Every unanswered seat goes quiet at the same moment, since the clock starts at the ask. Empty with no `now`.
 */
export function askQuietSeats(
  ask: Pick<RoomAsk, "targets" | "answers" | "createdAt"> & { closedAt?: number | null },
  now: number | undefined,
): AskQuietSeat[] {
  if (now === undefined || ask.closedAt != null) return [];
  const elapsed = now - ask.createdAt;
  if (elapsed < ASK_QUIET_AFTER_MS) return [];
  const minutes = Math.floor(elapsed / 60_000);
  return ask.targets.filter((h) => !ask.answers[h]).map((handle) => ({ handle, minutes, since: ask.createdAt }));
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** Calendar days between two instants in local time (0 = the same day), as the room's own clock text counts them. */
function calendarDaysBetween(from: number, to: number): number {
  const startOf = (t: number) => {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  };
  return Math.round((startOf(to) - startOf(from)) / 86_400_000);
}

function quietClock(quiet: readonly AskQuietSeat[]): { since: number; now: number; minutes: number } {
  const first = quiet[0]!;
  const minutes = Math.max(...quiet.map((q) => q.minutes));
  return { since: first.since, minutes, now: first.since + minutes * 60_000 };
}

/**
 * QUIET: whether an ask is too old for the quiet line: a week or more, or seven calendar days back (where a weekday would read as
 * today's). The line and its Ping are left out; the close action stays and still names who will be absent.
 */
export function askQuietStale(quiet: readonly AskQuietSeat[]): boolean {
  if (quiet.length === 0) return false;
  const { since, now, minutes } = quietClock(quiet);
  return minutes * 60_000 >= ASK_QUIET_STALE_MS || calendarDaysBetween(since, now) >= 7;
}

/** "in 18 min", "in 14 hr", "since yesterday", "since Monday": how long a quiet seat has been quiet, never hundreds of minutes. */
function askQuietSpan(quiet: readonly AskQuietSeat[]): string {
  const { since, now, minutes } = quietClock(quiet);
  if (minutes < 60) return `in ${minutes} min`;
  if (minutes < 24 * 60) return `in ${Math.floor(minutes / 60)} hr`;
  if (calendarDaysBetween(since, now) <= 1) return "since yesterday";
  return `since ${WEEKDAYS[new Date(since).getDay()]}`;
}

function quietNames(quiet: readonly AskQuietSeat[]): string {
  // Roster names only (`PARTICIPANT_DEFAULTS`): nothing an agent wrote reaches these words.
  const names = quiet.map((q) => PARTICIPANT_DEFAULTS[q.handle].displayName);
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * "Instinct hasn't answered in 18 min." / "Instinct and Dots haven't answered since Monday." Null when nothing is quiet, and on an ask a
 * week old (`askQuietStale`), which keeps only its close action.
 */
export function askQuietSentence(quiet: readonly AskQuietSeat[]): string | null {
  if (quiet.length === 0 || askQuietStale(quiet)) return null;
  return `${quietNames(quiet)} ${quiet.length === 1 ? "hasn't" : "haven't"} answered ${askQuietSpan(quiet)}.`;
}

/** "Close without Instinct and Dots": the one close action on a quiet ask. It names who will be absent. Null when nothing is quiet. */
export function askQuietCloseLabel(quiet: readonly AskQuietSeat[]): string | null {
  return quiet.length === 0 ? null : `Close without ${quietNames(quiet)}`;
}

/**
 * Whether Parley's Ping (copy the fixed line, open Messages, or ChatGPT for Dots) lands where this agent lives: Instinct is reached in
 * Messages (`AGENT_SETUP.openUrl` is `sms:`), Dots in ChatGPT (ping-only). A connected Duet or Muse is not in Messages, so a quiet one
 * gets no Ping. A seat already in Ping mode in the room keeps the card's own Ping control.
 */
export function askQuietPingReaches(handle: AgentHandle): boolean {
  const setup = AGENT_SETUP[handle];
  return setup.pingOnly || setup.openUrl === "sms:";
}

/** Builds the Ask-everyone roll-call card view-model from an Ask and room messages. */
export function buildAskRollCallViewModel(input: {
  ask: RoomAsk & { closedAt?: number | null };
  messages: readonly Pick<RoomMessage, "id" | "seq">[];
  thinkingAgents?: readonly AgentHandle[];
  /** QUIET: the client's clock. Without it the quiet list is empty. */
  now?: number;
}): AskRollCallViewModel {
  const msgSeqById = new Map<string, number>();
  for (const m of input.messages) {
    msgSeqById.set(m.id, m.seq);
  }
  const thinkingSet = new Set(input.thinkingAgents ?? []);

  let answeredCount = 0;
  const cells: AskRollCallCell[] = input.ask.targets.map((handle) => {
    const displayName = PARTICIPANT_DEFAULTS[handle].displayName;
    const answerMsgId = input.ask.answers[handle] ?? null;
    if (answerMsgId) {
      answeredCount += 1;
      const answerSeq = msgSeqById.get(answerMsgId) ?? null;
      return {
        handle,
        displayName,
        status: "answered",
        answerMessageId: answerMsgId,
        answerSeq,
        statusLabel: answerSeq !== null ? `Answered (#${answerSeq})` : "Answered",
      };
    }
    if (thinkingSet.has(handle)) {
      return {
        handle,
        displayName,
        status: "thinking",
        answerMessageId: null,
        answerSeq: null,
        statusLabel: "Thinking…",
      };
    }
    return {
      handle,
      displayName,
      status: "pending_ping",
      answerMessageId: null,
      answerSeq: null,
      statusLabel: "Pending Ping",
    };
  });

  return {
    askId: input.ask.id,
    question: input.ask.question,
    cells,
    answeredCount,
    canCompare: answeredCount >= 2 && !input.ask.compareArtifactId,
    compareArtifactId: input.ask.compareArtifactId ?? null,
    quiet: askQuietSeats(input.ask, input.now),
  };
}

/** Returns honest provenance label for a room message (e.g. `"pasted by you"` for paste-mode agents). */
export function getMessageAttributionLabel(
  msg: Pick<RoomMessage, "author" | "via">,
): string | null {
  if (msg.via === "paste" && msg.author !== "owner") {
    return COPY.attribution.pastedByYou;
  }
  if (msg.author === "host") {
    return COPY.attribution.madeByHost;
  }
  return null;
}
