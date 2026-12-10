// Ownership: The demo Tasks backend. It runs core's own pure rules (the create ranges, Start, the owner's board edits, Continue, Give more,
// Hand to…, Wrap up, Accept, Stop) over an in-memory store, so the demo and the tests refuse and move exactly as the server does.
// Agents do not take turns here: seeded tasks show each state, and a task the owner starts waits for its first turn like a real one
// whose agents have not checked in. `?state=tasks` seeds all six states, `?state=tasks-running|paused|spent|review|stalled|done` one.
import {
  PARTICIPANT_DEFAULTS,
  taskCreateInputSchema,
  taskCreateState,
  taskFill,
  taskLogSentence,
  taskCouncilClose,
  taskCouncilExpected,
  taskFinishCount,
  taskNeedsSentence,
  taskOwnerContinue,
  taskOwnerEditBoard,
  taskOwnerEnd,
  taskOwnerExtend,
  taskOwnerHandTo,
  taskOwnerRevise,
  taskOwnerStop,
  taskOwnerTouch,
  taskStart,
  taskSummary,
  taskTextOk,
  taskValidateCreate,
  taskWaitTitle,
  TASK_COPY,
  TASK_LIMITS,
  type TaskBoardEdit,
  type TaskFinishCheck,
  type TaskLogEntry,
  type TaskOwnerResult,
  type TaskState,
  type TaskStep,
  type TaskTicket,
} from "@parley/core";
import { readLaunchParams } from "../../lib/launchParams";
import { DEMO_ROOM_IDS } from "../demoFixtures";
import { COUNCIL_SEEDS, councilSeed, type CouncilSeedKind } from "./demoCouncil";
import { cardFromServer } from "./live";
import {
  TaskError,
  type DemoTaskCardRow,
  type ExtendKind,
  type TaskAct,
  type TaskCardView,
  type TaskDraft,
  type TaskListItem,
  type TaskLogRow,
  type TaskNeedingRow,
  type TaskPage,
  type TaskReleaseItem,
  type TaskThreadRow,
  type TaskView,
  type TasksBackend,
  type Unsub,
} from "./types";

const MIN = 60_000;
/** FINISH: the review seed's finish line and Duet's checks: one met, one not met, one not checked. */
export const FINISH_DEMO = {
  doneWhen: ["Both payments worked out, with the dates", "The payment reference for each transfer", "A note on what changes next quarter"],
  checks: [
    { n: 1, met: true, note: "Both are due on the 15th." },
    { n: 2, met: false, note: "Only one reference is in the table." },
  ],
} as const;
const DISPLAY: Record<string, string> = { owner: "You", ...Object.fromEntries(Object.entries(PARTICIPANT_DEFAULTS).map(([k, v]) => [k, v.displayName])) };
/** Dots is reached by Ping only: its turns never arrive on their own, so its ticket is stalled at once (14.6). */
const PING_ONLY = new Set(["dots"]);

/** The owner's refusals in the owner's words (the server's `OWNER_REFUSALS`; the demo says them the same way). */
const WORDS: Record<string, string> = {
  TASKS_OFF: "Tasks are switched off.",
  NOT_FOUND: "There is no such task.",
  NOT_DRAFT: "This task has already started.",
  NOT_ACTIVE: "This task is not running or waiting on you.",
  RUNNING_CAP: "Three tasks are already going. Finish or stop one first.",
  CEILING: "That is as far as it can go.",
  NOT_MEMBER: "They are not in this task.",
  MEMBER_UNAVAILABLE: "They cannot take it now: paused, muted, or out of turns in this task.",
  UNKNOWN_STEP: "There is no such step.",
  STEP_CAP: "A task has at most 12 steps.",
  INVALID_TEXT: "The text was blank, too long or had hidden characters.",
  NOT_REVIEW: "There is no result waiting for you.",
  RELEASE_CHANGED: "What Accept shares changed. Look again.",
  RELEASE_HASH_REQUIRED: "This version of the app cannot accept a result safely. Update the app, then accept it.",
  NOTHING_TO_CONTINUE: "The task is not waiting for you to continue.",
  COUNCIL: "A council moves by rounds only.",
  NOT_COUNCIL: "This task is not a council.",
  NO_ROUND: "There is no round to close right now.",
  BAD_BASIS: "Pick one of the round-one answers.",
  TASK_ENDED: "This task has ended.",
  COUNCIL_STEPS: "A council has no steps.",
  BUDGET_SPENT: "The task has used its turns. Give it more first.",
  HASH_MISMATCH: "The result changed since you read it. Read it again before you accept it.",
  NO_TICKET: "Nobody by that name holds a turn in this task.",
  VALIDATION_ERROR: "The request was not shaped right.",
  MEMBERS: "A task has 2 to 5 different members.",
  LEAD: "The lead must be one of the members.",
  TURNS: "Turns must be between 8 and 60.",
  CHECKPOINT: "The checkpoint must be between 4 and 24 turns, or off.",
  DEADLINE: "The deadline must be between 1 hour and 7 days.",
  TEXT: "The text was blank or had hidden characters.",
};
const refuse = (code: string): never => {
  throw new TaskError(WORDS[code] ?? "That did not work. Try again.", code);
};

type LogRowStored = TaskLogEntry & { createdAt: number };
type DemoTask = {
  id: string;
  roomId: string;
  state: TaskState;
  tickets: (TaskTicket & { stallStage: number; nudgedAt: number | null })[];
  log: LogRowStored[];
  thread: TaskThreadRow[];
  result: { content: string; hash: string; by: string; at: number; checks?: TaskFinishCheck[] } | null;
  /** FINISH: the owner's finish line, written once at create (outside core's state, as on the server). */
  doneWhen: string[];
  cardMessageId: string | null;
  endedAt: number | null;
  endReason: TaskView["endReason"];
  updatedAt: number;
  /** When the owner last opened the page (null: never). */
  seenAt: number | null;
  /** The result card (a document) once the task has ended by Accept or Take it from here. */
  resultArtifactId: string | null;
  /** Which thread row a log row wrote (a hand-off links to its slip). */
  msgOf: Record<number, string>;
  /** A council: the log number of the round-one answer the owner marked as the basis. */
  basisTurn: number | null;
};
/** The one result card the demo points an ended task at. */
const RESULT_CARD = "reading-result";

