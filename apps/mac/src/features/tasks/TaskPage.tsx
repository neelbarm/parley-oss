// Ownership: the task page — in the side pane, or the whole main pane (the expand button).
// A 52 px head (title, a dateline that says who it waits on), the Board / Thread / Log segments (⌘1 to ⌘3 inside the page), the body,
// and a dock ("Message the task") while it runs. The board carries the paused block, a result in review, the goal, the budget line and
// the steps; in the full page the log rides beside it, last five entries. Every sentence is Parley's; agent words are plain text.
import { Menu } from "@base-ui/react/menu";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { TASK_LIMITS, medianGapMs } from "@parley/core";
import { toast } from "sonner";
import { uiActions } from "../../app/uiStore";
import { useRoom } from "../../data/RoomContext";
import { IconButton, Segmented } from "../../ui/controls";
import { Icon } from "../../ui/icons";
import { PickMenu } from "../../ui/PickMenu";
import { CardLoading } from "../artifacts/Card";
import { gapWords } from "../presence/presenceModel";
import { BudgetLine, GoalBlock, StepRows, WaitLine } from "./Board";
import { LogView } from "./LogView";
import { PausedBlock } from "./PausedBlock";
import { ResultReview } from "./ResultReview";
import { ThreadView } from "./ThreadView";
import { waitingTurns } from "./taskBoard";
import { endedWords, isPingOnlyMode, nameOf, plain } from "./taskWords";
import { SkipProvider } from "./useSkipStep";
import { CouncilView } from "./CouncilView";
import { guardedAct, useTaskActions, useTaskBusy } from "./useTaskActions";
import { useTaskPage, useTasksPort } from "./useTasks";

type Segment = "board" | "thread" | "log";
const SEGMENTS = [
  { value: "board", label: "Board" },
  { value: "thread", label: "Thread" },
  { value: "log", label: "Log" },
] as const;
/** In the full page the log rides beside the board, so it is not a tab as well (one place for it at a time). */
const FULL_SEGMENTS = SEGMENTS.filter((x) => x.value !== "log");

const STATUS_WORDS: Record<string, string> = {
  draft: "not started",
  running: "running",
  waiting_owner: "paused for you",
  review: "result in review",
  done: "done",
  stopped: "stopped",
  expired: "expired",
};

