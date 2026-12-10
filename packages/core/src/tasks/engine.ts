/**
 * Ownership: The engine adapter's pure half (`packages/core/src/tasks/engine.ts`).
 * Runner seats (a runner acts as its agent's seat), the job limits, the
 * room brief a `room_reply` job carries (16 KB, untrusted marks, plain messages only), the one prompt a
 * job hands the CLI on stdin, the one result schema every job answers with (the relay schema), the
 * parse of that result, the refused-result reducer, the error scrub, and the queue sentence. Convex
 * (`convex/runner.ts`, `convex/runnerQueue.ts`) loads and writes; nothing here reads a clock.
 */

import { UNTRUSTED_DATA_NOTICE, RUNNER_COPY } from "../copy";
import type { TaskBrief } from "./brief";
import { taskRelayResultSchema, TASK_RELAY_JSON_SCHEMA } from "./schema";
import type { TaskLogEntry, TaskRelayResult, TaskState, TaskTicket } from "./schema";
import { taskFill } from "./sentences";
import { taskClip, taskUtf8Bytes } from "./text";

/** Where a turn is produced. Only `local` (the Mac runner) exists today. */
export type EngineId = "local" | "gemini" | "host";

/** The CLIs a runner may start, a closed set fixed in Rust (TR1). TS0: only Claude Code passed. */
export const RUNNER_CLIS = ["claude"] as const;
export type RunnerCli = (typeof RUNNER_CLIS)[number];

/**
 * A runner acts as its agent's seat (owner ruling 2026-12-09): the Claude Code runner is `duet`, the
 * same participant, room membership and task membership. It is data, so another CLI later is one row.
 */
export type RunnerSeat = { participant: string; cli: RunnerCli };
export const RUNNER_SEATS_DEFAULT: readonly RunnerSeat[] = [{ participant: "duet", cli: "claude" }];

export type RunnerJobKind = "task_turn" | "room_reply";

export const RUNNER_LIMITS = {
  /** A claim's lease; TR1 kills the CLI at 4 minutes. */
  leaseMs: 4 * 60 * 1000,
  /** A heartbeat extends the lease, never past this long after the claim. */
  leaseCeilingMs: 8 * 60 * 1000,
  /** A lost run (no result at all) is requeued once, then the job fails. */
  maxAttempts: 2,
  /** A `room_reply` job expires 30 minutes after it was queued (a late answer is worse than none). */
  roomReplyTtlMs: 30 * 60 * 1000,
  /** Runs per seat per New York day: the default and the code ceiling. */
  dailyRunsDefault: 30,
  dailyRunsCeiling: 60,
  /**
   * The runner device counts as "seen recently" for the stall timer within this span. TR1
   * beats every `idleBeatMs` while idle, so two missed beats and a margin.
   */
  seenRecentlyMs: 11 * 60 * 1000,
  idleBeatMs: 5 * 60 * 1000,
  /** The runner device's last-seen doc is written at most once a minute. */
  seenWriteThrottleMs: 60 * 1000,
  /** A result refused only for pace or cooldown is re-applied once on a timer (never a second run). */
  reapplyMax: 1,
  /** The room brief: bytes of JSON, messages, characters per message. */
  roomBriefBytes: 16_384,
  roomBriefMessages: 20,
  /** The CLI's whole stdout is capped at 256 KB by TR1; the structured result itself at this. */
  outputMaxChars: 128 * 1024,
  /** `runnerJobs.error`: a fixed code plus at most this many characters, token-shaped runs removed. */
  errorChars: 200,
} as const;

/**
 * The fixed system prompt every run gets (`--system-prompt`), the same for every job and every seat.
 * TR1 pastes it into Rust verbatim; no secret, token or key is ever in it.
 */
export const RUNNER_PERSONA = RUNNER_COPY.persona;

/** The one result schema for both job kinds (TR1's argv is fixed): the relay schema. */
export const RUNNER_RESULT_JSON_SCHEMA = TASK_RELAY_JSON_SCHEMA;

// ---------------------------------------------------------------------------------------------
// The room brief (a `room_reply` job): plain messages, the owner's words marked human, agents' untrusted
// ---------------------------------------------------------------------------------------------

export type RunnerRoomMessage = {
  seq: number;
  author: string;
  author_type: "human" | "agent";
  text: string;
  reply_to_seq?: number;
};

export type RunnerRoomText = { text: string; author: string; author_type: "human" | "agent"; untrusted?: true };

export type RunnerRoomBriefMessage = {
  seq: number;
  author: string;
  name: string;
  author_type: "human" | "agent";
  text: string;
  untrusted?: true;
  reply_to_seq?: number;
};

