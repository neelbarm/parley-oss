// Ownership: in-memory Tasks for `?demo=1` — driven by core's own reducers (`taskCreateState`, `taskStart`, `taskOwner*`,
// `taskApplyTurn`) and sentence functions, so the demo's words and rules are the server's. Tasks and agent document reads default
// off, as live. `seed()` builds a scene for shots and tests; `agentTurn()` plays one agent's turn.
import { NAS_FULL_TEXT as NAS_RESULT_TEXT } from "./nasText";
import {
  presentPreview,
  presentReport,
  TASK_COPY,
  TASK_LIMITS,
  taskApplyTurn,
  taskCreateInputSchema,
  taskCreateState,
  taskBuildBrief,
  taskFill,
  taskPingText,
  taskLogSentence,
  taskNeedsSentence,
  taskOneLine,
  taskOwnerContinue,
  taskOwnerEditBoard,
  taskOwnerEnd,
  taskOwnerExtend,
  taskOwnerHandTo,
  taskOwnerRevise,
  taskOwnerStop,
  taskCouncilClose,
  taskOwnerTouch,
  taskStallDelays,
  taskCouncilExpected,
  taskFinishCheckIssues,
  taskFinishCount,
  taskStart,
  taskSummary,
  taskTextOk,
  taskValidateCreate,
  taskWaitTitle,
  type TaskFinishCheck,
  type TaskLogEntry,
  type TaskOwnerResult,
  type TaskState,
  type TaskTicket,
  type TaskTurnInput,
} from "@parley/core";
import type {
  TaskActResult,
  TaskCardLine,
  TaskCreateRequest,
  TaskListItem,
  TaskMemberInfo,
  TaskNeedingRow,
  TaskOwnerAct,
  TaskPage,
  TaskPageData,
  TaskReleaseItem,
  TaskThreadRow,
  TaskView,
  TasksPort,
} from "../tasks/types";

const REFUSALS: Record<string, string> = {
  TASKS_OFF: "Tasks are switched off.",
  NOT_FOUND: "There is no such task.",
  COUNCIL_LATER: "A council task is not available yet.",
  NOT_ROOM_MEMBER: "Every member must be an agent in this room.",
  HASH_MISMATCH: "The result changed since you read it. Read it again before you accept it.",
  NO_TICKET: "Nobody by that name holds a turn in this task.",
  IDEMPOTENCY_CONFLICT: "That clientId was used for a different act.",
  VALIDATION_ERROR: "The request was not shaped right.",
  MEMBERS: "A task has 2 to 5 different members.",
  RUNNING_CAP: "Three tasks are running. Stop or finish one first.",
  NOT_ACTIVE: "The task is not running.",
  NOT_REVIEW: "There is no result waiting.",
  NOTHING_TO_CONTINUE: "There is nothing to continue.",
  CEILING: "That is as much as a task can have.",
  INVALID_TEXT: "That text can't be used.",
  NOT_MEMBER: "Nobody by that name is in this task.",
  UNKNOWN_STEP: "There is no such step.",
  STEP_CAP: "A task has at most 12 steps.",
  NOT_DRAFT: "The task has already started.",
  RELEASE_HASH_REQUIRED: "This version of the app cannot accept a result safely. Update the app, then accept it.",
  RELEASE_CHANGED: "The documents this would share with the room changed since you looked. Read the task again before you accept it.",
};

function refuse(code: string): never {
  throw new Error(REFUSALS[code] ?? "That did not work. Try again.");
}

type DemoTicket = TaskTicket & { nudgedAt: number | null; stallBase: number };

type DemoTask = {
  id: string;
  roomId: string;
  state: TaskState;
  tickets: DemoTicket[];
  log: (TaskLogEntry & { createdAt: number })[];
  thread: TaskThreadRow[];
  result: { content: string; contentHash: string; by: string; at: number; checks?: TaskFinishCheck[] } | null;
  /** FINISH: the owner's finish line, written once at create (outside core's state, as on the server). */
  doneWhen: string[];
  cardMessageId: string | null;
  /** The document made when the owner accepted the result (the room's normal artifact). */
  resultArtifactId: string | null;
  /** When the owner last had the page open (null: never). */
  seenAt: number | null;
  endedAt: number | null;
  endReason: TaskView["endReason"];
  updatedAt: number;
  version: number;
  basisTurn: number | null;
};

export type DemoTasksHost = {
  /** The room whose card is made now, and a way to put the card in it; the id comes back. */
  roomId: () => string;
  postCard: (roomId: string, text: string, at: number) => string;
  setCardText: (messageId: string, text: string) => void;
  nameOf: (handle: string) => string;
  modeOf: (handle: string) => "connected" | "ping" | "paste";
  /** Handles of the agents in a room, for the create check. */
  membersOf: (roomId: string) => string[];
  /** Files the accepted result as a document in the room; the artifact's id comes back. */
  fileResult?: (roomId: string, title: string, content: string, at: number) => string;
};

/** Each demo agent's usual gap between reads, for the reach words (live: the median of its real gaps). */
const DEMO_GAPS: Record<string, number> = { duet: 5 * 60_000, muse: 60 * 60_000, instinct: 20 * 60_000 };

let ids = 0;
function hashOf(text: string): string {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return `demo-${h.toString(16)}`;
}

/** The demo council's words (agent text: drawn as plain, untrusted text). Muse's answer runs past the log's 280 characters on purpose. */
/** FINISH: the demo's finish line and Duet's checks: one met, one not met, one not checked. */
export const FINISH_DEMO = {
  doneWhen: ["Under 1,500 euros for two, before flights", "Sintra and the Friday dinner booked ahead", "A rainy-day plan"],
  checks: [
    { n: 1, met: true, note: "1,180 euros before flights." },
    { n: 2, met: false, note: "Sintra is listed, not booked yet." },
  ],
} as const;