export function TaskPage({ taskId, full, intent }: { taskId: string; full: boolean; intent: "send-back" | null }) {
  const data = useTaskPage(taskId);
  const roomName = useRoom((s) => s.rooms.find((r) => r.id === data?.task.roomId)?.name ?? s.roomName);
  const presence = useRoom((s) => s.presence);
  const participants = useRoom((s) => s.participants);
  const port = useTasksPort();
  const [segment, setSegment] = useState<Segment>("board");
  const [sendBackOpen, setSendBackOpen] = useState(intent === "send-back");
  // A result in review opens as the reader; the board, thread and log stay one tap away in the menu.
  const [showBoard, setShowBoard] = useState(false);
  const acts = useTaskActions(taskId);

  useEffect(() => {
    if (intent) uiActions.clearTaskIntent();
  }, [intent]);
  useEffect(() => {
    setSegment("board");
    setShowBoard(false);
  }, [taskId]);
  // The full page keeps its log in the rail: a log tab left over from the side pane goes back to the board.
  useEffect(() => {
    if (full) setSegment((s) => (s === "log" ? "board" : s));
  }, [full]);

  // How each member is reached comes from the task itself (`tasks.get` memberInfo), so a page opened from another room reads right.
  const info = data?.memberInfo;
  const pingOnly = (h: string) => {
    const mi = info?.find((m) => m.participant === h);
    return isPingOnlyMode(mi ? mi.mode : participants.find((p) => p.handle === h)?.mode);
  };
  const usualGap = (h: string) => {
    const mi = info?.find((m) => m.participant === h);
    const m = mi ? mi.usualGapMs : medianGapMs(presence?.facts.find((f) => f.participant === h)?.readGapsMs ?? []);
    return m === null || m === undefined ? null : gapWords(m);
  };
  const waiting = useMemo(
    () => (data ? waitingTurns(data.tickets, { status: data.task.status, pingOnly, usualGap }) : []),
    [data, presence, participants],
  );

  // The owner has the page open: say so once per change, so "changed since you looked" clears. Not an act (no clientId, nothing to retry).
  const changed = data?.task.changed === true;
  const seenFor = useRef<string | null>(null);
  useEffect(() => {
    if (!changed || !data || !port) return;
    const stamp = `${taskId}:${data.task.version}`;
    if (seenFor.current === stamp) return;
    seenFor.current = stamp;
    port.markSeen(taskId).catch(() => {
      seenFor.current = null;
    });
  }, [changed, data?.task.version, taskId, port]);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      // Escape inside a text field belongs to the field (it must not lose a half-written message with the page).
      const inField = e.target instanceof HTMLElement && e.target.closest("input, textarea, [contenteditable=true]") !== null;
      if (e.key === "Escape" && !e.defaultPrevented && !inField && !document.querySelector("[role=dialog],[role=menu],[role=alertdialog]")) uiActions.closeTask();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (!e.metaKey || e.altKey || e.ctrlKey) return;
    const seg = e.key === "1" ? "board" : e.key === "2" ? "thread" : e.key === "3" && !full ? "log" : null;
    if (seg) {
      e.preventDefault();
      setSegment(seg);
    }
  };

  const close = () => uiActions.closeTask();

  if (data === undefined) {
    return (
      <aside className="artifact-pane task-page" aria-label="Task" data-full={full || undefined}>
        <header className="pane-head">
          <Icon name="list-checks" size={16} className="pane-kind" />
          <span className="pane-title">Opening…</span>
          <span className="pane-spacer" />
          <IconButton icon="x" label="Close" shortcut="Esc" onClick={close} />
        </header>
        <div className="pane-body">
          <CardLoading label="Opening the task" />
        </div>
      </aside>
    );
  }
  if (data === null) {
    return (
      <aside className="artifact-pane task-page" aria-label="Task" data-full={full || undefined}>
        <header className="pane-head">
          <Icon name="list-checks" size={16} className="pane-kind" />
          <span className="pane-title">Unavailable</span>
          <span className="pane-spacer" />
          <IconButton icon="x" label="Close" shortcut="Esc" onClick={close} />
        </header>
        <div className="pane-body">
          <p className="pane-note">This task isn't available. Tasks are cleared 30 days after they end.</p>
        </div>
      </aside>
    );
  }

  const { task } = data;
  const active = task.status === "running" || task.status === "waiting_owner";
  const editable = active || task.status === "draft";
  const members = task.members.map((m) => m.participant);
  const stalledOn = waiting.find((w) => w.stage === 2);
  const councilNow = task.council && task.status === "running" ? `round ${task.council.phase} of 3` : null;
  const dateline = `a ${task.type === "council" ? "council" : "task"} in ${roomName}, ${stalledOn ? `waiting on ${stalledOn.name}` : (councilNow ?? STATUS_WORDS[task.status] ?? task.status)}`;
  const toggleFull = () => uiActions.setTaskFull(!full);

  const reading = task.status === "review" && task.result !== null && !showBoard;

  const board = (
    <>
      {task.type === "council" ? <CouncilView data={data} acts={acts} onReadVerdict={() => setShowBoard(false)} /> : (
        <>
          <PausedBlock data={data} acts={acts} />
          <GoalBlock data={data} />
          <BudgetLine data={data} />
          <StepRows data={data} acts={acts} waiting={waiting.filter((w) => w.ticket.stepId !== null && task.steps.some((s) => s.id === w.ticket.stepId))} editable={editable} />
          {waiting.filter((w) => w.ticket.stepId === null || !task.steps.some((s) => s.id === w.ticket.stepId)).map((w) => (
            <div key={w.ticket.id} className="task-loose-wait">
              <WaitLine w={w} acts={acts} members={members} info={data.memberInfo} />
            </div>
          ))}
        </>
      )}
      {!active && task.status !== "review" ? (
        <p className="task-ended">
          {endedWords(task.status)}.
          {task.resultArtifactId ? (
            <button type="button" className="link-btn task-result-link" onClick={() => uiActions.openArtifact(task.resultArtifactId!)}>
              Open the result
            </button>
          ) : null}
        </p>
      ) : null}
    </>
  );

  if (reading) {
    return (
      <SkipProvider taskId={taskId} acts={acts}>
        <aside className="artifact-pane task-page rd-pane" aria-labelledby="task-title" data-full={full || undefined} data-status={task.status} data-reader="true">
          <header className="pane-head task-head">
            <Icon name="circle-check" size={16} className="pane-kind" />
            <h2 id="task-title" className="pane-title">
              {plain(task.title)}
            </h2>
            <span className="pane-meta">Result</span>
            <span className="pane-spacer" />
            <IconButton icon={full ? "panel-right" : "maximize"} label={full ? "Back to the side pane" : "Open as a full page"} onClick={toggleFull} />
            <Menu.Root>
              <Menu.Trigger className="icon-btn" aria-label="Task actions">
                <Icon name="more" size={16} />
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Positioner className="positioner" side="bottom" align="end" sideOffset={6}>
                  <Menu.Popup className="menu-surface">
                    <Menu.Item className="menu-row" onClick={() => setShowBoard(true)}>
                      <Icon name="list-checks" size={16} /> Show the task board
                    </Menu.Item>
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
            <IconButton icon="x" label="Close" shortcut="Esc" onClick={close} />
          </header>
          <ResultReview data={data} acts={acts} sendBackOpen={sendBackOpen} onSendBackOpen={setSendBackOpen} layout={full ? "full" : "panel"} />
          {acts.confirmNode}
        </aside>
      </SkipProvider>
    );
  }

  return (
    <SkipProvider taskId={taskId} acts={acts}>
    <aside className="artifact-pane task-page" aria-labelledby="task-title" data-full={full || undefined} data-status={task.status} onKeyDown={onKeyDown}>
      <header className="pane-head task-head">
        <Icon name="list-checks" size={16} className="pane-kind" />
        <div className="task-head-text">
          <h2 id="task-title" className="pane-title">
            {plain(task.title)}
          </h2>
          <p className="task-dateline" data-testid="task-dateline">
            {dateline}
          </p>
        </div>
        <span className="pane-spacer" />
        <IconButton icon={full ? "panel-right" : "maximize"} label={full ? "Back to the side pane" : "Open as a full page"} onClick={toggleFull} />
        <Menu.Root>
          <Menu.Trigger className="icon-btn" aria-label="Task actions">
            <Icon name="more" size={16} />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner className="positioner" side="bottom" align="end" sideOffset={6}>
              <Menu.Popup className="menu-surface">
                {task.status === "review" && task.result ? (
                  <Menu.Item className="menu-row" onClick={() => setShowBoard(false)}>
                    <Icon name="circle-check" size={16} /> Back to the result
                  </Menu.Item>
                ) : null}
                {full ? null : (
                  <Menu.Item className="menu-row" onClick={() => setSegment("log")}>
                    <Icon name="history" size={16} /> Open the log
                  </Menu.Item>
                )}
                {active ? (
                  <>
                    {full ? null : <div className="menu-sep" />}
                    <Menu.Item className="menu-row is-destructive" onClick={acts.stop}>
                      <Icon name="x" size={16} /> Stop the task
                    </Menu.Item>
                  </>
                ) : null}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
        <IconButton icon="x" label="Close" shortcut="Esc" onClick={close} />
      </header>

      <div className="task-tabs">
        <Segmented label="Task view" value={segment} onChange={setSegment} options={full ? FULL_SEGMENTS : SEGMENTS} />
      </div>

      <div className={`pane-body task-body ${full ? "is-full" : ""}`}>
        <div className="task-main">
          {segment === "board" ? board : null}
          {segment === "thread" ? <ThreadView data={data} acts={acts} waiting={waiting} /> : null}
          {segment === "log" && !full ? <LogView data={data} /> : null}
        </div>
        {full ? (
          <aside className="task-rail" aria-label="Log">
            <h3 className="t-label-strong">Log</h3>
            <LogView data={data} limit={5} />
          </aside>
        ) : null}
      </div>

      {active ? <TaskDock taskId={taskId} members={members} /> : null}
      {acts.confirmNode}
    </aside>
    </SkipProvider>
  );
}

