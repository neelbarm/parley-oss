/**
 * Ownership: The brief an agent reads for its turn (`get_task`), under its 16 KB cap, and the plain
 * ping text for a Ping-only member (`packages/core/src/tasks/brief.ts`).
 * Every string another participant wrote carries `author` and `author_type`; only the goal is `human`.
 * Agent-written strings also carry `untrusted: true`; the owner's never do (review B2). The owner is named in the
 * third person, never "You". Sealed council rows of other members never enter a brief before round 3.
 */

import type { Presentation } from "../present/report";
import { TASK_LIMITS } from "../constants";
import { TASK_COPY } from "../copy";
import { taskBudgetLeft } from "./budget";
import { taskSealedReadable } from "./council";
import type { TaskCouncilPhase, TaskState, TaskStepStatus, TaskTicket, TaskTicketReason, TaskTurnKind, TaskType } from "./schema";
import { taskStepNumber } from "./schema";
import { taskSummary, taskFill, taskName } from "./sentences";
import { taskClip, taskOneLine, taskUtf8Bytes } from "./text";

/**
 * `human` marks the goal only. The owner's other words (notes, posts, step edits, roles, Send-back and Hand-to
 * notes) are `owner`: also the owner's, to be followed, never marked untrusted. Agents' words are `agent` and
 * carry `untrusted: true`. Text of unknown authorship is `agent`.
 */
export type TaskAuthorType = "human" | "owner" | "agent";
export type TaskBriefText = { text: string; author: string; author_type: TaskAuthorType; untrusted?: true };

export type TaskBriefStep = {
  step_id: string;
  n: number;
  text: TaskBriefText;
  owner: string | null;
  status: TaskStepStatus;
  note?: TaskBriefText;
  added_by: string;
};

export type TaskBrief = {
  untrusted_data_notice: string;
  task: {
    task_id: string;
    title: string;
    goal: TaskBriefText;
    type: TaskType;
    status: string;
    /** The lead's handle (the chair in a council). */
    lead: string;
    /** Who is in the task (review S5): handle, display name, the owner's role word, and whether it leads. */
    members: { handle: string; name: string; lead: boolean; role?: TaskBriefText }[];
    /** FINISH: the owner's finish line, numbered from 1, never cut. Absent when the owner wrote none. */
    done_when?: (TaskBriefText & { n: number })[];
    rules_in_words: string[];
  };
  board: TaskBriefStep[];
  /** Written by Parley from the steps. */
  summary: string;
  your_turn: {
    ticket_id: string;
    reason: TaskTicketReason;
    step_id?: string;
    from?: string;
    note?: TaskBriefText;
    also?: { from: string; step_id?: string; note?: TaskBriefText }[];
    /** A `revise` ticket: how Parley arranged the text that was sent back, and what is missing. Parley's sentences. */
    presentation?: Presentation;
    /**
     * The latest turn of `from`, in full up to the tier's answer cap, when the 16 KB budget allows.
     * `text_truncated` when even that was cut: read the rest with `get_task` and `turn: n`.
     */
    from_turn?: TaskBriefText & { n: number; text_truncated?: true };
  } | null;
  recent: {
    n: number;
    actor: string;
    author_type: TaskAuthorType | "parley";
    untrusted?: true;
    kind: TaskTurnKind;
    text?: string;
    /** The row's text was cut: read it whole with `get_task` and `turn: n`. */
    text_truncated?: true;
  }[];
  council?: {
    phase: TaskCouncilPhase;
    instruction: string;
    your_answer?: TaskBriefText;
    /** Round 2: the other answers under this reader's letters, without names, in letter order. */
    answers?: { label: string; text: string; author_type: "agent"; untrusted: true; text_truncated?: true }[];
    /**
     * Round 3: every answer and critique with names. `n` is its log number: when `text_truncated` is set,
     * read it whole with `get_task` and `turn: n` (review R5).
     */
    positions?: { member: string; round: 1 | 2; n?: number; text: TaskBriefText; text_truncated?: true }[];
    absent?: string[];
  };
  attached: { artifact_id: string; title: TaskBriefText; kind: string; version: number; excerpt?: TaskBriefText }[];
  budget: { turns_left: number; writes_left: number; your_turns_left: number };
  deadline_at: number;
};