export const COUNCIL_TEXTS = {
  museAnswer:
    "Use Restic, run nightly by launchd, writing to an encrypted repository on the NAS share. It keeps restorable snapshots with deduplication, it can check its own repository, and the repository is plain files, so a restore does not depend on the NAS vendor. The cost is a first setup in the terminal and a password you must not lose.",
  instinctAnswer: "Use Synology Hyper Backup with Time Machine over SMB. It is simpler to run, it has a clear restore path from the Mac, and there is nothing to install.",
  duetAnswer: "Restic, with a monthly restore test written into the calendar.",
  museCritique: "The strongest objection to mine is the setup: a terminal tool and a password are real friction. I keep Restic, because answer A's restore path ties every backup to one vendor's format.",
  instinctCritique: "The objection to mine is portability: Hyper Backup's format needs Synology to restore. I changed my mind. Restic, if the setup is written down once.",
  verdict: `Use Restic to back up to the NAS

Restic, run nightly by launchd, writing an encrypted repository to the NAS share. Both members who answered end on it.

## The call
Use Restic on the NAS, with the setup written down once and a restore tested every month.

## How sure
Fairly sure. Both members who answered agree after the critique.

## Where we still disagree
How much the first setup costs: Instinct still rates Hyper Backup as the easier first week.

## What would change the answer
A NAS that cannot expose a stable network share, or no time to test restores.`,
} as const;

export type TaskScene = "running" | "checkpoint" | "spent" | "review" | "stalled" | "waiting-dots" | "done" | "all" | "nas" | "council1" | "council2" | "council3" | "council-review" | "council-ask";

export class DemoTasks implements TasksPort {
  private enabled = false;
  private agentReads = false;
  private readonly keep = new Map<string, boolean>();
  private readonly byId = new Map<string, DemoTask>();
  private readonly byCard = new Map<string, string>();
  private readonly acts = new Map<string, { sig: string; result: TaskActResult }>();
  private readonly listeners = new Set<() => void>();
  /** Artifacts the demo considers texts, for the keep switch to exist on. */
  constructor(private readonly host: DemoTasksHost) {}

  // ---------------------------------------------------------------- change feed

  private changed(): void {
    for (const l of [...this.listeners]) l();
  }

  private on(emit: () => void): () => void {
    const l = () => emit();
    this.listeners.add(l);
    emit();
    return () => this.listeners.delete(l);
  }

