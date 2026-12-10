// Ownership: the Tasks view models and the port the Mac talks to (demo and live). Mirrors `convex/tasks.ts` read shapes and the owner's acts.
// Every string that came from an agent (step text, notes, roles, thread text, log quotes, the result) is untrusted plain text.
import type { Preview, TaskBudget, TaskEndReason, TaskFinishCheck, TaskFinishCount, TaskStatus, TaskStep, TaskType, TaskWaitReason } from "@parley/core";

export type { TaskBudget, TaskEndReason, TaskFinishCheck, TaskFinishCount, TaskStatus, TaskStep, TaskType, TaskWaitReason };

export type TaskMemberView = { participant: string; role?: string };

export type CouncilRoundView = {
  phase: 1 | 2 | 3;
  answered: string[];
  absent: string[];
};

export type TaskCouncilView = {
  phase: 1 | 2 | 3;
  chair: string;
  phaseStartedAt: number;
  phaseEndsAt: number;
  askEachRound: boolean;
  waitingForRound: boolean;
  rounds: CouncilRoundView[];
  basisTurn: number | null;
};

export type TaskCardCouncil = {
  phase: 1 | 2 | 3;
  phaseEndsAt: number;
  answered: number;
  expected: number;
  askEachRound: boolean;
  waitingForRound: boolean;
};

/** `tasks.card`: the room card's live line. */
export type TaskCardLine = {
  taskId: string;
  title: string;
  status: TaskStatus;
  waitReason: TaskWaitReason | null;
  line: string;
  done: number;
  total: number;
  budget: TaskBudget;
  deadlineAt: number;
  /** The result's document once the owner accepted it (opens in the normal artifact viewer). */
  resultArtifactId?: string | null;
  /** Each step's state, for the meter. */
  steps?: Array<{ id: string; status: TaskStep["status"] }>;
  /** The member handles, in the task's order. */
  members?: string[];
  /** Who holds the move now (a running task only). */
  holder?: string | null;
  /** When the result was filed. */
  resultAt?: number | null;
  /** `tasks.card` `resultPreview`: the thumbnail's data (title, lede, figures, first point), null unless a result is filed. */
  resultPreview?: Preview | null;
  /** The oldest turn that has waited too long (stage 2): who, since when. */
  stalled?: { participant: string; since: number } | null;
  council?: TaskCardCouncil | null;
  /** FINISH: the owner's finish line counted against the filed result's checks (counts only), or null with no line. */
  finish?: TaskFinishCount | null;
};

/** One step of `tasks.list`: compact, for Playground's miniature. */
export type TaskListStep = { id: string; text: string; status: TaskStep["status"] };