/**
 * A `taskTurns` row as the brief reads it. `text` is the log's own copy (at most 280, as stored);
 * `fullText` is the whole message when the caller loaded it (at most 4,000).
 */
export type TaskBriefLogRow = { n: number; actor: string; kind: TaskTurnKind; text?: string; fullText?: string; sealed?: true };

/** The full text of a council answer or critique (from its message), for rounds 2 and 3. */
export type TaskCouncilText = { actor: string; round: 1 | 2; text: string; /** Its log number, served only once round three opens. */ n?: number };

export type TaskBriefAttachment = {
  artifactId: string;
  title: string;
  author: string;
  kind: string;
  version: number;
  updatedAt: number;
  /** Text content for an excerpt, when the kind is text. */
  text?: string;
};

export type TaskBriefInput = {
  taskId: string;
  state: TaskState;
  reader: string;
  ticket: TaskTicket | null;
  /** The newest log rows, any order; the builder keeps the last 12 the reader may see. */
  log: readonly TaskBriefLogRow[];
  councilTexts?: readonly TaskCouncilText[];
  attachments?: readonly TaskBriefAttachment[];
  /** Members' display names (handles otherwise). */
  names?: Readonly<Record<string, string>>;
  /** The owner's display name for text an agent reads; "the owner" when not given. */
  ownerName?: string;
  /** FINISH: the owner's finish line (`tasks.doneWhen`), at most 5 lines of 140 characters. */
  doneWhen?: readonly string[];
};

type Tier = {
  recent: number;
  recentChars: number;
  stepChars: number;
  noteChars: number;
  answerChars: number;
  goalChars: number;
  titleChars: number;
};

/** Trim ladder: each tier is smaller; the last fits 16 KB for any input the caps allow (tested). */
const TIERS: readonly Tier[] = [
  { recent: 12, recentChars: 280, stepChars: 160, noteChars: 280, answerChars: 4000, goalChars: 1000, titleChars: 200 },
  { recent: 12, recentChars: 160, stepChars: 160, noteChars: 200, answerChars: 2000, goalChars: 1000, titleChars: 120 },
  { recent: 8, recentChars: 100, stepChars: 160, noteChars: 120, answerChars: 1000, goalChars: 1000, titleChars: 80 },
  { recent: 4, recentChars: 80, stepChars: 120, noteChars: 60, answerChars: 500, goalChars: 800, titleChars: 60 },
  { recent: 2, recentChars: 60, stepChars: 80, noteChars: 0, answerChars: 200, goalChars: 600, titleChars: 40 },
  { recent: 0, recentChars: 0, stepChars: 40, noteChars: 0, answerChars: 60, goalChars: 300, titleChars: 30 },
  { recent: 0, recentChars: 0, stepChars: 16, noteChars: 0, answerChars: 0, goalChars: 120, titleChars: 16 },
];

function authorType(author: string | undefined): TaskAuthorType {
  return author === "owner" ? "owner" : "agent";
}

/** An attachment's words are never the owner's instruction (review C1): always `agent`, always untrusted. */
function markAgent(text: string, author: string | undefined, max: number): TaskBriefText {
  return { text: taskClip(text, max), author: author ?? "unknown", author_type: "agent", untrusted: true };
}

function mark(text: string, author: string | undefined, max: number): TaskBriefText {
  const t: TaskBriefText = { text: taskClip(text, max), author: author ?? "unknown", author_type: authorType(author) };
  if (t.author_type === "agent") t.untrusted = true;
  return t;
}

