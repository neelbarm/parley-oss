// Ownership: What the app knows about Tasks and the one backend contract the demo and the
// live Convex implement: the owner's reads (each a small subscription), the owner's acts (each carries a clientId, so a retry is
// the same act), the two owner switches and "Keep from agents". Every view mirrors a `convex/tasks.ts` return; nothing here
// carries a raw id to the screen (ids are only handles for the next call).
import type { Preview, TaskBoardEdit, TaskBudget, TaskEndReason, TaskFinishCheck, TaskFinishCount, TaskMember, TaskStatus, TaskStep, TaskType, TaskWaitReason } from "@parley/core";

export type { TaskBoardEdit };

/** A council as the owner sees it (`tasks.get().task.council`): `rounds` is always three entries; the label map is never served. */
export type TaskCouncilPhase = 1 | 2 | 3;
export type TaskCouncilView = {
  phase: TaskCouncilPhase;
  chair: string;
  phaseStartedAt: number;
  phaseEndsAt: number;
  askEachRound: boolean;
  /** True while "Ask me before each round" waits on the owner's tap (`tasks.continue`). */
  waitingForRound: boolean;
  rounds: { phase: TaskCouncilPhase; answered: string[]; absent: string[] }[];
  /** The log number of the round-one answer the owner marked as the basis, or null. */
  basisTurn: number | null;
};

/** What `tasks.card` serves for a council: counts only, never words. */
export type TaskCardCouncil = { phase: TaskCouncilPhase; phaseEndsAt: number; askEachRound: boolean; waitingForRound: boolean; answered: number; expected: number };

export type TaskView = {
  id: string;
  roomId: string;
  type: TaskType;
  status: TaskStatus;
  waitReason: TaskWaitReason | null;
  /** Parley's sentence for a paused task ("8 turns in. Continue?"), null when it is not paused. */
  waitTitle: string | null;
  title: string;
  goal: string;
  /** FINISH: the owner's finish line ("Done when"); empty or absent when the owner wrote none (and from an older server). */
  doneWhen?: string[];
  members: TaskMember[];
  lead: string;
  steps: TaskStep[];
  budget: TaskBudget;
  checkpointEvery: number | null;
  agentTurnsSinceOwner: number;
  summary: string;
  deadlineAt: number;
  startedAt: number | null;
  createdAt: number;
  updatedAt: number;
  endedAt: number | null;
  endReason: TaskEndReason | null;
  cardMessageId: string | null;
  /** The result card once the task has ended (a `blocks` document); opens in the normal viewer. */
  resultArtifactId?: string | null;
  resultMessageId?: string | null;
  /** When the owner last opened the page (null: never), and whether the task moved after that. */
  ownerSeenAt?: number | null;
  changed?: boolean;
  /** The filed result; `content` is served while it waits for the owner, and Accept sends the hash of what the owner read. */
  result: { contentHash: string; by: string; at: number; content: string | null; /** Members with a landed turn (the row's `agentTurns`); absent from older servers. */ credited?: { handle: string; name: string }[]; /** FINISH: the filer's word on each line of `doneWhen`; a note is the agent's own, untrusted. */ checks?: TaskFinishCheck[] } | null;
  version: number;
  /** Null for a work task; absent from older servers. */
  council?: TaskCouncilView | null;
};

export type TaskTicketView = {
  id: string;
  participant: string;
  reason: string;
  stepId: string | null;
  from: string | null;
  note: string | null;
  stallStage: number;
  createdAt: number;
  nudgedAt: number | null;
};

/** One log row: Parley's own sentence; an agent's words only as the quoted `text`. */
export type TaskLogRow = {
  n: number;
  actor: string;
  kind: string;
  sentence: string;
  text: string | null;
  to: string | null;
  stepId: string | null;
  messageId?: string | null;
  createdAt: number;
  /** A council round-one or round-two answer: sealed from the other members (never from the owner). Absent from older servers. */
  sealed?: boolean;
  /** The council round this row belongs to. */
  phase?: TaskCouncilPhase | null;
};

/** `outcome` is Parley's sentence for what this turn did (null when its log row is not in the page). */
export type TaskThreadRow = { id: string; seq: number; author: string; authorType: "human" | "agent"; text: string; to: string | null; createdAt: number; outcome?: string | null };