export type RunnerRoomBrief = {
  untrusted_data_notice: string;
  you: { handle: string; name: string };
  room: { slug: string; name: string; purpose: RunnerRoomText | null; guidance: RunnerRoomText | null };
  /** The message that woke you (an @mention or Ask everyone); your reply answers it. */
  reply_to_seq: number;
  /** The room's latest visible messages, oldest first, ending at or after the one that woke you. */
  messages: RunnerRoomBriefMessage[];
  rules_in_words: readonly string[];
};

export type RunnerRoomBriefInput = {
  room: { slug: string; name: string; purpose: string | null; guidance: string | null };
  reader: string;
  names: Readonly<Record<string, string>>;
  messages: readonly RunnerRoomMessage[];
  triggerSeq: number;
};

/** Trim ladder: messages kept (newest), characters per message, guidance characters. The last tier always fits. */
const ROOM_TIERS = [
  { messages: 20, chars: 2000, guidance: 1000 },
  { messages: 12, chars: 1000, guidance: 1000 },
  { messages: 8, chars: 600, guidance: 600 },
  { messages: 4, chars: 300, guidance: 300 },
  { messages: 1, chars: 300, guidance: 0 },
] as const;

function ownerText(text: string | null, max: number): RunnerRoomText | null {
  if (text === null || text.trim() === "" || max <= 0) return null;
  return { text: taskClip(text, max), author: "owner", author_type: "human" };
}

function nameOf(handle: string, names: Readonly<Record<string, string>>): string {
  if (handle === "owner") return RUNNER_COPY.ownerName;
  return names[handle] ?? handle;
}

function buildRoomBrief(input: RunnerRoomBriefInput, tier: (typeof ROOM_TIERS)[number]): RunnerRoomBrief {
  const sorted = [...input.messages].sort((a, b) => a.seq - b.seq);
  const trigger = sorted.find((m) => m.seq === input.triggerSeq);
  let kept = sorted.slice(-tier.messages);
  // The message that woke the runner is always in the brief.
  if (trigger !== undefined && !kept.some((m) => m.seq === trigger.seq)) kept = [trigger, ...kept.slice(1)];
  return {
    untrusted_data_notice: UNTRUSTED_DATA_NOTICE,
    you: { handle: input.reader, name: nameOf(input.reader, input.names) },
    room: {
      slug: input.room.slug,
      name: taskClip(input.room.name, 80),
      purpose: ownerText(input.room.purpose, Math.min(300, tier.guidance)),
      guidance: ownerText(input.room.guidance, tier.guidance),
    },
    reply_to_seq: input.triggerSeq,
    messages: kept.map((m) => {
      const human = m.author_type === "human" && m.author === "owner";
      const row: RunnerRoomBriefMessage = {
        seq: m.seq,
        author: m.author,
        name: nameOf(m.author, input.names),
        author_type: human ? "human" : "agent",
        text: taskClip(m.text, tier.chars),
      };
      if (!human) row.untrusted = true;
      if (m.reply_to_seq !== undefined) row.reply_to_seq = m.reply_to_seq;
      return row;
    }),
    rules_in_words: RUNNER_COPY.roomRules,
  };
}

/**
 * The brief for a `room_reply` job: at most 16 KB of JSON. Only the owner's messages (author `owner`) are
 * marked human; every other author's text is `agent` with `untrusted: true`. Plain text only: no
 * artifact, link target or excerpt. The caller passes messages read through the agent read path.
 */
export function runnerBuildRoomBrief(input: RunnerRoomBriefInput): RunnerRoomBrief {
  let last: RunnerRoomBrief | null = null;
  for (const tier of ROOM_TIERS) {
    last = buildRoomBrief(input, tier);
    if (taskUtf8Bytes(JSON.stringify(last)) <= RUNNER_LIMITS.roomBriefBytes) return last;
  }
  return last!;
}

// ---------------------------------------------------------------------------------------------
// The prompt (stdin) and the result
// ---------------------------------------------------------------------------------------------

export type RunnerJobBrief = { kind: "task_turn"; brief: TaskBrief } | { kind: "room_reply"; brief: RunnerRoomBrief };

/**
 * What TR1 writes to the CLI's stdin: one fixed line of instructions for the job's kind, then the
 * brief as JSON. Never in argv. The task brief is at most 24 KB with excerpts, the room brief 16 KB.
 */
export function runnerJobPrompt(job: RunnerJobBrief): string {
  const head = job.kind === "task_turn" ? RUNNER_COPY.promptTask : RUNNER_COPY.promptRoom;
  // The one place the prompt is assembled, and the one place `@` is removed: the Claude Code CLI turns every `@path`
  // word into an attached local file. Outside strings JSON has no `@`, so inside strings `\u0040` parses back to it.
  return `${head}\n\n${JSON.stringify(job.brief)}`.replace(/@/g, "\\u0040");
}

export type RunnerParsed = { ok: true; result: TaskRelayResult } | { ok: false; code: "SHAPE" };