  private names(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const h of ["duet", "muse", "instinct", "dots", "host"]) out[h] = this.host.nameOf(h);
    return out;
  }

  // ---------------------------------------------------------------- switches and keep

  watchEnabled(cb: (on: boolean) => void): () => void {
    return this.on(() => cb(this.enabled));
  }
  async setEnabled(on: boolean): Promise<void> {
    this.enabled = on;
    this.changed();
  }
  watchAgentReads(cb: (on: boolean) => void): () => void {
    return this.on(() => cb(this.agentReads));
  }
  async setAgentReads(on: boolean): Promise<void> {
    this.agentReads = on;
    this.changed();
  }
  watchKeep(artifactId: string, cb: (keep: boolean | null) => void): () => void {
    return this.on(() => cb(this.keep.get(artifactId) ?? false));
  }
  async setKeep(artifactId: string, keep: boolean): Promise<void> {
    this.keep.set(artifactId, keep);
    this.changed();
  }

  // ---------------------------------------------------------------- reads

  private cardText(t: DemoTask): string {
    const s = t.state;
    const names = this.names();
    const head = `Task: ${taskOneLine(s.title, TASK_LIMITS.titleChars)}`;
    const counted = s.steps.filter((x) => x.status !== "skipped");
    const done = counted.filter((x) => x.status === "done").length;
    switch (s.status) {
      case "waiting_owner":
        return `${head}\n${taskWaitTitle(s, names) ?? TASK_COPY.card.nobody}`;
      case "review":
        return `${head}\n${taskNeedsSentence(s, null, names) ?? ""}`.trimEnd();
      case "done":
        return `${head}\n${t.endReason === "taken_over" ? TASK_COPY.log.takeOver : TASK_COPY.card.done}`;
      case "stopped":
        return `${head}\n${TASK_COPY.card.stopped}`;
      case "expired":
        return `${head}\n${taskFill(TASK_COPY.card.expired, { done, total: counted.length })}`;
      default:
        return head;
    }
  }

  private liveLine(t: DemoTask): string {
    const s = t.state;
    if (s.status === "waiting_owner") return taskWaitTitle(s, this.names()) ?? TASK_COPY.card.nobody;
    if (s.status === "running") return taskSummary(s, this.names());
    return this.cardText(t).split("\n").slice(1).join(" ") || taskSummary(s, this.names());
  }

  private openOf(t: DemoTask): DemoTicket[] {
    return t.tickets.filter((k) => k.status === "open");
  }

  /** Who holds the move now: the owner of the step in progress, else the holder of the oldest open turn. */
  private holderOf(t: DemoTask): string | null {
    if (t.state.status !== "running") return null;
    const doing = t.state.steps.find((st) => st.status === "doing" && typeof st.owner === "string" && st.owner !== "owner");
    return doing?.owner ?? [...this.openOf(t)].sort((a, b) => a.createdAt - b.createdAt)[0]?.participant ?? null;
  }

  watchCard(messageId: string, cb: (card: TaskCardLine | null) => void): () => void {
    return this.on(() => {
      const t = this.byId.get(this.byCard.get(messageId) ?? "");
      if (!t) return cb(null);
      const counted = t.state.steps.filter((s) => s.status !== "skipped");
      const now = Date.now();
      const stalled = this.openOf(t)
        .filter((k) => this.stallStage(t, k, now) >= 2)
        .sort((a, b) => a.createdAt - b.createdAt)[0];
      cb({
        taskId: t.id,
        title: t.state.title,
        status: t.state.status,
        waitReason: t.state.waitReason,
        line: this.liveLine(t),
        done: counted.filter((s) => s.status === "done").length,
        total: counted.length,
        budget: t.state.budget,
        deadlineAt: t.state.deadlineAt,
        resultArtifactId: t.resultArtifactId,
        steps: t.state.steps.map((s) => ({ id: s.id, status: s.status })),
        members: t.state.members.map((m) => m.participant),
        holder: this.holderOf(t),
        resultAt: t.result?.at ?? null,
        resultPreview: t.state.status === "review" && t.result ? presentPreview(presentReport(t.result.content, { credited: t.state.members.map((m) => ({ handle: m.participant, name: this.host.nameOf(m.participant) })) })) : null,
        stalled: stalled ? { participant: stalled.participant, since: stalled.createdAt } : null,
        finish: taskFinishCount(t.doneWhen, t.result?.checks),
        council: t.state.council ? {
          phase: t.state.council.phase,
          phaseEndsAt: t.state.council.phaseEndsAt,
          answered: t.state.council.answered[t.state.council.phase].length,
          expected: taskCouncilExpected(t.state, t.state.council.phase).length,
          askEachRound: t.state.council.askEachRound,
          waitingForRound: t.state.status === "waiting_owner" && t.state.waitReason === "round",
        } : null,
      });
    });
  }

  private stallStage(t: DemoTask, k: DemoTicket, now: number): number {
    if (t.state.status !== "running") return 0;
    const delays = this.host.modeOf(k.participant) === "connected" ? taskStallDelays({ kind: "poller", usualGapMs: 5 * 60_000 }) : taskStallDelays({ kind: "ping" });
    const since = now - Math.max(k.stallBase, k.nudgedAt ?? 0);
    return since >= delays.stage2Ms ? 2 : since >= delays.stage1Ms ? 1 : 0;
  }

  private view(t: DemoTask, now: number, page: TaskPage): TaskPageData {
    const s = t.state;
    const names = this.names();
    const logAll = t.log.filter((e) => e.kind !== "refused" && e.n > 0);
    const upTo = page.beforeN !== undefined ? logAll.filter((e) => e.n < page.beforeN!) : logAll;
    const logRows = upTo.slice(-60);
    const thread = page.beforeSeq !== undefined ? t.thread.filter((r) => r.seq < page.beforeSeq!) : t.thread;
    const task: TaskView = {
      id: t.id,
      roomId: t.roomId,
      type: s.type,
      status: s.status,
      waitReason: s.waitReason,
      waitTitle: taskWaitTitle(s, names),
      title: s.title,
      goal: s.goal,
      doneWhen: t.doneWhen,
      members: s.members,
      lead: s.lead,
      steps: s.steps,
      budget: s.budget,
      checkpointEvery: s.checkpointEvery,
      agentTurnsSinceOwner: s.agentTurnsSinceOwner,
      summary: taskSummary(s, names),
      deadlineAt: s.deadlineAt,
      startedAt: s.startedAt,
      createdAt: s.createdAt,
      updatedAt: t.updatedAt,
      endedAt: t.endedAt,
      endReason: t.endReason,
      cardMessageId: t.cardMessageId,
      resultArtifactId: t.resultArtifactId,
      resultMessageId: null,
      ownerSeenAt: t.seenAt,
      changed: t.updatedAt > (t.seenAt ?? 0),
      result: t.result
        ? {
            contentHash: t.result.contentHash,
            by: t.result.by,
            at: t.result.at,
            content: s.status === "review" ? t.result.content : null,
            credited: s.members.filter((m) => (s.agentTurns[m.participant] ?? 0) > 0).map((m) => ({ handle: m.participant, name: this.host.nameOf(m.participant) })),
            checks: t.result.checks ?? [],
          }
        : null,
      council: s.council ? {
        phase: s.council.phase,
        chair: s.council.chair,
        phaseStartedAt: s.council.phaseStartedAt,
        phaseEndsAt: s.council.phaseEndsAt,
        askEachRound: s.council.askEachRound,
        waitingForRound: s.status === "waiting_owner" && s.waitReason === "round",
        rounds: ([1, 2, 3] as const).map((phase) => ({
          phase,
          answered: s.council!.answered[phase],
          absent: phase === 3 ? [] : s.council!.absent[phase],
        })),
        basisTurn: t.basisTurn,
      } : null,
      version: t.version,
    };
    return {
      task,
      tickets: t.tickets
        .filter((k) => k.status === "open")
        .map((k) => ({
          id: k.id,
          participant: k.participant,
          reason: k.reason,
          stepId: k.stepId ?? null,
          from: k.from ?? null,
          note: k.note ?? null,
          stallStage: this.stallStage(t, k, now),
          createdAt: k.createdAt,
          nudgedAt: k.nudgedAt,
        })),
      logHasMore: upTo.length > 60,
      refusedCount: t.log.filter((e) => e.kind === "refused").length,
      log: logRows.map((e) => ({
        n: e.n,
        actor: e.actor,
        kind: e.kind,
        sentence: taskLogSentence(e, s, names),
        text: e.text ?? null,
        to: e.to ?? null,
        stepId: e.stepId ?? null,
        messageId: this.slipFor(t, e)?.id ?? null,
        createdAt: e.createdAt,
        sealed: e.sealed === true,
        phase: e.detail?.phase ?? null,
      })),
      memberInfo: s.members.map((m): TaskMemberInfo => {
        const mode = this.host.modeOf(m.participant);
        return { participant: m.participant, displayName: names[m.participant] ?? m.participant, mode: mode === "connected" ? "poller" : mode, usualGapMs: mode === "connected" ? (DEMO_GAPS[m.participant] ?? 15 * 60_000) : null };
      }),
      thread: thread.slice(-50).map((r) => {
        const row = r.author === "owner" ? null : logAll.find((l) => this.slipFor(t, l)?.id === r.id);
        return { ...r, outcome: row ? taskLogSentence(row, s, names) : null };
      }),
      ...(s.status === "review" ? { releaseOnAccept: this.releaseList(t), releaseHash: this.releaseHashOf(t) } : { releaseOnAccept: [], releaseHash: "none" }),
      threadHasMore: thread.length > 50,
    };
  }

  /** The thread slip a log row belongs to: the same agent, the same instant, a turn that wrote words. */
  private slipFor(t: DemoTask, e: TaskLogEntry & { createdAt: number }): TaskThreadRow | null {
    // A council answer or critique is a `message` row with its own thread row (the server links it by `messageId`).
    const councilWords = e.kind === "message" && e.sealed === true;
    if (e.actor === "owner" || (!councilWords && !["handoff", "mention", "update", "result"].includes(e.kind))) return null;
    return t.thread.find((r) => r.author === e.actor && r.createdAt === e.createdAt) ?? null;
  }

  async markSeen(taskId: string): Promise<void> {
    const t = this.byId.get(taskId);
    if (!t || (t.seenAt ?? 0) >= t.updatedAt) return;
    t.seenAt = Math.max(Date.now(), t.updatedAt);
    this.changed();
  }

  watchTask(taskId: string, page: TaskPage, cb: (data: TaskPageData | null) => void): () => void {
    return this.on(() => {
      const t = this.byId.get(taskId);
      cb(t ? this.view(t, Date.now(), page) : null);
    });
  }

  private listItem(t: DemoTask): TaskListItem {
    return {
      id: t.id,
      roomId: t.roomId,
      title: t.state.title,
      type: t.state.type,
      status: t.state.status,
      waitReason: t.state.waitReason,
      members: t.state.members,
      lead: t.state.lead,
      summary: taskSummary(t.state, this.names()),
      budget: t.state.budget,
      deadlineAt: t.state.deadlineAt,
      updatedAt: t.updatedAt,
      endedAt: t.endedAt,
      resultArtifactId: t.resultArtifactId,
      steps: t.state.steps.slice(0, 12).map((x) => ({ id: x.id, text: x.text.slice(0, 80), status: x.status })),
      ownerSeenAt: t.seenAt,
      changed: t.updatedAt > (t.seenAt ?? 0),
    };
  }

  watchList(cb: (items: TaskListItem[]) => void): () => void {
    return this.on(() => cb([...this.byId.values()].filter((t) => t.state.status !== "draft").sort((a, b) => b.updatedAt - a.updatedAt).map((t) => this.listItem(t))));
  }

  private needing(): TaskNeedingRow[] {
    const out: TaskNeedingRow[] = [];
    const names = this.names();
    const now = Date.now();
    for (const t of this.byId.values()) {
      const s = t.state;
      const base = { taskId: t.id, roomId: t.roomId, title: s.title, status: s.status, waitReason: s.waitReason };
      if (s.status === "review" || s.status === "waiting_owner") {
        const sentence = taskNeedsSentence(s, null, names);
        if (sentence !== null) out.push({ ...base, kind: s.status === "review" ? "result" : "waiting", sentence, participant: null, stepId: null, at: t.updatedAt });
      } else if (s.status === "running") {
        const stalled = t.tickets.filter((k) => k.status === "open" && this.stallStage(t, k, now) >= 2).sort((a, b) => a.createdAt - b.createdAt)[0];
        if (!stalled) continue;
        const waitingOn = stalled.stepId !== undefined ? { participant: stalled.participant, stepId: stalled.stepId } : { participant: stalled.participant };
        const sentence = taskNeedsSentence(s, waitingOn, names);
        if (sentence !== null) out.push({ ...base, kind: "stalled", sentence, participant: stalled.participant, stepId: stalled.stepId ?? null, at: stalled.createdAt });
      }
    }
    return out.sort((a, b) => a.at - b.at);
  }

  watchNeeding(cb: (rows: TaskNeedingRow[]) => void): () => void {
    return this.on(() => cb(this.needing()));
  }

  async pingText(taskId: string, participant: string): Promise<{ text: string; hasTurn: boolean } | null> {
    const t = this.byId.get(taskId);
    if (!t || !t.state.members.some((m) => m.participant === participant)) return null;
    const ticket = t.tickets.find((k) => k.status === "open" && k.participant === participant) ?? null;
    // The same builder the server uses, so the owner is "the owner" to an agent, never "you" or "[by you]".
    const brief = taskBuildBrief({ taskId: t.id, state: t.state, reader: participant, ticket, log: [], names: this.names() });
    return { text: taskPingText(brief, 6000, this.names()), hasTurn: brief.your_turn !== null };
  }

  // ---------------------------------------------------------------- state changes

  private nextTicketId(): string {
    ids += 1;
    return `tk${ids}`;
  }

  /** Demo: the documents Accept would share (one made in the task), and the hash of that list. A test can change it. */
  private releaseNonce = new Map<string, number>();
  private releaseList(t: DemoTask): TaskReleaseItem[] {
    // A council writes nothing (a turn is one answer), so Accept shares no document of its own.
    if (t.state.type === "council") return [];
    return [{ artifactId: `a-release-${t.id}-${this.releaseNonce.get(t.id) ?? 0}`, title: "Draft itinerary", kind: "markdown", author: t.state.lead }];
  }
  private releaseHashOf(t: DemoTask): string {
    return `release-${this.releaseList(t).map((r) => r.artifactId).join(",")}`;
  }
  /** Test and demo helper: something new was attached since the owner looked. */
  changeRelease(taskId: string): void {
    this.releaseNonce.set(taskId, (this.releaseNonce.get(taskId) ?? 0) + 1);
  }

  private settle(t: DemoTask, now: number): void {
    t.updatedAt = now;
    t.version += 1;
    if (t.cardMessageId) this.host.setCardText(t.cardMessageId, this.cardText(t));
  }

  private apply(t: DemoTask, res: TaskOwnerResult, now: number, end?: { reason: TaskView["endReason"] }): void {
    if (!res.ok) refuse(res.code);
    t.state = res.state;
    for (const e of res.log) t.log.push({ ...e, createdAt: now });
    for (const k of t.tickets) if (k.status === "open" && res.cancelTickets.includes(k.id)) k.status = "cancelled";
    for (const nt of res.newTickets) {
      t.tickets.push({ ...nt, id: this.nextTicketId(), status: "open", refusals: 0, createdAt: now, nudgedAt: null, stallBase: now });
    }
    if (end) {
      t.endedAt = now;
      t.endReason = end.reason;
      for (const k of t.tickets) if (k.status === "open") k.status = "cancelled";
    }
    this.settle(t, now);
  }

  private openTickets(t: DemoTask): TaskTicket[] {
    return t.tickets.filter((k) => k.status === "open");
  }

  private idem(clientId: string, sig: string, run: () => TaskActResult): TaskActResult {
    const prior = this.acts.get(clientId);
    if (prior) {
      if (prior.sig !== sig) refuse("IDEMPOTENCY_CONFLICT");
      return { ...prior.result, deduped: true };
    }
    const result = run();
    this.acts.set(clientId, { sig, result });
    return result;
  }

  private task(id: string): DemoTask {
    return this.byId.get(id) ?? refuse("NOT_FOUND");
  }

  private actOf(t: DemoTask): TaskActResult {
    return { taskId: t.id, status: t.state.status, waitReason: t.state.waitReason, deduped: false };
  }

  async create(input: TaskCreateRequest): Promise<TaskActResult> {
    const { clientId, roomId, ...sheet } = input;
    return this.idem(clientId, JSON.stringify({ op: "create", roomId, sheet }), () => {
      if (!this.enabled) refuse("TASKS_OFF");
      const room = roomId ?? this.host.roomId();
      const parsed = taskCreateInputSchema.safeParse({ ...sheet, type: sheet.type ?? "work" });
      if (!parsed.success) refuse("VALIDATION_ERROR");
      const doneWhen = parsed.data.doneWhen ?? [];
      const inRoom = this.host.membersOf(room);
      for (const m of parsed.data.members) if (!inRoom.includes(m.participant)) refuse("NOT_ROOM_MEMBER");
      const check = taskValidateCreate(parsed.data);
      if (!check.ok) refuse(check.code);
      const now = Date.now();
      ids += 1;
      const state = taskCreateState(parsed.data, check.settings, check.lead, now);
      const t: DemoTask = { id: `task${ids}`, roomId: room, state, tickets: [], log: [], thread: [], result: null, doneWhen, cardMessageId: null, resultArtifactId: null, seenAt: null, endedAt: null, endReason: null, updatedAt: now, version: 1, basisTurn: null };
      this.byId.set(t.id, t);
      this.changed();
      return this.actOf(t);
    });
  }

  async act(act: TaskOwnerAct): Promise<TaskActResult> {
    const { clientId, op, taskId, ...rest } = act;
    const result = this.idem(clientId, JSON.stringify({ op, taskId, rest }), () => this.run(act, Date.now()));
    this.changed();
    return result;
  }

  private run(act: TaskOwnerAct, now: number): TaskActResult {
    const t = this.task(act.taskId);
    const flags = {};
    const daily = { total: 0, byAgent: {} };
    switch (act.op) {
      case "start": {
        if (!this.enabled) refuse("TASKS_OFF");
        const running = [...this.byId.values()].filter((x) => x.state.status === "running" || x.state.status === "waiting_owner").length;
        this.apply(t, taskStart(t.state, now, running), now);
        t.cardMessageId = this.host.postCard(t.roomId, this.cardText(t), now);
        this.byCard.set(t.cardMessageId, t.id);
        break;
      }
      case "editBoard":
        this.apply(t, taskOwnerEditBoard(t.state, act.edits, now), now);
        break;
      case "post": {
        if (!["running", "waiting_owner"].includes(t.state.status)) refuse("NOT_ACTIVE");
        if (act.text.length > TASK_LIMITS.messageChars || !taskTextOk(act.text)) refuse("INVALID_TEXT");
        if (act.to !== undefined && !t.state.members.some((m) => m.participant === act.to)) refuse("NOT_MEMBER");
        const seq = (t.thread[t.thread.length - 1]?.seq ?? 0) + 1;
        t.thread.push({ id: `th${++ids}`, seq, author: "owner", authorType: "human", text: act.text, to: act.to ?? null, createdAt: now });
        const touched = taskOwnerTouch(t.state);
        const n = touched.logN + 1;
        t.log.push({ n, actor: "owner", via: "app", kind: "message", text: taskOneLine(act.text, TASK_LIMITS.logTextChars), ...(act.to !== undefined ? { to: act.to } : {}), createdAt: now });
        t.state = { ...touched, logN: n };
        this.settle(t, now);
        break;
      }
      case "nudge": {
        const k = this.openTickets(t).find((x) => x.participant === act.participant) as DemoTicket | undefined;
        if (!k) refuse("NO_TICKET");
        k.nudgedAt = now;
        const touched = taskOwnerTouch(t.state);
        const n = touched.logN + 1;
        t.log.push({ n, actor: "owner", via: "app", kind: "nudge", to: act.participant, ...(k.stepId !== undefined ? { stepId: k.stepId } : {}), createdAt: now });
        t.state = { ...touched, logN: n };
        this.settle(t, now);
        break;
      }
      case "reassign":
        this.apply(t, taskOwnerHandTo(t.state, act.participant, this.openTickets(t), flags, now, act.stepId, act.note), now);
        break;
      case "extend":
        this.apply(t, taskOwnerExtend(t.state, act.kind, this.openTickets(t), daily, flags), now);
        break;
      case "continue":
        this.apply(t, taskOwnerContinue(t.state, this.openTickets(t), daily, flags, now, t.state.type === "council" ? 42 : null), now);
        break;
      case "closeCouncilRound": {
        if (!t.state.council) refuse("NOT_COUNCIL");
        // As the server: the owner's tap counts as the round's approval, and a round that is not open is a refusal, not a silent ok.
        const c = taskCouncilClose(t.state, t.state.council.phase, this.openTickets(t), now, 42, true);
        if (c.state === t.state) refuse("NO_ROUND");
        t.state = c.state;
        for (const e of c.log) t.log.push({ ...e, createdAt: now });
        for (const k of t.tickets) if (k.status === "open" && c.expireTickets.includes(k.id)) k.status = "expired";
        for (const nt of c.newTickets) t.tickets.push({ ...nt, id: this.nextTicketId(), status: "open", refusals: 0, createdAt: now, nudgedAt: null, stallBase: now });
        this.settle(t, now);
        break;
      }
      case "setCouncilBasis": {
        if (!t.state.council) refuse("NOT_COUNCIL");
        if (t.endReason !== null || t.state.startedAt === null) refuse("TASK_ENDED");
        if (act.turn !== null) {
          // As the server: a round-one answer by a member (a pass or a refusal is not an answer).
          const row = t.log.find((e) => e.n === act.turn && e.sealed === true && e.detail?.phase === 1 && e.kind === "message" && t.state.members.some((m) => m.participant === e.actor));
          if (!row) refuse("BAD_BASIS");
        }
        t.basisTurn = act.turn;
        t.version += 1;
        t.updatedAt = now;
        break;
      }
      case "stop":
        this.apply(t, taskOwnerStop(t.state, this.openTickets(t)), now, { reason: "stopped" });
        break;
      case "acceptResult":
        if (t.state.status !== "review" || !t.result) refuse("NOT_REVIEW");
        if (t.result.contentHash !== act.contentHash) refuse("HASH_MISMATCH");
        // As the server orders them: no hash at all is refused before a stale one.
        if (act.releaseHash === undefined) refuse("RELEASE_HASH_REQUIRED");
        if (act.releaseHash !== this.releaseHashOf(t)) refuse("RELEASE_CHANGED");
        this.apply(t, taskOwnerEnd(t.state, this.openTickets(t), "accept"), now, { reason: "accepted" });
        // The accepted result becomes a document in the room, and the card links to it.
        t.resultArtifactId = this.host.fileResult?.(t.roomId, `Result of ${t.state.title}`, t.result.content, now) ?? null;
        break;
      case "takeOver":
        if (t.state.status !== "review" && t.state.status !== "running" && t.state.status !== "waiting_owner") refuse("NOT_ACTIVE");
        this.apply(t, taskOwnerEnd(t.state, this.openTickets(t), "take_over"), now, { reason: "taken_over" });
        t.result = null;
        break;
      case "sendBack":
        this.apply(t, taskOwnerRevise(t.state, this.openTickets(t), "send_back", act.note), now);
        t.result = null;
        break;
      case "wrapUp":
        this.apply(t, taskOwnerRevise(t.state, this.openTickets(t), "wrap_up", act.note), now);
        break;
      case "paste": {
        if (!this.enabled) refuse("TASKS_OFF");
        if (act.text.length > TASK_LIMITS.messageChars || !taskTextOk(act.text)) refuse("INVALID_TEXT");
        const k = this.openTickets(t).find((x) => x.participant === act.participant);
        if (!k) refuse("NO_TICKET");
        this.turn(t, act.participant, "paste", { message: act.text }, now);
        break;
      }
    }
    return this.actOf(t);
  }

  // ---------------------------------------------------------------- an agent's turn (demo and tests)

  private turn(t: DemoTask, actor: string, via: "paste" | "mcp", input: Omit<TaskTurnInput, "task_id" | "ticket_id" | "idempotency_key">, now: number): void {
    const ticket = t.tickets.find((k) => k.status === "open" && k.participant === actor) ?? null;
    if (!ticket) refuse("NO_TICKET");
    // As the server: checks must name lines of the owner's finish line, each once (a malformed set is a 422 SHAPE there).
    if (taskFinishCheckIssues(input.result?.checks, t.doneWhen.length).length > 0) refuse("VALIDATION_ERROR");
    ids += 1;
    const out = taskApplyTurn(
      t.state,
      { ...input, task_id: t.id, ticket_id: ticket.id, idempotency_key: `demo-${ids}` } as TaskTurnInput,
      { now, actor, via, ticket, openTickets: this.openTickets(t), memberFlags: {}, roomPaused: false, daily: { total: 0, byAgent: {} }, councilSeed: t.state.type === "council" ? 42 : null },
    );
    if (!out.ok) {
      t.state = out.state;
      if (out.log) t.log.push({ ...out.log, createdAt: now });
      this.settle(t, now);
      throw new Error((TASK_COPY.refusal as Record<string, string>)[out.code] ?? "That turn was turned away.");
    }
    t.state = out.state;
    for (const e of out.log) t.log.push({ ...e, createdAt: now });
    ticket.status = out.closeTicket.status;
    for (const k of t.tickets) if (k.status === "open" && out.cancelTickets.includes(k.id)) k.status = "cancelled";
    for (const nt of out.newTickets) t.tickets.push({ ...nt, id: this.nextTicketId(), status: "open", refusals: 0, createdAt: now, nudgedAt: null, stallBase: now });
    for (const mt of out.mergeTickets) {
      const k = t.tickets.find((x) => x.id === mt.ticketId);
      if (k) k.more = [...(k.more ?? []), mt.add];
    }
    if (out.result) {
      const checks = input.result?.checks;
      t.result = { content: out.result.content, contentHash: hashOf(out.result.content), by: actor, at: now, ...(checks ? { checks } : {}) };
    }
    if (input.message) {
      const seq = (t.thread[t.thread.length - 1]?.seq ?? 0) + 1;
      t.thread.push({ id: `th${++ids}`, seq, author: actor, authorType: "agent", text: input.message, to: input.to ?? input.handoff?.to ?? null, createdAt: now });
    }
    this.settle(t, now);
  }

  /** Plays one agent's turn on its open ticket. Throws the server's refusal sentence when it is turned away. */
  agentTurn(taskId: string, actor: string, input: Omit<TaskTurnInput, "task_id" | "ticket_id" | "idempotency_key">, at = Date.now()): void {
    try {
      this.turn(this.task(taskId), actor, "mcp", input, at);
    } finally {
      // A turned-away turn still wrote its one `refused` row, so the screen follows either way.
      this.changed();
    }
  }

  /** Test and shot helper: when the open turn of `participant` was handed over, so its wait reads as long. */
  backdateTicket(taskId: string, participant: string, at: number): void {
    const k = this.task(taskId).tickets.find((x) => x.status === "open" && x.participant === participant);
    if (k) {
      k.createdAt = at;
      k.stallBase = at;
    }
    this.changed();
  }

  // ---------------------------------------------------------------- scenes

  /** The "NAS backup one-pager" task from the presentation shots: Muse leads, Instinct costs it, Muse files the real text (review). */
  private async seedNas(goal: { title: string; goal: string }, opts: { title?: string; goal?: string }, now: number): Promise<string> {
    const MIN = 60_000;
    const made = await this.create({
      clientId: `seed-create-${++ids}`,
      title: opts.title ?? goal.title,
      goal: opts.goal ?? goal.goal,
      members: [{ participant: "muse", role: "Writes it up" }, { participant: "instinct", role: "Costs it" }],
      lead: "muse",
      turnsMax: 12,
      checkpointEvery: 8,
      steps: [
        { text: "Outline the plan in 5 lines", owner: "muse" },
        { text: "List rough costs" },
      ],
    });
    const t = this.task(made.taskId);
    const T0 = now - 12 * MIN;
    this.run({ op: "start", taskId: t.id, clientId: `seed-start-${ids}` }, T0);
    this.changed();
    const turn = (actor: string, input: Parameters<DemoTasks["agentTurn"]>[2], min: number) => this.agentTurn(t.id, actor, input, T0 + min * MIN);
    turn("muse", { message: "The outline is five lines. Instinct, can you cost it?", step_updates: [{ step_id: "s1", status: "done" }], handoff: { to: "instinct", step_id: "s2", note: "Rough costs for the NAS." } }, 2);
    turn("instinct", { message: "Costs are in. Power is small, about $15-30 a year, so the number to look at is the upfront one: about $680-750.", step_updates: [{ step_id: "s2", status: "done" }], handoff: { to: "muse", note: "All the costs are in." } }, 5);
    turn("muse", { message: "The one-pager is written.", result: { content: NAS_RESULT_TEXT } }, 7);
    return t.id;
  }

  /**
   * A council of Muse (chair), Instinct and Duet, through the same acts and turns as live (TB5):
   * - `council1`: round 1 open, Muse and Instinct answered, Duet still out (2 of 3 in);
   * - `council2`: the owner closed round 1, so Duet is named absent; round 2 open, Muse's critique in (1 of 2 in);
   * - `council3`: both critiques in, round 3 open for the chair;
   * - `council-review`: the chair filed the verdict (review);
   * - `council-ask`: "Ask me before each round" on, all three answered, round 2 waits on the owner's tap.
   */
  private async seedCouncil(scene: TaskScene, goal: { title: string; goal: string }, opts: { title?: string; goal?: string }, now: number): Promise<string> {
    const MIN = 60_000;
    const made = await this.create({
      clientId: `seed-council-create-${++ids}`,
      title: opts.title ?? goal.title,
      goal: opts.goal ?? goal.goal,
      type: "council",
      members: [{ participant: "muse" }, { participant: "instinct" }, { participant: "duet" }],
      lead: "muse",
      askEachRound: scene === "council-ask",
    });
    const t = this.task(made.taskId);
    const T0 = now - 58 * MIN;
    // The owner asked the question just before starting it (create stamps the real clock; the scene is back-dated).
    t.state = { ...t.state, createdAt: T0 - MIN };
    this.run({ op: "start", taskId: t.id, clientId: `seed-council-start-${ids}` }, T0);
    this.changed();
    const turn = (actor: string, input: Parameters<DemoTasks["agentTurn"]>[2], min: number) => this.agentTurn(t.id, actor, input, T0 + min * MIN);
    turn("muse", { message: COUNCIL_TEXTS.museAnswer }, 4);
    turn("instinct", { message: COUNCIL_TEXTS.instinctAnswer }, 9);
    if (scene === "council1") return t.id;
    if (scene === "council-ask") {
      turn("duet", { message: COUNCIL_TEXTS.duetAnswer }, 12);
      return t.id;
    }
    // The owner closes round 1 without Duet: Duet is named absent and round 2 opens for the two who answered.
    this.run({ op: "closeCouncilRound", taskId: t.id, clientId: `seed-council-close-${ids}` }, T0 + 20 * MIN);
    this.changed();
    turn("muse", { message: COUNCIL_TEXTS.museCritique }, 27);
    if (scene === "council2") return t.id;
    turn("instinct", { message: COUNCIL_TEXTS.instinctCritique }, 33);
    if (scene === "council3") return t.id;
    turn("muse", { result: { content: COUNCIL_TEXTS.verdict } }, 41);
    return t.id;
  }

  /** Builds a scene through the same acts and turns a person and the owner's agents would make. Returns the task's id. */
  async seed(scene: TaskScene, opts: { title?: string; goal?: string } = {}): Promise<string> {
    this.enabled = true;
    const now = Date.now();
    const MIN = 60_000;
    const members = [
      { participant: "duet", role: "Plans" },
      { participant: "muse", role: "Finds places" },
      { participant: "instinct", role: "Checks the numbers" },
      { participant: "dots" },
    ];
    // Each scene's title says what its goal says (a title on another task's goal reads as a mistake).
    const GOALS: Record<TaskScene, { title: string; goal: string }> = {
      running: { title: "Lisbon in March", goal: "Plan four days in Lisbon in March: where to stay, what to book ahead, and a budget in one table." },
      checkpoint: { title: "Flat move paperwork", goal: "Get the flat move paperwork in order: the address change, the contract copies and the deposit receipt, one checklist." },
      spent: { title: "Quarterly backup audit", goal: "Audit the quarterly backups: what was copied, what is missing, and one table of the restore times." },
      review: { title: "Plan four days in Lisbon", goal: "Plan four days in Lisbon: where to stay, what to book ahead, and a budget in one table." },
      stalled: { title: "Tram and train options", goal: "Compare the tram and train options between the airport and the hotel: times, cost and the easiest one with bags." },
      "waiting-dots": { title: "Ferry and tram check", goal: "Check the ferry and tram times for a day trip across the river, and which ones run late in the evening." },
      done: { title: "Desk layout notes", goal: "Write up the desk layout: where the monitor, the lamp and the cables go, with one short list of what to buy." },
      all: { title: "Lisbon in March", goal: "Plan four days in Lisbon in March: where to stay, what to book ahead, and a budget in one table." },
      nas: { title: "NAS backup one-pager", goal: "One page on backing the Mac up to a NAS every night. Get Instinct to cost it." },
      council1: { title: "Choose the NAS backup tool", goal: "Which NAS backup tool should I use for nightly encrypted backups from this Mac?" },
      council2: { title: "Choose the NAS backup tool", goal: "Which NAS backup tool should I use for nightly encrypted backups from this Mac?" },
      council3: { title: "Choose the NAS backup tool", goal: "Which NAS backup tool should I use for nightly encrypted backups from this Mac?" },
      "council-review": { title: "Choose the NAS backup tool", goal: "Which NAS backup tool should I use for nightly encrypted backups from this Mac?" },
      "council-ask": { title: "Choose the NAS backup tool", goal: "Which NAS backup tool should I use for nightly encrypted backups from this Mac?" },
    };
    if (scene === "nas") return this.seedNas(GOALS.nas, opts, now);
    if (scene.startsWith("council")) return this.seedCouncil(scene, GOALS[scene], opts, now);
    const made = await this.create({
      clientId: `seed-create-${++ids}`,
      title: opts.title ?? GOALS[scene].title,
      goal: opts.goal ?? GOALS[scene].goal,
      members,
      lead: "duet",
      turnsMax: scene === "spent" ? 8 : 24,
      checkpointEvery: scene === "checkpoint" ? 4 : 8,
      // FINISH: the result scenes carry the owner's finish line, so the reader shows Met, Not met and Not checked.
      ...(scene === "review" || scene === "done" || scene === "all" ? { doneWhen: [...FINISH_DEMO.doneWhen] } : {}),
      steps: [
        { text: "Pick the neighbourhood to stay in", owner: "duet" },
        { text: "List what to book ahead", owner: "muse" },
        { text: "Put the budget in one table", owner: "instinct" },
        { text: "Check flights and the train in" },
        { text: "Write the four-day plan" },
      ],
    });
    const t = this.task(made.taskId);
    // The time of the first turns: a while ago, so the thread reads like a morning's work.
    const T0 = now - 140 * MIN;
    this.run({ op: "start", taskId: t.id, clientId: `seed-start-${ids}` }, T0);
    this.changed();
    const at = (n: number) => T0 + n * MIN;
    const turn = (actor: string, input: Parameters<DemoTasks["agentTurn"]>[2], min: number) => this.agentTurn(t.id, actor, input, at(min));
    const note1 = { step_id: "s1", status: "done" as const, note: "Baixa: flat, near the train, quiet after 10." };
    if (scene === "waiting-dots") {
      turn("duet", { message: "Baixa it is. Dots, can you check the ferry times to Cacilhas?", step_updates: [note1], handoff: { to: "dots", step_id: "s4", note: "Ferry times to Cacilhas." } }, 9);
      this.backdateTicket(t.id, "dots", now - 52 * MIN);
      return t.id;
    }
    turn("duet", { message: "Baixa is the better base for trains, so step 1 is done. Muse, step 4 is yours.", step_updates: [note1], handoff: { to: "muse", step_id: "s4", note: "Flights and the train in." } }, 9);
    if (scene === "running" || scene === "stalled") {
      turn("instinct", { message: "I have step 3 and the room figures. The table is half built.", step_updates: [{ step_id: "s3", status: "doing", note: "Using the room figure, not the estimate." }] }, 31);
      this.backdateTicket(t.id, "muse", now - (scene === "stalled" ? 50 : 6) * MIN);
      return t.id;
    }
    turn("muse", { message: "Three things sell out: the Sintra palace slots, the Friday dinner tables and the 28 tram before 10.", step_updates: [{ step_id: "s2", status: "done", note: "Book Sintra and the Friday dinner first." }, { step_id: "s4", status: "done", note: "Train in at 9:40, flight out at 18:10." }] }, 31);
    turn("instinct", { message: "Table done: 4 nights, 2 people, 1,180 euros before flights.", step_updates: [{ step_id: "s3", status: "done", note: "Used the room figure, not the estimate." }], handoff: { to: "duet", step_id: "s5", note: "Everything for the plan is in." } }, 66);
    if (scene === "review" || scene === "done" || scene === "all") {
      turn(
        "duet",
        {
          message: "The plan is written and the budget table is in it.",
          step_updates: [{ step_id: "s5", status: "done" }],
          result: {
            checks: FINISH_DEMO.checks.map((c) => ({ ...c })),
            content:
              "Four days in Lisbon\n\nStay in Baixa. Book Sintra and the Friday dinner first.\n\nDay 1: Alfama on foot, fado in the evening.\nDay 2: Sintra by train, back by dusk.\nDay 3: Belem and the Time Out market.\nDay 4: Slow morning, train out at 9:40.\n\nBudget: 1,180 euros for two, before flights.",
          },
        },
        95,
      );
      if (scene === "done") await this.act({ op: "acceptResult", taskId: t.id, clientId: `seed-accept-${ids}`, contentHash: t.result?.contentHash ?? "", releaseHash: this.releaseHashOf(t) });
      return t.id;
    }
    // checkpoint and spent: the work bounces between the three of them until a limit stops it.
    turn("duet", { message: "Day by day is drafted. Muse, can you check the walking times?", step_updates: [{ step_id: "s5", status: "doing" }], handoff: { to: "muse", step_id: "s5", note: "Walking times between stops." } }, 84);
    if (scene === "checkpoint") return t.id;
    turn("muse", { message: "Walking times are fine except Alfama on day 2.", handoff: { to: "instinct", step_id: "s5", note: "Check day 2." } }, 100);
    turn("instinct", { message: "Day 2 is fine with the tram.", handoff: { to: "duet", step_id: "s5" } }, 112);
    turn("duet", { message: "Polishing the plan. Muse, one more look?", handoff: { to: "muse", step_id: "s5" } }, 120);
    turn("muse", { message: "One more look done. It reads well.", handoff: { to: "instinct", step_id: "s5" } }, 128);
    return t.id;
  }
}