/** How a member is reached: `mode` is "poller" (checks in on its own, with its usual gap), "ping" or "paste" (Parley sends nothing), or another mode. */
export type TaskMemberInfo = { participant: string; displayName: string; mode: string; usualGapMs: number | null };

export type TaskPage = {
  task: TaskView;
  tickets: TaskTicketView[];
  logHasMore: boolean;
  /** Turns Parley turned away: only ever a count. */
  refusedCount: number;
  log: TaskLogRow[];
  thread: TaskThreadRow[];
  threadHasMore: boolean;
  memberInfo?: TaskMemberInfo[];
  /** Exactly the documents Accept will share with the room (empty once ended), and the hash Accept sends back. */
  releaseOnAccept?: TaskReleaseItem[];
  releaseHash?: string;
};

export type TaskReleaseItem = { artifactId: string; title: string; kind: string; author: string };

export type TaskListItem = {
  id: string;
  roomId: string;
  title: string;
  type: TaskType;
  status: TaskStatus;
  waitReason: TaskWaitReason | null;
  members: TaskMember[];
  lead: string;
  summary: string;
  budget: TaskBudget;
  deadlineAt: number;
  updatedAt: number;
  endedAt: number | null;
  /** The board, compact, for the Playground miniature. */
  steps?: { id?: string; text: string; status: TaskStep["status"] }[];
  resultArtifactId?: string | null;
  ownerSeenAt?: number | null;
  /** The task moved after the owner last opened it. */
  changed?: boolean;
  /** A council's round, for the Playground row; null for a work task. Absent from older servers. */
  council?: { phase: TaskCouncilPhase; waitingForRound: boolean } | null;
};

export type TaskNeedingRow = {
  taskId: string;
  roomId: string;
  title: string;
  kind: "result" | "waiting" | "stalled";
  status: TaskStatus;
  waitReason: TaskWaitReason | null;
  sentence: string;
  participant: string | null;
  stepId: string | null;
  at: number;
};

/** What `tasks.card` serves for a room card (the live mapper drops skipped steps and folds blocked into to-do). */
export type TaskCardView = {
  taskId: string;
  title: string;
  status: TaskStatus;
  waitReason: TaskWaitReason | null;
  line: string;
  done: number;
  total: number;
  budget: TaskBudget;
  deadlineAt: number;
  steps?: ("done" | "doing" | "todo")[];
  holder?: string | null;
  members?: string[];
  resultAt?: number | null;
  /** Who filed the result (`resultProposal.by`), or null: the lead the card names, in review and after Accept. Absent from older servers. */
  lead?: string | null;
  /** Core's `presentPreview` of the filed result (null unless a result is filed): the room card draws it as a picture of the page. */
  resultPreview?: Preview | null;
  stalled?: { participant: string; since: number } | null;
  resultArtifactId?: string | null;
  /** The open round of a council (counts only), or null for a work task. Absent from older servers. */
  council?: TaskCardCouncil | null;
  /** FINISH: the owner's finish line counted against the filed result's checks (counts only), or null with no line. Absent from older servers. */
  finish?: TaskFinishCount | null;
};

/** The owner's create sheet (14.2). `deadlineMs` is a length of time, not a moment. */
export type TaskDraft = {
  /** "work" (a board of steps) or "council" (three rounds, a fixed 2N + 1 turns). Absent: work. */
  type?: TaskType;
  /** A council only: ask the owner before each round opens. */
  askEachRound?: boolean;
  title: string;
  goal: string;
  members: { participant: string; role?: string }[];
  lead: string;
  turnsMax: number;
  checkpointEvery: number | null;
  deadlineMs: number;
  /** FINISH: the owner's finish line, a work task only; left out when the owner wrote none. */
  doneWhen?: string[];
};

export type TaskAct = { taskId: string; status: TaskStatus; waitReason: TaskWaitReason | null; deduped: boolean };
export type ExtendKind = "turns" | "writes" | "deadline";

/** A refusal in the owner's words: the server's sentence (or a fixed one) and its code, never a stack or an echo of what was sent. */
export class TaskError extends Error {
  readonly code: string | null;
  constructor(message: string, code: string | null = null) {
    super(message);
    this.name = "TaskError";
    this.code = code;
  }
}