const hashOf = (s: string): string => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return `demo-${(h >>> 0).toString(16)}`;
};

function step(n: number, text: string, owner: string | null, status: TaskStep["status"], now: number, extra: Partial<TaskStep> = {}): TaskStep {
  return { id: `s${n}`, text, owner, status, addedBy: "owner", updatedBy: owner ?? "owner", updatedAt: now - 30 * MIN, ...extra };
}

export type DemoTasksOptions = { now?: number; seed?: "none" | "all" | "council" | CouncilSeedKind | "running" | "paused" | "spent" | "review" | "stalled" | "done"; enabled?: boolean; room?: string };

/** The state a seeded task starts in: a real draft from core's create path, then moved by hand to the moment the demo wants. */
function baseState(now: number, title: string, goal: string, members: string[], lead: string, over: Partial<TaskState>): TaskState {
  const input = taskCreateInputSchema.parse({ title, goal, type: "work", members: members.map((participant) => ({ participant })), lead });
  const check = taskValidateCreate(input);
  if (!check.ok) throw new Error("demo seed: create refused");
  return { ...taskCreateState(input, check.settings, check.lead, now - 3 * 60 * MIN), ...over };
}

let ticketSeq = 0;
/** The server's per-call seed for a council's shuffled letters. */
const councilSeedNumber = (): number => Math.floor(Math.random() * 0x1_0000_0000);