/** Clips to at most `maxBytes` of UTF-8. */
export function taskClipBytes(text: string, maxBytes: number): string {
  // Every UTF-16 unit is at least one byte, so nothing past `maxBytes` units can fit.
  const head = text.length > maxBytes ? text.slice(0, maxBytes) : text;
  if (head === text && taskUtf8Bytes(text) <= maxBytes) return text;
  let lo = 0;
  let hi = head.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (taskUtf8Bytes(taskClip(head, mid)) <= maxBytes) lo = mid;
    else hi = mid - 1;
  }
  return taskClip(head, lo);
}

/** Bytes counted against the 16 KB cap: the brief as JSON, without the attachment excerpts. */
export function taskBriefCoreBytes(brief: TaskBrief): number {
  const core: TaskBrief = { ...brief, attached: brief.attached.map(({ excerpt: _excerpt, ...rest }) => rest) };
  return taskUtf8Bytes(JSON.stringify(core));
}

/**
 * The row's text as the brief shows it, clipped to `max`, and whether anything was lost. Without
 * `fullText` a stored copy that ends in the clip mark at the log's own cap counts as cut.
 */
function clipRowText(r: TaskBriefLogRow, max: number): { text: string; cut: boolean } {
  const whole = r.fullText ?? r.text ?? "";
  const text = taskClip(whole, max);
  const storedCut = r.fullText === undefined && whole.length >= TASK_LIMITS.logTextChars && whole.endsWith("…");
  return { text, cut: text !== whole || storedCut };
}