export type Unsub = () => void;

export type TasksBackend = {
  mode: "demo" | "live";
  // --- the owner switches
  watchEnabled: (cb: (on: boolean) => void) => Unsub;
  setEnabled: (on: boolean) => Promise<void>;
  watchAgentReads: (cb: (on: boolean) => void) => Unsub;
  setAgentReads: (on: boolean) => Promise<void>;
  // --- Keep from agents
  keepFromAgents: (artifactId: string) => Promise<boolean>;
  /** Follows one document's mark when its summary does not carry `ownerOnly`. */
  watchKept: (artifactId: string, cb: (kept: boolean) => void) => Unsub;
  setKeepFromAgents: (artifactId: string, keep: boolean) => Promise<boolean>;
  // --- reads
  watchList: (roomId: string | null, cb: (items: TaskListItem[]) => void) => Unsub;
  watchNeeding: (cb: (rows: TaskNeedingRow[]) => void) => Unsub;
  watchCard: (messageId: string, cb: (card: TaskCardView | null) => void) => Unsub;
  watchPage: (taskId: string, cb: (page: TaskPage | null) => void) => Unsub;
  /** One older page of the log (`beforeN`) or the thread (`beforeSeq`). */
  olderPage: (taskId: string, before: { beforeN?: number; beforeSeq?: number }) => Promise<TaskPage | null>;
  pingText: (taskId: string, participant: string) => Promise<{ text: string; hasTurn: boolean } | null>;
  // --- the owner's acts (each takes a clientId)
  create: (draft: TaskDraft, roomId: string | null, clientId: string) => Promise<TaskAct>;
  start: (taskId: string, clientId: string) => Promise<TaskAct>;
  editBoard: (taskId: string, edits: TaskBoardEdit[], clientId: string) => Promise<TaskAct>;
  post: (taskId: string, text: string, to: string | null, clientId: string) => Promise<TaskAct>;
  nudge: (taskId: string, participant: string, clientId: string) => Promise<TaskAct>;
  reassign: (taskId: string, participant: string, stepId: string | null, clientId: string) => Promise<TaskAct>;
  extend: (taskId: string, kind: ExtendKind, clientId: string) => Promise<TaskAct>;
  continueTask: (taskId: string, clientId: string) => Promise<TaskAct>;
  /** A council: closes the open round now; whoever has not answered is named absent. Refused: NO_ROUND, NOT_COUNCIL. */
  closeCouncilRound: (taskId: string, clientId: string) => Promise<TaskAct>;
  /** A council: marks a round-one answer (its log number) as the basis, or clears it with null. Refused: BAD_BASIS, NOT_COUNCIL, TASK_ENDED. */
  setCouncilBasis: (taskId: string, turn: number | null, clientId: string) => Promise<TaskAct>;
  stop: (taskId: string, clientId: string) => Promise<TaskAct>;
  /** `releaseHash` is the hash the page served with its release list, empty list included; the server refuses an Accept that carries none (`RELEASE_HASH_REQUIRED`). */
  acceptResult: (taskId: string, contentHash: string, clientId: string, releaseHash?: string) => Promise<TaskAct>;
  sendBack: (taskId: string, note: string | null, clientId: string) => Promise<TaskAct>;
  wrapUp: (taskId: string, clientId: string) => Promise<TaskAct>;
  paste: (taskId: string, participant: string, text: string, clientId: string) => Promise<TaskAct>;
  /** "Take it from here": the owner closes the task with the board as it stands and no agent result. */
  takeOver: (taskId: string, clientId: string) => Promise<TaskAct>;
  /** The owner opened the task page: stamps when the owner last looked (no clientId; it is idempotent). */
  markSeen: (taskId: string) => Promise<void>;
  /** Demo only: the card rows a started task writes into the demo room, and the seeds it starts with. */
  demo?: DemoTasksControls;
};

export type DemoTaskCardRow = { taskId: string; messageId: string; text: string; createdAt: number };
export type DemoTasksControls = {
  seededCards: () => DemoTaskCardRow[];
  onCard: (cb: (row: DemoTaskCardRow) => void) => Unsub;
  /** What Accept would share now (a test changes it to see RELEASE_CHANGED). */
  setRelease: (taskId: string, items: TaskReleaseItem[]) => void;
};