/** "Message the task": the owner's words into the thread, to everyone or to one member (Return sends, like the room's own box). */
function TaskDock({ taskId, members }: { taskId: string; members: string[] }) {
  const port = useTasksPort();
  const [text, setText] = useState("");
  const [to, setTo] = useState("");
  const busy = useTaskBusy(taskId);
  const over = text.length > TASK_LIMITS.messageChars;
  const ok = text.trim().length > 0 && !over;
  const send = async () => {
    if (!port || !ok) return;
    try {
      // One press is one act: Return and a click in the same breath, or a tap while offline, make one call (see `guardedAct`).
      const out = await guardedAct(port, taskId, { op: "post", text: text.trim(), ...(to ? { to } : {}) });
      if (out !== null) setText("");
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : "That didn't work. Try again.");
    }
  };
  return (
    <form
      className="task-dock"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <PickMenu
        className="task-to"
        label="To"
        side="top"
        value={to}
        onChange={setTo}
        options={[{ value: "", label: "Everyone" }, ...members.map((m) => ({ value: m, label: nameOf(m) }))]}
      />
      <input
        className="text-field task-dock-input"
        value={text}
        placeholder="Message the task"
        aria-label="Message the task"
        onChange={(e) => setText(e.target.value)}
      />
      <button type="submit" className="send-btn" disabled={!ok || busy} aria-label="Send">
        <Icon name="arrow-up" size={18} />
      </button>
      {over ? (
        <span className="field-error task-dock-over" role="status">
          {text.length - TASK_LIMITS.messageChars} characters over the limit
        </span>
      ) : null}
    </form>
  );
}