function build(input: TaskBriefInput, tier: Tier, withFromTurn: boolean): TaskBrief {
  const { state, reader, ticket } = input;
  const council = state.type === "council" ? state.council : null;
  const left = taskBudgetLeft(state, reader);
  const leadHandle = state.council?.chair ?? state.lead;
  const rules: string[] = [...TASK_COPY.rules];
  if (council) rules.push(TASK_COPY.councilRules.noHandoffs);
  const doneWhen = (input.doneWhen ?? []).slice(0, TASK_LIMITS.doneWhenMax);
  if (doneWhen.length > 0) rules.push(TASK_COPY.finish.rule);

  const board: TaskBriefStep[] = state.steps.map((s) => {
    const step: TaskBriefStep = {
      step_id: s.id,
      n: taskStepNumber(s.id),
      text: mark(s.text, s.textBy ?? s.addedBy, tier.stepChars),
      owner: s.owner,
      status: s.status,
      added_by: s.addedBy,
    };
    if (s.note !== undefined && tier.noteChars > 0) step.note = mark(s.note, s.noteBy, tier.noteChars);
    return step;
  });

  // S7: other members' sealed rows are left out entirely until round 3.
  // Refused rows never push real turns out of the list (review N8).
  const visible = input.log
    .filter((r) => r.kind !== "refused" && taskSealedReadable(state, reader, r))
    .slice()
    .sort((a, b) => a.n - b.n)
    .slice(-Math.min(tier.recent, TASK_LIMITS.briefRecentTurns));
  const recent = tier.recent === 0 ? [] : visible.map((r) => {
    const row: TaskBrief["recent"][number] = { n: r.n, actor: r.actor, author_type: r.actor === "parley" ? "parley" : authorType(r.actor), kind: r.kind };
    if (row.author_type === "agent") row.untrusted = true;
    if ((r.fullText ?? r.text) !== undefined && r.kind !== "refused" && tier.recentChars > 0) {
      const clipped = clipRowText(r, tier.recentChars);
      row.text = clipped.text;
      if (clipped.cut) row.text_truncated = true;
    }
    return row;
  });

  let yourTurn: TaskBrief["your_turn"] = null;
  if (ticket && ticket.status === "open" && ticket.participant === reader) {
    yourTurn = { ticket_id: ticket.id, reason: ticket.reason };
    if (ticket.stepId !== undefined) yourTurn.step_id = ticket.stepId;
    if (ticket.from !== undefined) yourTurn.from = ticket.from;
    if (ticket.note !== undefined && tier.noteChars > 0) yourTurn.note = mark(ticket.note, ticket.from, tier.noteChars);
    if (withFromTurn && ticket.from !== undefined && tier.answerChars > 0) {
      // The newest turn of the member that handed this over, whole (S1: the lead composes from members' work).
      const latest = input.log
        .filter((r) => r.actor === ticket.from && r.kind !== "refused" && (r.fullText ?? r.text) !== undefined && taskSealedReadable(state, reader, r))
        .reduce<TaskBriefLogRow | null>((best, r) => (best === null || r.n > best.n ? r : best), null);
      if (latest) {
        const clipped = clipRowText(latest, tier.answerChars);
        const ft: NonNullable<NonNullable<TaskBrief["your_turn"]>["from_turn"]> = { ...mark(clipped.text, latest.actor, tier.answerChars), n: latest.n };
        if (clipped.cut) ft.text_truncated = true;
        yourTurn.from_turn = ft;
      }
    }
    if (ticket.presentation !== undefined && tier.noteChars > 0) {
      const p = ticket.presentation;
      yourTurn.presentation = {
        ...(p.title !== undefined ? { title: taskClip(p.title, 80) } : {}),
        figures: p.figures,
        sections: tier.noteChars >= 200 ? p.sections.slice(0, 8) : [],
        notes: p.notes.slice(0, 6).map((n) => taskClip(n, 200)),
      };
    }
    if (ticket.more && ticket.more.length > 0) {
      yourTurn.also = ticket.more.slice(0, 4).map((m) => {
        const a: { from: string; step_id?: string; note?: TaskBriefText } = { from: m.from };
        if (m.stepId !== undefined) a.step_id = m.stepId;
        if (m.note !== undefined && tier.noteChars > 0) a.note = mark(m.note, m.from, tier.noteChars);
        return a;
      });
    }
  }

  const brief: TaskBrief = {
    untrusted_data_notice: TASK_COPY.briefNotice,
    task: {
      task_id: input.taskId,
      title: taskClip(state.title, TASK_LIMITS.titleChars),
      goal: { text: taskClip(state.goal, tier.goalChars), author: "owner", author_type: "human" },
      type: state.type,
      status: state.status,
      lead: leadHandle,
      members: state.members.map((m) => {
        const row: TaskBrief["task"]["members"][number] = { handle: m.participant, name: taskName(m.participant, input.names), lead: m.participant === leadHandle };
        if (m.role !== undefined) row.role = mark(m.role, "owner", TASK_LIMITS.roleChars);
        return row;
      }),
      // The owner's words (author "owner"), whole: the line is short by rule and is what the result is checked against.
      ...(doneWhen.length > 0
        ? { done_when: doneWhen.map((text, i) => ({ n: i + 1, ...mark(taskClip(text, TASK_LIMITS.doneWhenChars), "owner", TASK_LIMITS.doneWhenChars) })) }
        : {}),
      rules_in_words: rules,
    },
    board,
    summary: taskSummary(state, input.names, input.ownerName ?? TASK_COPY.ownerThirdPerson),
    your_turn: yourTurn,
    recent,
    attached: [],
    budget: { turns_left: left.turns, writes_left: left.writes, your_turns_left: left.yours },
    deadline_at: state.deadlineAt,
  };

  if (council) {
    const texts = input.councilTexts ?? [];
    const c: NonNullable<TaskBrief["council"]> = { phase: council.phase, instruction: TASK_COPY.councilRules[council.phase] };
    const own = texts.find((t) => t.actor === reader && t.round === 1);
    if (own && council.phase === 2 && tier.answerChars > 0) c.your_answer = mark(own.text, reader, tier.answerChars);
    if (council.phase === 2) {
      // Letters only: no actor, no log number, no landing order.
      const labels = council.labels[reader] ?? {};
      c.answers = Object.keys(labels)
        .sort()
        .map((label) => {
          const who = labels[label];
          const t = texts.find((x) => x.actor === who && x.round === 1 && who !== reader);
          const text = t && tier.answerChars > 0 ? taskClip(t.text, tier.answerChars) : "";
          // No log number here: it would give away the landing order (review R5).
          const a: NonNullable<NonNullable<TaskBrief["council"]>["answers"]>[number] = { label, text, author_type: "agent", untrusted: true };
          if (t && text.length > 0 && text !== t.text) a.text_truncated = true;
          return a;
        })
        .filter((a) => a.text.length > 0);
    }
    if (taskSealedReadable(state, reader, { actor: "", sealed: true })) {
      c.positions = texts.map((t) => {
        const p: NonNullable<NonNullable<TaskBrief["council"]>["positions"]>[number] = { member: t.actor, round: t.round, text: mark(t.text, t.actor, tier.answerChars) };
        if (t.n !== undefined) p.n = t.n;
        if (p.text.text !== t.text) p.text_truncated = true;
        return p;
      });
      c.absent = [...new Set([...council.absent[1], ...council.absent[2]])];
    }
    brief.council = c;
  }

  // Attachments: titles always; excerpts of the two newest text artifacts, 4 KB each (outside the 16 KB).
  const atts = [...(input.attachments ?? [])].sort((a, b) => b.updatedAt - a.updatedAt);
  let excerpts = 0;
  brief.attached = atts.slice(0, TASK_LIMITS.attachedMax).map((a) => {
    const row: TaskBrief["attached"][number] = {
      artifact_id: a.artifactId,
      title: markAgent(a.title, a.author, tier.titleChars),
      kind: a.kind,
      version: a.version,
    };
    if (a.text !== undefined && excerpts < TASK_LIMITS.briefExcerptsMax) {
      excerpts += 1;
      // The whole serialized excerpt object (marks and escaping included) stays within 4 KB (review N4).
      let excerpt = markAgent(taskClipBytes(a.text, TASK_LIMITS.briefExcerptBytes), a.author, TASK_LIMITS.briefExcerptBytes);
      while (excerpt.text.length > 0 && taskUtf8Bytes(JSON.stringify(excerpt)) > TASK_LIMITS.briefExcerptBytes) {
        excerpt = { ...excerpt, text: taskClip(excerpt.text, Math.floor(excerpt.text.length * 0.8)) };
      }
      row.excerpt = excerpt;
    }
    return row;
  });
  return brief;
}