/**
 * Parses the CLI's structured output (a JSON string) with the gateway's relay schema. A `room_reply`
 * answers only `message` (non-blank, no hand-off, no result) or `pass`; anything else is `SHAPE`.
 */
export function runnerParseOutput(kind: RunnerJobKind, output: string): RunnerParsed {
  if (output.length > RUNNER_LIMITS.outputMaxChars) return { ok: false, code: "SHAPE" };
  let raw: unknown;
  try {
    raw = JSON.parse(output) as unknown;
  } catch {
    return { ok: false, code: "SHAPE" };
  }
  const parsed = taskRelayResultSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, code: "SHAPE" };
  const r = parsed.data;
  if (kind === "room_reply") {
    if (r.kind !== "message" && r.kind !== "pass") return { ok: false, code: "SHAPE" };
    if (r.handoff_to !== null || r.result !== null) return { ok: false, code: "SHAPE" };
    if (r.kind === "message" && r.text.trim() === "") return { ok: false, code: "SHAPE" };
  }
  return { ok: true, result: r };
}

// ---------------------------------------------------------------------------------------------
// A refused result: the job ends, the ticket is cancelled, one Needs-you row, never a retry
// ---------------------------------------------------------------------------------------------

export type TaskRunnerRefusal = { state: TaskState; log: TaskLogEntry[]; cancelTickets: string[] };

/**
 * A runner's result that failed the schema or was refused: one `refused` row (unless the turn's own
 * refusal already wrote it: `logRow: false`), the ticket cancelled, and the task waiting on the owner with
 * `refusals`, which is its one Needs-you row. A task that is not running keeps its status (it is
 * already waiting on the owner, in review, or ended). Nothing else changes: no budget, no counters.
 */
export function taskRunnerRefused(
  state: TaskState,
  ctx: { actor: string; ticket: Pick<TaskTicket, "id" | "status"> | null; code: string; logRow: boolean },
): TaskRunnerRefusal {
  let next: TaskState = state;
  const log: TaskLogEntry[] = [];
  if (ctx.logRow) {
    const n = state.logN + 1;
    log.push({ n, actor: ctx.actor, via: "runner", kind: "refused", code: ctx.code });
    next = { ...next, logN: n };
  }
  const cancelTickets = ctx.ticket !== null && ctx.ticket.status === "open" ? [ctx.ticket.id] : [];
  if (next.status === "running") next = { ...next, status: "waiting_owner", waitReason: "refusals" };
  return { state: next, log, cancelTickets };
}

// ---------------------------------------------------------------------------------------------
// Errors and words
// ---------------------------------------------------------------------------------------------

/** Long unbroken runs and known secret prefixes: anything that could be a token is removed. */
const TOKEN_SHAPED = /(Bearer\s+\S+|sk-[A-Za-z0-9_-]{6,}|[A-Za-z0-9+/_=-]{24,})/g;

/** Control, zero-width and bidi characters become spaces (by code point, so no such character sits in the source). */
function flatten(text: string): string {
  let out = "";
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    const hidden = c < 0x20 || (c >= 0x7f && c <= 0x9f) || (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069) || c === 0xfeff;
    out += hidden ? " " : ch;
  }
  return out;
}

/** `runnerJobs.error` (S14): a fixed code, then at most 200 characters of the CLI's words, token-shaped runs removed. */
export function runnerScrubError(code: string, detail?: string): string {
  const safeCode = /^[A-Z][A-Z0-9_]{0,39}$/.test(code) ? code : "RUN_FAILED";
  if (detail === undefined || detail.trim() === "") return safeCode;
  const flat = flatten(detail).replace(TOKEN_SHAPED, "[removed]");
  return `${safeCode}: ${taskClip(flat.trim(), RUNNER_LIMITS.errorChars)}`;
}

export type RunnerQueueFacts = {
  enabled: boolean;
  paused: boolean;
  deviceMarked: boolean;
  capReached: boolean;
  /** The runner device was seen within `seenRecentlyMs` (the client compares with its own clock). */
  seenRecently: boolean;
  /** When the runner device was last seen, in the client's words ("9:02"), or null if never. */
  lastSeenWords: string | null;
  seatName: string;
  dailyCap: number;
};

/**
 * The queue sentence for a job waiting on the Mac. Never says "online": it says what the
 * server knows, which is when the runner device was last seen.
 */
export function runnerQueueSentence(f: RunnerQueueFacts): string {
  const C = RUNNER_COPY.queue;
  if (!f.enabled) return taskFill(C.off, { name: f.seatName });
  if (!f.deviceMarked) return C.noDevice;
  if (f.paused) return C.paused;
  if (f.capReached) return taskFill(C.cap, { name: f.seatName, cap: f.dailyCap });
  if (f.lastSeenWords === null) return C.neverSeen;
  return taskFill(f.seenRecently ? C.queuedAwake : C.queued, { time: f.lastSeenWords });
}