export function createDemoTasks(opts: DemoTasksOptions = {}): TasksBackend {
  const now0 = opts.now ?? Date.now();
  const room = opts.room ?? DEMO_ROOM_IDS.main;
  const tasks = new Map<string, DemoTask>();
  let enabled = opts.enabled ?? (opts.seed !== undefined && opts.seed !== "none");
  let agentReads = false;
  const kept = new Map<string, boolean>();
  const done = new Map<string, TaskAct>();
  const listeners = new Set<() => void>();
  const cardSinks = new Set<(row: DemoTaskCardRow) => void>();
  let nextId = 1;
  const emit = () => [...listeners].forEach((l) => l());
  const sub = (fn: () => void): Unsub => {
    listeners.add(fn);
    fn();
    return () => void listeners.delete(fn);
  };

  const names = (t: DemoTask) => Object.fromEntries(t.state.members.map((m) => [m.participant, DISPLAY[m.participant] ?? m.participant]));
  const openTickets = (t: DemoTask) => t.tickets.filter((k) => k.status === "open");

  const addTicket = (t: DemoTask, n: Omit<TaskTicket, "id" | "status" | "refusals" | "createdAt">, at: number, stage?: number) => {
    t.tickets.push({ ...n, id: `tk${++ticketSeq}`, status: "open", refusals: 0, createdAt: at, stallStage: stage ?? (PING_ONLY.has(n.participant) ? 2 : 0), nudgedAt: null });
  };

  type Seed = { log?: [number, Omit<TaskLogEntry, "n">][]; tickets?: [string, number, number, Partial<TaskTicket>?][] };
  const seedTask = (id: string, state: TaskState, seed: Seed = {}): DemoTask => {
    const t: DemoTask = { id, roomId: room, state, tickets: [], log: [], thread: [], result: null, doneWhen: [], cardMessageId: state.status === "draft" ? null : `task-card-${id}`, endedAt: null, endReason: null, updatedAt: now0 - 4 * MIN, seenAt: null, resultArtifactId: null, msgOf: {}, basisTurn: null };
    let n = 0;
    for (const [at, e] of seed.log ?? []) t.log.push({ ...e, n: ++n, createdAt: at });
    t.state = { ...t.state, logN: n };
    for (const [participant, at, stage, more] of seed.tickets ?? []) addTicket(t, { participant, reason: "handoff", hop: 0, ...more }, at, stage);
    tasks.set(id, t);
    return t;
  };

  const msg = (id: string, seq: number, author: string, text: string, at: number, to: string | null = null): TaskThreadRow => ({ id, seq, author, authorType: author === "owner" ? "human" : "agent", text, to, createdAt: at });

  const seeds: Record<string, () => void> = {
    running: () => {
      const m = (n: number) => now0 - n * MIN;
      const state = baseState(now0, "Lisbon in March", "Plan a week in Lisbon in March: flights, a place near the river, and the cost in one table. Keep it under 1,800 euros.", ["duet", "muse", "instinct", "dots"], "duet", {
        status: "running",
        startedAt: m(172),
        steps: [
          step(1, "Pick the dates around the 14th", "instinct", "done", now0, { note: "Fly Tuesday the 11th, back the next Monday.", noteBy: "instinct", updatedBy: "instinct" }),
          step(2, "Shortlist three places to stay near the river", "duet", "done", now0, { updatedBy: "duet" }),
          step(3, "Put the budget in one table", "duet", "doing", now0, { note: "Using Instinct's room figure, not the estimate.", noteBy: "duet", updatedBy: "duet" }),
          step(4, "Find flights under 300 euros", "muse", "doing", now0, { updatedBy: "muse" }),
          step(5, "List what needs a card, book nothing", "dots", "todo", now0),
          step(6, "Write the plan on one page", null, "todo", now0),
        ],
        budget: { turnsMax: 24, turnsUsed: 5, writesMax: 12, writesUsed: 1, perAgentMax: 10 },
        agentTurns: { instinct: 1, duet: 3, muse: 1 },
        agentTurnsSinceOwner: 5,
        deadlineAt: now0 + 20 * 60 * MIN,
      });
      const t = seedTask("task-lisbon", state, {
        log: [
          [m(172), { actor: "owner", via: "app", kind: "start" }],
          [m(168), { actor: "instinct", via: "mcp", kind: "claim", stepId: "s1" }],
          [m(120), { actor: "instinct", via: "mcp", kind: "handoff", stepId: "s2", to: "duet", text: "Dates are set. Over to you for the stays." }],
          [m(61), { actor: "duet", via: "mcp", kind: "handoff", stepId: "s4", to: "muse", text: "Stays are in. Can you price flights for those dates?" }],
          [m(40), { actor: "duet", via: "mcp", kind: "claim", stepId: "s3" }],
        ],
        tickets: [["duet", m(62), 0, { from: "instinct", stepId: "s3" }], ["muse", m(34), 1, { from: "duet", stepId: "s4", note: "Under 300 euros return if you can." }]],
      });
      t.thread = [
        msg("th1", 1, "owner", "Plan a week in Lisbon in March: flights, a place near the river, and the cost in one table. Keep it under 1,800 euros.", m(172)),
        msg("th2", 2, "instinct", "I took the dates. The 14th is a Saturday, so I would fly out Tuesday the 11th and come back the next Monday. Room prices drop after the 16th.", m(120), "duet"),
        msg("th3", 3, "duet", "Three places near the river. The one by the tram is the best value, 118 euros a night. I put them in the board notes.\n\nI'll build the table next.", m(61), "muse"),
      ];
      t.msgOf = { 3: "th2", 4: "th3" };
      t.seenAt = now0 - 30 * MIN;
    },
    paused: () => {
      const m = (n: number) => now0 - n * MIN;
      const state = baseState(now0, "Gym plan for spring", "Build a three-day gym plan for spring for a beginner, with a progress table I can fill in each week.", ["duet", "instinct", "muse"], "duet", {
        status: "waiting_owner",
        waitReason: "checkpoint",
        startedAt: m(95),
        steps: [step(1, "List beginner-friendly exercises", "instinct", "done", now0), step(2, "Lay out three days", "duet", "done", now0), step(3, "Add a weekly progress table", "duet", "done", now0), step(4, "Write the warm-up", "muse", "todo", now0), step(5, "Review the whole plan once", null, "todo", now0), step(6, "File the result", "duet", "todo", now0)],
        budget: { turnsMax: 24, turnsUsed: 8, writesMax: 12, writesUsed: 2, perAgentMax: 10 },
        agentTurnsSinceOwner: 8,
        deadlineAt: now0 + 22 * 60 * MIN,
      });
      seedTask("task-gym", state, { log: [[m(95), { actor: "owner", via: "app", kind: "start" }], [m(2), { actor: "parley", kind: "checkpoint", detail: { reason: "checkpoint", turns: 8 } }]] });
    },
    spent: () => {
      const m = (n: number) => now0 - n * MIN;
      const state = baseState(now0, "Flat move paperwork", "Work out every form and date I need to move out of the flat by the end of the month: deposit, utilities, post redirect.", ["duet", "instinct", "muse", "dots"], "instinct", {
        status: "waiting_owner",
        waitReason: "budget_turns",
        startedAt: m(400),
        steps: [step(1, "List what the lease says about notice", "instinct", "done", now0), step(2, "Utilities: who to tell and when", "muse", "done", now0), step(3, "Post redirect and bank address", "duet", "done", now0), step(4, "Deposit return, with the dates", "instinct", "done", now0), step(5, "Check the inventory form", "duet", "todo", now0), step(6, "One page of dates and links", null, "todo", now0)],
        budget: { turnsMax: 24, turnsUsed: 24, writesMax: 12, writesUsed: 7, perAgentMax: 10 },
        agentTurnsSinceOwner: 3,
        deadlineAt: now0 + 3 * 24 * 60 * MIN,
      });
      seedTask("task-flat", state, { log: [[m(400), { actor: "owner", via: "app", kind: "start" }], [m(3), { actor: "parley", kind: "budget", detail: { reason: "budget_turns", turns: 24 } }]] });
    },
    review: () => {
      const m = (n: number) => now0 - n * MIN;
      const content = "# Quarterly taxes, ready to file\n\nEverything for the quarter is gathered. The two payments are due on the **15th**; the second is smaller because of the March refund.\n\n- Income: both invoices are matched to bank lines\n- Deductions: the home-office share is **14%**, as last quarter\n- Payment: one transfer, the reference is in the table\n\nNothing was sent anywhere. Check the figures, then file them yourself.";
      const state = baseState(now0, "Quarterly taxes checklist", "Gather what I need for the quarterly tax payment and tell me what to pay and when. Do not file anything.", ["duet", "instinct", "muse"], "duet", {
        status: "review",
        startedAt: m(260),
        steps: [step(1, "Match the invoices to the bank lines", "instinct", "done", now0), step(2, "Work out the home-office share", "muse", "done", now0), step(3, "Compute the two payments", "duet", "done", now0), step(4, "Write what to pay and when", "duet", "done", now0)],
        budget: { turnsMax: 24, turnsUsed: 19, writesMax: 12, writesUsed: 4, perAgentMax: 10 },
        deadlineAt: now0 + 5 * 60 * MIN * 60,
      });
      const t = seedTask("task-taxes", state, { log: [[m(260), { actor: "owner", via: "app", kind: "start" }], [m(7), { actor: "duet", via: "mcp", kind: "result" }]] });
      // FINISH: the owner's finish line and Duet's checks, so the reader shows Met, Not met and Not checked.
      t.doneWhen = [...FINISH_DEMO.doneWhen];
      t.result = { content, hash: hashOf(content), by: "duet", at: m(7), checks: FINISH_DEMO.checks.map((c) => ({ ...c })) };
    },
    stalled: () => {
      const m = (n: number) => now0 - n * MIN;
      const state = baseState(now0, "Newsletter draft", "Draft the December newsletter: three short items and a thank-you. Keep it warm and under 300 words.", ["duet", "dots"], "duet", {
        status: "running",
        startedAt: m(120),
        steps: [step(1, "Pick the three items", "duet", "done", now0), step(2, "Write the three items", "duet", "done", now0), step(3, "Write the thank-you note", "dots", "doing", now0, { updatedBy: "dots" }), step(4, "Trim to 300 words", "duet", "todo", now0)],
        budget: { turnsMax: 24, turnsUsed: 4, writesMax: 12, writesUsed: 1, perAgentMax: 10 },
        deadlineAt: now0 + 20 * 60 * MIN,
      });
      const t = seedTask("task-news", state, {
        log: [[m(120), { actor: "owner", via: "app", kind: "start" }], [m(52), { actor: "duet", via: "mcp", kind: "handoff", stepId: "s3", to: "dots", text: "Items are done. The thank-you note is yours." }], [m(50), { actor: "parley", kind: "stall", to: "dots" }]],
        tickets: [["dots", m(52), 2, { from: "duet", stepId: "s3" }]],
      });
      t.thread = [msg("th1", 1, "owner", "Draft the December newsletter: three short items and a thank-you. Keep it warm and under 300 words.", m(120)), msg("th2", 2, "duet", "Three items are in the board notes: the move, the garden, the book club. Dots, the thank-you note is yours.", m(52), "dots")];
      t.msgOf = { 2: "th2" };
    },
    done: () => {
      const m = (n: number) => now0 - n * MIN;
      const state = baseState(now0, "Reading list for December", "Suggest five short books for the holidays, one line each on why.", ["duet", "muse"], "muse", {
        status: "done",
        startedAt: m(3000),
        steps: [step(1, "Pick five short books", "muse", "done", now0), step(2, "One line on why for each", "duet", "done", now0), step(3, "File the list", "muse", "done", now0)],
        budget: { turnsMax: 24, turnsUsed: 9, writesMax: 12, writesUsed: 2, perAgentMax: 10 },
        deadlineAt: now0 - 1000 * MIN,
      });
      const t = seedTask("task-reading", state, { log: [[m(3000), { actor: "owner", via: "app", kind: "start" }], [m(2900), { actor: "owner", via: "app", kind: "accept", detail: { act: "accept" } }]] });
      t.endedAt = m(2900);
      t.endReason = "accepted";
      t.resultArtifactId = RESULT_CARD;
      t.seenAt = now0;
    },
  };
  // A council seed is the task a member's turns would leave in that round; the answers are the thread rows the server writes for them.
  const councilFrom = (kind: CouncilSeedKind) => () => {
    const c = councilSeed(kind, now0);
    const t = seedTask(c.id, c.state, { log: c.log, tickets: c.tickets });
    t.thread = c.thread;
    t.msgOf = c.msgOf;
    t.basisTurn = c.basisTurn;
    t.seenAt = now0 - 3 * MIN;
    if (c.result) t.result = { content: c.result.content, hash: hashOf(c.result.content), by: c.result.by, at: c.result.at };
  };
  for (const k of COUNCIL_SEEDS) seeds[k] = councilFrom(k);
  if (opts.seed === "council") COUNCIL_SEEDS.forEach((k) => seeds[k]!());
  else if (opts.seed === "all") ["spent", "paused", "review", "stalled", "done", "running"].forEach((k) => seeds[k]!());
  else if (opts.seed && opts.seed !== "none") seeds[opts.seed]!();
  // The seeded demo has one document the owner has kept from agents, so the mark can be seen.
  if (opts.seed && opts.seed !== "none") kept.set("config", true);

  const summaryOf = (t: DemoTask) => taskSummary(t.state, names(t));
  const liveLine = (t: DemoTask): string => {
    const n = names(t);
    const s = t.state;
    const counted = s.steps.filter((x) => x.status !== "skipped");
    const doneN = counted.filter((x) => x.status === "done").length;
    if (s.status === "waiting_owner") return taskWaitTitle(s, n) ?? TASK_COPY.card.nobody;
    if (s.status === "running") return taskSummary(s, n);
    if (s.status === "review") return taskNeedsSentence(s, null, n) ?? "";
    if (s.status === "done") return TASK_COPY.card.done;
    if (s.status === "stopped") return TASK_COPY.card.stopped;
    if (s.status === "expired") return taskFill(TASK_COPY.card.expired, { done: doneN, total: counted.length });
    return taskSummary(s, n);
  };

  /** `tasks.get().task.council`: the three rounds, who answered and who was named absent (round three has no absentees). */
  const councilViewOf = (t: DemoTask): TaskView["council"] => {
    const c = t.state.council;
    if (!c || t.state.type !== "council") return null;
    return {
      phase: c.phase,
      chair: c.chair,
      phaseStartedAt: c.phaseStartedAt,
      phaseEndsAt: c.phaseEndsAt,
      askEachRound: c.askEachRound,
      waitingForRound: t.state.status === "waiting_owner" && t.state.waitReason === "round",
      rounds: ([1, 2, 3] as const).map((phase) => ({ phase, answered: [...c.answered[phase]], absent: phase === 3 ? [] : [...c.absent[phase]] })),
      basisTurn: t.basisTurn,
    };
  };

  const viewOf = (t: DemoTask): TaskView => ({
    id: t.id,
    roomId: t.roomId,
    type: t.state.type,
    status: t.state.status,
    waitReason: t.state.waitReason,
    waitTitle: taskWaitTitle(t.state, names(t)),
    title: t.state.title,
    goal: t.state.goal,
    doneWhen: t.doneWhen,
    members: t.state.members,
    lead: t.state.lead,
    steps: t.state.steps,
    budget: t.state.budget,
    checkpointEvery: t.state.checkpointEvery,
    agentTurnsSinceOwner: t.state.agentTurnsSinceOwner,
    summary: summaryOf(t),
    deadlineAt: t.state.deadlineAt,
    startedAt: t.state.startedAt,
    createdAt: t.state.createdAt,
    updatedAt: t.updatedAt,
    endedAt: t.endedAt,
    endReason: t.endReason,
    cardMessageId: t.cardMessageId,
    resultArtifactId: t.resultArtifactId,
    resultMessageId: null,
    ownerSeenAt: t.seenAt,
    changed: t.updatedAt > (t.seenAt ?? 0),
    result: t.result ? { contentHash: t.result.hash, by: t.result.by, at: t.result.at, content: t.state.status === "review" ? t.result.content : null, checks: t.result.checks ?? [] } : null,
    version: 1,
    council: councilViewOf(t),
  });

  // What Accept shares with the room, by task: the demo's review task attaches two documents it made.
  const releases = new Map<string, TaskReleaseItem[]>();
  const releaseOf = (t: DemoTask): TaskReleaseItem[] =>
    t.state.status !== "review" || t.state.type === "council" ? [] : releases.get(t.id) ?? [{ artifactId: "rel-1", title: "Receipts by month", kind: "csv", author: "muse" }, { artifactId: "rel-2", title: "Deductions checklist", kind: "blocks", author: "instinct" }];
  const releaseHashOf = (items: TaskReleaseItem[]) => items.map((i) => i.artifactId).join(",") || "none";

  const pageOf = (t: DemoTask, before: { beforeN?: number; beforeSeq?: number } = {}): TaskPage => {
    const LOG_PAGE = 60;
    const rows = t.log.filter((e) => e.kind !== "refused" && (before.beforeN === undefined || e.n < before.beforeN));
    const slice = rows.slice(-LOG_PAGE);
    const thread = t.thread.filter((r) => before.beforeSeq === undefined || r.seq < before.beforeSeq);
    return {
      task: viewOf(t),
      tickets: openTickets(t).map((k) => ({ id: k.id, participant: k.participant, reason: k.reason, stepId: k.stepId ?? null, from: k.from ?? null, note: k.note ?? null, stallStage: k.stallStage, createdAt: k.createdAt, nudgedAt: k.nudgedAt })),
      logHasMore: rows.length > LOG_PAGE,
      refusedCount: t.log.filter((e) => e.kind === "refused").length,
      log: slice.map((e): TaskLogRow => ({ n: e.n, actor: e.actor, kind: e.kind, sentence: taskLogSentence(e, t.state, names(t)), text: e.text ?? null, to: e.to ?? null, stepId: e.stepId ?? null, messageId: t.msgOf[e.n] ?? null, createdAt: e.createdAt, sealed: e.sealed === true, phase: e.detail?.phase ?? null })),
      releaseOnAccept: releaseOf(t),
      releaseHash: releaseHashOf(releaseOf(t)),
      memberInfo: t.state.members.map((m) => ({ participant: m.participant, displayName: DISPLAY[m.participant] ?? m.participant, mode: PING_ONLY.has(m.participant) ? "ping" : "poller", usualGapMs: PING_ONLY.has(m.participant) ? null : 60 * MIN })),
      thread: thread.slice(-50).map((r) => {
        const n = Number(Object.keys(t.msgOf).find((k) => t.msgOf[Number(k)] === r.id));
        const row = Number.isFinite(n) ? slice.find((e) => e.n === n) : undefined;
        return { ...r, outcome: row ? taskLogSentence(row, t.state, names(t)) : null };
      }),
      threadHasMore: thread.length > 50,
    };
  };

  const cardOf = (t: DemoTask): TaskCardView => {
    const counted = t.state.steps.filter((s) => s.status !== "skipped");
    const doing = t.state.steps.find((s) => s.status === "doing" && s.owner !== null && s.owner !== "owner");
    const stalled = t.state.status === "running" ? openTickets(t).filter((k) => k.stallStage >= 2).sort((a, b) => a.createdAt - b.createdAt)[0] : undefined;
    const holder = t.state.status === "running" ? (doing?.owner ?? [...openTickets(t)].sort((a, b) => a.createdAt - b.createdAt)[0]?.participant ?? null) : null;
    // The server's shape, through the live mapper, so the demo and a deployment draw the same card.
    return cardFromServer({
      taskId: t.id,
      title: t.state.title,
      status: t.state.status,
      waitReason: t.state.waitReason,
      line: liveLine(t),
      done: counted.filter((s) => s.status === "done").length,
      total: counted.length,
      budget: t.state.budget,
      deadlineAt: t.state.deadlineAt,
      resultArtifactId: t.resultArtifactId,
      steps: t.state.steps.map((s) => ({ id: s.id, status: s.status })),
      holder,
      members: t.state.members.map((m) => m.participant),
      resultAt: t.result?.at ?? null,
      stalled: stalled ? { participant: stalled.participant, since: stalled.createdAt } : null,
      finish: taskFinishCount(t.doneWhen, t.result?.checks),
      council:
        t.state.council && t.state.type === "council"
          ? {
              phase: t.state.council.phase,
              phaseEndsAt: t.state.council.phaseEndsAt,
              askEachRound: t.state.council.askEachRound,
              waitingForRound: t.state.status === "waiting_owner" && t.state.waitReason === "round",
              answered: t.state.council.answered[t.state.council.phase].length,
              expected: taskCouncilExpected(t.state, t.state.council.phase).length,
            }
          : null,
    });
  };

  const needingRows = (): TaskNeedingRow[] => {
    const out: TaskNeedingRow[] = [];
    for (const t of tasks.values()) {
      const s = t.state;
      if (s.status !== "running" && s.status !== "waiting_owner" && s.status !== "review") continue;
      const base = { taskId: t.id, roomId: t.roomId, title: s.title, status: s.status, waitReason: s.waitReason };
      if (s.status !== "running") {
        const sentence = taskNeedsSentence(s, null, names(t));
        if (sentence) out.push({ ...base, kind: s.status === "review" ? "result" : "waiting", sentence, participant: null, stepId: null, at: t.updatedAt });
        continue;
      }
      const k = openTickets(t).filter((x) => x.stallStage >= 2).sort((a, b) => a.createdAt - b.createdAt)[0];
      if (!k) continue;
      const sentence = taskNeedsSentence(s, k.stepId !== undefined ? { participant: k.participant, stepId: k.stepId } : { participant: k.participant }, names(t));
      if (sentence) out.push({ ...base, kind: "stalled", sentence, participant: k.participant, stepId: k.stepId ?? null, at: k.createdAt });
    }
    return out.sort((a, b) => a.at - b.at);
  };

  const listOf = (roomId: string | null): TaskListItem[] =>
    [...tasks.values()]
      .filter((t) => t.state.status !== "draft" && (roomId === null || t.roomId === roomId))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((t) => ({
        id: t.id,
        roomId: t.roomId,
        title: t.state.title,
        type: t.state.type,
        status: t.state.status,
        waitReason: t.state.waitReason,
        members: t.state.members,
        lead: t.state.lead,
        summary: summaryOf(t),
        budget: t.state.budget,
        deadlineAt: t.state.deadlineAt,
        updatedAt: t.updatedAt,
        endedAt: t.endedAt,
        resultArtifactId: t.resultArtifactId,
        steps: t.state.steps.slice(0, 12).map((s) => ({ id: s.id, text: s.text, status: s.status })),
        council: t.state.council && t.state.type === "council" ? { phase: t.state.council.phase, waitingForRound: t.state.status === "waiting_owner" && t.state.waitReason === "round" } : null,
        ownerSeenAt: t.seenAt,
        changed: t.updatedAt > (t.seenAt ?? 0),
      }));

  /** Applies core's result the way the server's `applyOwnerResult` does: state, log rows, closed and new tickets. */
  const apply = (t: DemoTask, res: TaskOwnerResult, at: number, extra: Partial<DemoTask> = {}): void => {
    if (!res.ok) return refuse(res.code);
    t.state = res.state;
    for (const e of res.log) t.log.push({ ...e, createdAt: at });
    for (const id of res.cancelTickets) {
      const k = t.tickets.find((x) => x.id === id);
      if (k) k.status = "cancelled";
    }
    for (const n of res.newTickets) addTicket(t, n, at);
    Object.assign(t, extra);
    t.updatedAt = at;
    emit();
  };

  const get = (id: string): DemoTask => tasks.get(id) ?? refuse("NOT_FOUND");
  const act = (t: DemoTask): TaskAct => ({ taskId: t.id, status: t.state.status, waitReason: t.state.waitReason, deduped: false });
  /** One act per clientId: a retry returns the first result. */
  const once = async (clientId: string, run: () => TaskAct): Promise<TaskAct> => {
    const prior = done.get(clientId);
    if (prior) return { ...prior, deduped: true };
    const r = run();
    done.set(clientId, r);
    return r;
  };
  const active = () => [...tasks.values()].filter((t) => t.state.status === "running" || t.state.status === "waiting_owner" || t.state.status === "review").length;
  const daily = { total: 0, byAgent: {} };

  const backend: TasksBackend = {
    mode: "demo",
    watchEnabled: (cb) => sub(() => cb(enabled)),
    setEnabled: async (on) => {
      enabled = on;
      emit();
    },
    watchAgentReads: (cb) => sub(() => cb(agentReads)),
    setAgentReads: async (on) => {
      agentReads = on;
      emit();
    },
    keepFromAgents: async (id) => kept.get(id) ?? false,
    watchKept: (id, cb) => sub(() => cb(kept.get(id) ?? false)),
    setKeepFromAgents: async (id, keep) => {
      kept.set(id, keep);
      emit();
      return keep;
    },
    watchList: (roomId, cb) => sub(() => cb(listOf(roomId))),
    watchNeeding: (cb) => sub(() => cb(needingRows())),
    watchCard: (messageId, cb) =>
      sub(() => {
        const t = [...tasks.values()].find((x) => x.cardMessageId === messageId);
        cb(t ? cardOf(t) : null);
      }),
    watchPage: (id, cb) => sub(() => cb(tasks.has(id) ? pageOf(get(id)) : null)),
    olderPage: async (id, before) => (tasks.has(id) ? pageOf(get(id), before) : null),
    pingText: async (id, participant) => {
      const t = tasks.get(id);
      if (!t || !t.state.members.some((m) => m.participant === participant)) return null;
      const k = openTickets(t).find((x) => x.participant === participant);
      const mine = t.state.steps.find((s) => s.id === k?.stepId);
      const lines = [
        taskFill(TASK_COPY.ping.header, { title: t.state.title }),
        taskFill(TASK_COPY.ping.goal, { goal: t.state.goal }),
        mine ? taskFill(TASK_COPY.ping.yourStep, { step: mine.id.slice(1), text: mine.text }) : "",
        k ? taskFill(TASK_COPY.ping.yourTurn, { reason: k.reason === "handoff" ? "a hand-off" : k.reason }) : "",
        TASK_COPY.ping.board,
        ...t.state.steps.map((s, i) => `${i + 1}. ${s.text} (${TASK_COPY.status[s.status]}, ${s.owner ? (DISPLAY[s.owner] ?? s.owner) : TASK_COPY.status.unowned})`),
        taskFill(TASK_COPY.ping.reply, { step: mine ? mine.id.slice(1) : "N" }),
      ].filter(Boolean);
      return { text: lines.join("\n"), hasTurn: Boolean(k) };
    },

    create: async (draft: TaskDraft, roomId, clientId) =>
      once(clientId, () => {
        if (!enabled) refuse("TASKS_OFF");
        // A council carries no turns or checkpoint (its budget is 2N + 1); a work task carries both.
        const parsed = taskCreateInputSchema.safeParse(
          draft.type === "council"
            ? { title: draft.title, goal: draft.goal, type: "council", members: draft.members, lead: draft.lead, askEachRound: Boolean(draft.askEachRound), deadlineMs: draft.deadlineMs }
            : { title: draft.title, goal: draft.goal, type: "work", members: draft.members, lead: draft.lead, turnsMax: draft.turnsMax, checkpointEvery: draft.checkpointEvery, deadlineMs: draft.deadlineMs, ...(draft.doneWhen && draft.doneWhen.length > 0 ? { doneWhen: draft.doneWhen } : {}) },
        );
        if (!parsed.success) refuse("VALIDATION_ERROR");
        const input = parsed.success ? parsed.data : (null as never);
        const check = taskValidateCreate(input);
        if (!check.ok) return refuse(check.code);
        const at = Date.now();
        const id = `task-new-${nextId++}`;
        const t: DemoTask = { id, roomId: roomId ?? room, state: taskCreateState(input, check.settings, check.lead, at), tickets: [], log: [], thread: [], result: null, doneWhen: input.doneWhen ?? [], cardMessageId: null, endedAt: null, endReason: null, updatedAt: at, seenAt: null, resultArtifactId: null, msgOf: {}, basisTurn: null };
        tasks.set(id, t);
        emit();
        return act(t);
      }),
    start: async (id, clientId) =>
      once(clientId, () => {
        if (!enabled) refuse("TASKS_OFF");
        const t = get(id);
        const at = Date.now();
        const res = taskStart(t.state, at, active());
        if (!res.ok) return refuse(res.code);
        const cardMessageId = `task-card-${t.id}`;
        apply(t, res, at, { cardMessageId });
        t.thread.push(msg(`th-${t.id}-1`, 1, "owner", t.state.goal, at));
        const row = { taskId: t.id, messageId: cardMessageId, text: `Task: ${t.state.title}`, createdAt: at };
        cardSinks.forEach((s) => s(row));
        emit();
        return act(t);
      }),
    editBoard: async (id, edits: TaskBoardEdit[], clientId) =>
      once(clientId, () => {
        const t = get(id);
        apply(t, taskOwnerEditBoard(t.state, edits, Date.now()), Date.now());
        return act(t);
      }),
    post: async (id, text, to, clientId) =>
      once(clientId, () => {
        const t = get(id);
        if (!["running", "waiting_owner", "review"].includes(t.state.status)) refuse("NOT_ACTIVE");
        if (text.length > TASK_LIMITS.messageChars || !taskTextOk(text)) refuse("INVALID_TEXT");
        if (to !== null && !t.state.members.some((m) => m.participant === to)) refuse("NOT_MEMBER");
        const at = Date.now();
        t.thread.push(msg(`th-${t.id}-${t.thread.length + 1}`, t.thread.length + 1, "owner", text, at, to));
        const touched = taskOwnerTouch(t.state);
        t.log.push({ n: touched.logN + 1, actor: "owner", via: "app", kind: "message", text, ...(to ? { to } : {}), createdAt: at });
        t.state = { ...touched, logN: touched.logN + 1 };
        t.updatedAt = at;
        emit();
        return act(t);
      }),
    nudge: async (id, participant, clientId) =>
      once(clientId, () => {
        const t = get(id);
        if (t.state.status !== "running" && t.state.status !== "waiting_owner") refuse("NOT_ACTIVE");
        const k = openTickets(t).find((x) => x.participant === participant) ?? refuse("NO_TICKET");
        const at = Date.now();
        k.nudgedAt = at;
        k.stallStage = PING_ONLY.has(participant) ? 2 : 0;
        const touched = taskOwnerTouch(t.state);
        t.log.push({ n: touched.logN + 1, actor: "owner", via: "app", kind: "nudge", to: participant, ...(k.stepId ? { stepId: k.stepId } : {}), createdAt: at });
        t.state = { ...touched, logN: touched.logN + 1 };
        t.updatedAt = at;
        emit();
        return act(t);
      }),
    reassign: async (id, participant, stepId, clientId) =>
      once(clientId, () => {
        const t = get(id);
        apply(t, taskOwnerHandTo(t.state, participant, t.tickets.filter((k) => k.status === "open"), {}, Date.now(), stepId ?? undefined), Date.now());
        return act(t);
      }),
    extend: async (id, kind: ExtendKind, clientId) =>
      once(clientId, () => {
        const t = get(id);
        apply(t, taskOwnerExtend(t.state, kind, t.tickets.filter((k) => k.status === "open"), daily, {}), Date.now());
        return act(t);
      }),
    continueTask: async (id, clientId) =>
      once(clientId, () => {
        const t = get(id);
        // A council's labels are shuffled from the server's seed; core refuses to open a round without one.
        apply(t, taskOwnerContinue(t.state, t.tickets.filter((k) => k.status === "open"), daily, {}, Date.now(), t.state.type === "council" ? councilSeedNumber() : null), Date.now());
        return act(t);
      }),
    closeCouncilRound: async (id, clientId) =>
      once(clientId, () => {
        const t = get(id);
        if (t.state.type !== "council" || t.state.council === null) refuse("NOT_COUNCIL");
        const before = t.state;
        const at = Date.now();
        const closed = taskCouncilClose(before, before.council!.phase, t.tickets, at, councilSeedNumber(), true);
        // A round that is not open (waiting on the owner for something else, in review, ended) is a refusal, not a silent ok.
        if (closed.state === before) refuse("NO_ROUND");
        apply(t, { ok: true, state: closed.state, log: closed.log, newTickets: closed.newTickets, cancelTickets: closed.expireTickets }, at);
        return act(t);
      }),
    setCouncilBasis: async (id, turn, clientId) =>
      once(clientId, () => {
        const t = get(id);
        if (t.state.type !== "council") refuse("NOT_COUNCIL");
        if (t.endReason !== null || t.state.startedAt === null) refuse("TASK_ENDED");
        if (turn === null) {
          t.basisTurn = null;
        } else {
          const row = Number.isSafeInteger(turn) && turn >= 1 ? t.log.find((e) => e.n === turn) : undefined;
          if (!row || row.kind === "refused" || row.detail?.phase !== 1 || row.sealed !== true || !t.state.members.some((m) => m.participant === row.actor)) refuse("BAD_BASIS");
          t.basisTurn = turn;
        }
        t.updatedAt = Date.now();
        emit();
        return act(t);
      }),
    stop: async (id, clientId) =>
      once(clientId, () => {
        const t = get(id);
        const at = Date.now();
        apply(t, taskOwnerStop(t.state, t.tickets.filter((k) => k.status === "open")), at, { endedAt: at, endReason: "stopped" });
        return act(t);
      }),
    acceptResult: async (id, contentHash, clientId, releaseHash) =>
      once(clientId, () => {
        const t = get(id);
        if (t.state.status !== "review" || !t.result) refuse("NOT_REVIEW");
        if (t.result?.hash !== contentHash) refuse("HASH_MISMATCH");
        if (releaseHash === undefined) refuse("RELEASE_HASH_REQUIRED");
        if (releaseHash !== releaseHashOf(releaseOf(t))) refuse("RELEASE_CHANGED");
        const at = Date.now();
        apply(t, taskOwnerEnd(t.state, t.tickets.filter((k) => k.status === "open"), "accept"), at, { endedAt: at, endReason: "accepted", resultArtifactId: RESULT_CARD });
        return act(t);
      }),
    sendBack: async (id, note, clientId) =>
      once(clientId, () => {
        const t = get(id);
        apply(t, taskOwnerRevise(t.state, t.tickets.filter((k) => k.status === "open"), "send_back", note ?? undefined), Date.now(), { result: null });
        return act(t);
      }),
    wrapUp: async (id, clientId) =>
      once(clientId, () => {
        const t = get(id);
        apply(t, taskOwnerRevise(t.state, t.tickets.filter((k) => k.status === "open"), "wrap_up"), Date.now());
        return act(t);
      }),
    paste: async (id, participant, text, clientId) =>
      once(clientId, () => {
        if (!enabled) refuse("TASKS_OFF");
        const t = get(id);
        if (!t.state.members.some((m) => m.participant === participant)) refuse("NOT_MEMBER");
        if (text.length > TASK_LIMITS.messageChars || !taskTextOk(text)) refuse("INVALID_TEXT");
        const k = openTickets(t).find((x) => x.participant === participant) ?? refuse("NO_TICKET");
        const at = Date.now();
        k.status = "used";
        t.thread.push(msg(`th-${t.id}-${t.thread.length + 1}`, t.thread.length + 1, participant, text, at));
        const n = t.state.logN + 1;
        t.msgOf[n] = `th-${t.id}-${t.thread.length}`;
        t.log.push({ n, actor: participant, via: "paste", kind: "message", text: text.slice(0, TASK_LIMITS.logTextChars), createdAt: at });
        const b = t.state.budget;
        t.state = { ...t.state, logN: n, budget: { ...b, turnsUsed: b.turnsUsed + 1 }, agentTurns: { ...t.state.agentTurns, [participant]: (t.state.agentTurns[participant] ?? 0) + 1 } };
        t.updatedAt = at;
        emit();
        return act(t);
      }),
    takeOver: async (id, clientId) =>
      once(clientId, () => {
        const t = get(id);
        const at = Date.now();
        apply(t, taskOwnerEnd(t.state, t.tickets.filter((k) => k.status === "open"), "take_over"), at, { endedAt: at, endReason: "taken_over", result: null, resultArtifactId: RESULT_CARD });
        return act(t);
      }),
    markSeen: async (id) => {
      const t = tasks.get(id);
      if (!t || (t.seenAt ?? 0) >= t.updatedAt) return;
      t.seenAt = Date.now();
      emit();
    },
    demo: {
      seededCards: () => [...tasks.values()].filter((t) => t.cardMessageId).map((t) => ({ taskId: t.id, messageId: t.cardMessageId!, text: `Task: ${t.state.title}`, createdAt: t.state.startedAt ?? t.state.createdAt })),
      onCard: (cb) => {
        cardSinks.add(cb);
        return () => void cardSinks.delete(cb);
      },
      setRelease: (taskId, items) => void releases.set(taskId, items),
    },
  };
  return backend;
}

/** The app's one demo backend, seeded from the launch address (`?state=tasks`, `?state=tasks-review`, …). */
let singleton: TasksBackend | null = null;
export function getDemoTasks(): TasksBackend {
  if (!singleton) {
    const s = readLaunchParams().demoState;
    const seed = s === "tasks" ? "all" : s?.startsWith("tasks-") ? (s.slice(6) as DemoTasksOptions["seed"]) : "none";
    singleton = createDemoTasks({ seed: seed ?? "none" });
  }
  return singleton;
}
export function resetDemoTasks(): void {
  singleton = null;
}