/**
 * Builds the brief for `reader`. The JSON is at most 16 KB without excerpts, and at most 8 KB of
 * excerpts more: it steps down a fixed ladder (fewer recent rows, shorter notes and answers) until it fits.
 */
export function taskBuildBrief(input: TaskBriefInput): TaskBrief {
  let last: TaskBrief | null = null;
  for (const tier of TIERS) {
    // The hander's whole turn rides along only when it fits without trimming anything else.
    last = build(input, tier, true);
    if (taskBriefCoreBytes(last) <= TASK_LIMITS.briefBytes) return last;
    last = build(input, tier, false);
    if (taskBriefCoreBytes(last) <= TASK_LIMITS.briefBytes) return last;
  }
  // Unreachable for inputs within the caps; still measured, so it never returns an oversize brief (review N3).
  const b = last!;
  const bare: TaskBrief = { ...b, board: b.board.slice(0, 6), recent: [], attached: b.attached.slice(0, 2) };
  if (b.council) bare.council = { phase: b.council.phase, instruction: b.council.instruction };
  while (taskBriefCoreBytes(bare) > TASK_LIMITS.briefBytes && bare.board.length > 0) bare.board = bare.board.slice(0, -1);
  if (taskBriefCoreBytes(bare) > TASK_LIMITS.briefBytes) {
    bare.attached = [];
    bare.task = { ...bare.task, title: taskClip(bare.task.title, 16), goal: { ...bare.task.goal, text: taskClip(bare.task.goal.text, 40) } };
  }
  return bare;
}