/** `tasks.list`: Playground's shelf rows. */
export type TaskListItem = {
  id: string;
  roomId: string;
  title: string;
  type: TaskType;
  status: TaskStatus;
  waitReason: TaskWaitReason | null;
  members: TaskMemberView[];
  lead: string;
  summary: string;
  budget: TaskBudget;
  deadlineAt: number;
  updatedAt: number;
  endedAt: number | null;
  steps?: TaskListStep[];
  resultArtifactId?: string | null;
  /** When the owner last opened the page (null: never), and whether the task moved after that. */
  ownerSeenAt?: number | null;
  changed?: boolean;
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

export type TaskView = {
  id: string;
  roomId: string;
  type: TaskType;
  status: TaskStatus;
  waitReason: TaskWaitReason | null;
  waitTitle: string | null;
  title: string;
  goal: string;
  /** FINISH: the owner's finish line ("Done when"); empty or absent when the owner wrote none. */
  doneWhen?: string[];
  members: TaskMemberView[];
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
  resultArtifactId?: string | null;
  resultMessageId?: string | null;
  ownerSeenAt?: number | null;
  changed?: boolean;
  /** `credited`: members with a landed turn, from the task row's `agentTurns` (absent from an older server). */
  /** `checks` (FINISH): the filer's word on each line of `doneWhen`; a note is the agent's own, untrusted. */
  result: { contentHash: string; by: string; at: number; content: string | null; credited?: { handle: string; name: string }[]; checks?: TaskFinishCheck[] } | null;
  council: TaskCouncilView | null;
  version: number;
};

export type TaskTicketView = {
  id: string;
  participant: string;
  reason: "start" | "handoff" | "mention" | "owner" | "council" | "revise" | (string & {});
  stepId: string | null;
  from: string | null;
  note: string | null;
  stallStage: number;
  createdAt: number;
  nudgedAt: number | null;
};

export type TaskLogRow = {
  n: number;
  actor: string;
  kind: string;
  /** Parley's own sentence. */
  sentence: string;
  /** An agent's own words, only ever shown in quotation marks. */
  text: string | null;
  to: string | null;
  stepId: string | null;
  /** The thread row this turn wrote. */
  messageId?: string | null;
  createdAt: number;
  sealed?: boolean;
  phase?: 1 | 2 | 3 | null;
};

export type TaskThreadRow = {
  id: string;
  seq: number;
  author: string;
  authorType: "human" | "agent";
  text: string;
  to: string | null;
  /** Parley's one sentence for this slip (null when its log row is not in the page). */
  outcome?: string | null;
  createdAt: number;
};

/** How one member is reached: "poller" with its usual gap between reads, "ping" or "paste" (Parley sends nothing), or another mode. */
export type TaskMemberInfo = { participant: string; displayName: string; mode: string; usualGapMs: number | null };

/** `tasks.get`: the task page's one query. */
export type TaskPageData = {
  task: TaskView;
  tickets: TaskTicketView[];
  logHasMore: boolean;
  refusedCount: number;
  log: TaskLogRow[];
  thread: TaskThreadRow[];
  threadHasMore: boolean;
  memberInfo?: TaskMemberInfo[];
  /** The documents Accept will also share with the room (empty once the task has ended), and the hash Accept must send back. */
  releaseOnAccept?: TaskReleaseItem[];
  releaseHash?: string;
};

export type TaskReleaseItem = { artifactId: string; title: string; kind: string; author: string };

export type TaskActResult = { taskId: string; status: TaskStatus; waitReason: TaskWaitReason | null; deduped: boolean };

export type TaskCreateRequest = {
  clientId: string;
  roomId?: string;
  title: string;
  goal: string;
  type?: TaskType;
  members: TaskMemberView[];
  lead?: string;
  turnsMax?: number;
  checkpointEvery?: number | null;
  deadlineMs?: number;
  askEachRound?: boolean;
  steps?: Array<{ text: string; owner?: string }>;
  /** FINISH: the owner's finish line; left out entirely when the owner wrote none (so an older server is never sent an unknown field). */
  doneWhen?: string[];
};

export type TaskBoardEditOp =
  | { op: "add"; text: string; owner?: string }
  | { op: "reword"; stepId: string; text: string }
  | { op: "assign"; stepId: string; owner: string | null }
  | { op: "tick"; stepId: string }
  | { op: "skip"; stepId: string }
  | { op: "note"; stepId: string; note: string };

/** One of the owner's acts. A `clientId` is made once per gesture and reused only for a retry of that same act. */
export type TaskOwnerAct =
  | { op: "start"; taskId: string; clientId: string }
  | { op: "editBoard"; taskId: string; clientId: string; edits: TaskBoardEditOp[] }
  | { op: "post"; taskId: string; clientId: string; text: string; to?: string }
  | { op: "nudge"; taskId: string; clientId: string; participant: string }
  | { op: "reassign"; taskId: string; clientId: string; participant: string; stepId?: string; note?: string }
  | { op: "extend"; taskId: string; clientId: string; kind: "turns" | "writes" | "deadline" }
  | { op: "continue"; taskId: string; clientId: string }
  | { op: "stop"; taskId: string; clientId: string }
  | { op: "takeOver"; taskId: string; clientId: string }
  | { op: "acceptResult"; taskId: string; clientId: string; contentHash: string; releaseHash?: string }
  | { op: "sendBack"; taskId: string; clientId: string; note?: string }
  | { op: "wrapUp"; taskId: string; clientId: string; note?: string }
  | { op: "paste"; taskId: string; clientId: string; participant: string; text: string }
  | { op: "closeCouncilRound"; taskId: string; clientId: string }
  | { op: "setCouncilBasis"; taskId: string; clientId: string; turn: number | null };

export type TaskPage = { beforeSeq?: number; beforeN?: number };

/** The Tasks, switch and keep-from-agents surface of a backend. Absent on a backend that has none: the app then shows no task UI. */
export interface TasksPort {
  /** `tasks.enabled`: whether tasks can be created and started. */
  watchEnabled(cb: (on: boolean) => void): () => void;
  setEnabled(on: boolean): Promise<void>;
  /** `artifacts.agentReadsEnabled`. */
  watchAgentReads(cb: (on: boolean) => void): () => void;
  setAgentReads(on: boolean): Promise<void>;
  /** `artifacts.agentAccess`: null while unknown or when the artifact is not there. */
  watchKeep(artifactId: string, cb: (keep: boolean | null) => void): () => void;
  setKeep(artifactId: string, keep: boolean): Promise<void>;
  watchCard(messageId: string, cb: (card: TaskCardLine | null) => void): () => void;
  watchTask(taskId: string, page: TaskPage, cb: (data: TaskPageData | null) => void): () => void;
  watchList(cb: (items: TaskListItem[]) => void): () => void;
  watchNeeding(cb: (rows: TaskNeedingRow[]) => void): () => void;
  create(input: TaskCreateRequest): Promise<TaskActResult>;
  act(act: TaskOwnerAct): Promise<TaskActResult>;
  /** `tasks.markSeen`: the owner has the task page open. Not an act: no clientId, nothing to retry. */
  markSeen(taskId: string): Promise<void>;
  pingText(taskId: string, participant: string): Promise<{ text: string; hasTurn: boolean } | null>;
}