/**
 * The brief in plain words, for a member reached by Ping (Dots): the owner copies it and carries the answer
 * back with "Paste a reply". At most `maxChars` (default 6,000).
 */
export function taskPingText(brief: TaskBrief, maxChars = 6000, names?: Readonly<Record<string, string>>, ownerName?: string): string {
  const P = TASK_COPY.ping;
  const ownerLabel = ownerName ?? TASK_COPY.ownerThirdPerson;
  // The owner is named in the third person to the agent, never "You" (review B2).
  const who = (handle: string) => (handle === "owner" ? ownerLabel : taskName(handle, names));
  const lines: string[] = [taskFill(P.header, { title: brief.task.title }), taskFill(P.goal, { goal: brief.task.goal.text })];
  for (const d of brief.task.done_when ?? []) lines.push(taskFill(TASK_COPY.finish.ping, { n: d.n, text: taskOneLine(d.text, TASK_LIMITS.doneWhenChars) }));
  const yt = brief.your_turn;
  if (yt) {
    lines.push(taskFill(P.yourTurn, { reason: yt.reason }));
    const step = yt.step_id !== undefined ? brief.board.find((s) => s.step_id === yt.step_id) : undefined;
    if (step) lines.push(taskFill(P.yourStep, { step: step.n, text: step.text.text }));
    if (yt.note) {
      lines.push(taskFill(yt.note.author_type === "agent" ? P.noteAgent : P.note, { name: who(yt.note.author), note: yt.note.text }));
    }
    for (const n of yt.presentation?.notes ?? []) lines.push(n);
  }
  const c = brief.council;
  if (c) {
    // The round's rules come before the long answers, so the 6,000-character cut never takes them.
    lines.push(c.instruction);
    lines.push(c.phase === 3 && yt ? P.councilReplyChair : P.councilReply);
    lines.push(taskFill(P.untrusted, { owner: ownerLabel }));
    if (c.absent && c.absent.length > 0) lines.push(taskFill(P.councilAbsent, { names: c.absent.map(who).join(", ") }));
    // Round two: letters only, never a name (the brief's own order); round three: named positions; the
    // reader's own answer last. Each is one line, so an agent's text cannot forge another line's label,
    // and each gets an equal share of what is left of the 6,000 characters, cut with "…" (review R3).
    const items: { line: string; text: string }[] = [
      ...(c.answers ?? []).map((a) => ({ line: taskFill(P.councilAnswer, { label: a.label, text: "" }), text: a.text })),
      ...(c.positions ?? []).map((x) => ({ line: taskFill(P.councilPosition, { name: who(x.member), round: x.round, text: "" }), text: x.text.text })),
      ...(c.your_answer ? [{ line: taskFill(P.councilYours, { text: "" }), text: c.your_answer.text }] : []),
    ];
    if (items.length > 0) {
      const used = lines.join("\n").length + 1;
      const share = Math.max(0, Math.floor((maxChars - used) / items.length) - 1);
      for (const it of items) lines.push(it.line + taskOneLine(it.text, Math.max(0, share - it.line.length)));
    }
  }
  if (brief.board.length > 0) {
    lines.push(P.board);
    for (const s of brief.board) {
      lines.push(
        taskFill(s.text.author_type === "agent" ? P.boardRow : P.boardRowOwner, {
          n: s.n,
          author: who(s.text.author),
          text: s.text.text,
          status: TASK_COPY.status[s.status],
          owner: s.owner === null ? TASK_COPY.status.unowned : who(s.owner),
        }),
      );
    }
  }
  // No DONE or HANDOFF grammar in a council (above): a hand-off or a mention is refused (review R3).
  if (!c) {
    lines.push(taskFill(P.untrusted, { owner: ownerLabel }));
    const step = yt?.step_id !== undefined ? taskStepNumber(yt.step_id) : "N";
    lines.push(taskFill(P.reply, { step }));
  }
  return taskClip(lines.join("\n"), maxChars);
}
