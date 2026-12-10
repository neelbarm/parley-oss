// Ownership: the board — the goal, the budget line, and the steps as ruled rows: a box
// (done, doing, to do, blocked), the text, a meta, the owner's dot, the last note. The owner's edits: add, reword (click or E), hand over
// (the dot or H), tick (Space), skip (Delete, with a 6-second undo). Every one has a menu path; nothing needs a drag.
// Step text and notes are agent words: plain text only.
import { Menu } from "@base-ui/react/menu";
import { TASK_COPY, TASK_LIMITS, taskLineOk } from "@parley/core";
import { useRef, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import type { TaskMemberInfo, TaskPageData, TaskStep } from "../../data/tasks/types";
import { Dot } from "../../ui/Dot";
import { Icon } from "../../ui/icons";
import { formatClock } from "../../ui/time";
import { useRunnerWaitSentence } from "../runner/useRunner";
import { HandToMenu } from "./HandToMenu";
import { meterParts, stepMeta, type WaitingTurn } from "./taskBoard";
import { budgetLine, nameOf, plain, stepNo } from "./taskWords";
import type { useTaskActions } from "./useTaskActions";
import { useSkipper } from "./useSkipStep";

type Acts = ReturnType<typeof useTaskActions>;

export function BudgetLine({ data }: { data: TaskPageData }) {
  const b = data.task.budget;
  const parts = meterParts(b.turnsUsed, b.turnsMax);
  return (
    <div className="task-budget" data-testid="task-budget">
      <span className="task-bmeter" role="img" aria-label={`${b.turnsUsed} of ${b.turnsMax} turns used`}>
        {Array.from({ length: 8 }, (_, i) => (
          <i key={i} className={i < parts ? "is-on" : ""} />
        ))}
      </span>
      <p className="task-budget-line">{budgetLine(b, data.task.deadlineAt)}</p>
      <span className="task-readout tabular" aria-hidden="true">
        {b.turnsUsed}/{b.turnsMax}
      </span>
    </div>
  );
}

function Box({ step }: { step: TaskStep }) {
  return (
    <span className={`step-box is-${step.status}`} aria-hidden="true">
      {step.status === "done" ? <Icon name="check" size={12} stroke={2} /> : null}
      {step.status === "doing" && step.owner ? <Dot handle={step.owner} size={6} /> : null}
    </span>
  );
}

export function StepRows({ data, acts, waiting, editable }: { data: TaskPageData; acts: Acts; waiting: WaitingTurn[]; editable: boolean }) {
  const { task } = data;
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState("");
  const skipper = useSkipper();
  const skipping = skipper?.pending ?? new Set<string>();
  const listRef = useRef<HTMLUListElement>(null);

  const counted = task.steps.filter((s) => s.status !== "skipped");
  const doneCount = counted.filter((s) => s.status === "done").length;
  const members = task.members.map((m) => m.participant);

  const startEdit = (s: TaskStep) => {
    if (!editable || s.status === "done") return;
    setDraft(plain(s.text));
    setEditing(s.id);
  };
  const saveEdit = async (s: TaskStep) => {
    const text = draft.trim();
    setEditing(null);
    if (!text || text === plain(s.text)) return;
    if (!taskLineOk(text) || text.length > TASK_LIMITS.stepTextChars) return void toast.error("That text can't be used for a step.");
    await acts.run({ op: "editBoard", edits: [{ op: "reword", stepId: s.id, text }] });
  };
  const tick = (s: TaskStep) => {
    if (!editable || s.status === "done" || s.status === "skipped") return;
    void acts.run({ op: "editBoard", edits: [{ op: "tick", stepId: s.id }] });
  };
  /** Skip waits six seconds so the owner can take it back; the page makes it at the end of the time or when it closes (see `useSkipStep`). */
  const skip = (s: TaskStep) => {
    if (!editable || s.status === "done" || s.status === "skipped") return;
    skipper?.skip(s.id);
  };
  const add = async () => {
    const text = adding.trim();
    if (!text) return;
    if (!taskLineOk(text) || text.length > TASK_LIMITS.stepTextChars) return void toast.error("That text can't be used for a step.");
    if (await acts.run({ op: "editBoard", edits: [{ op: "add", text }] })) setAdding("");
  };

  const onRowKey = (e: KeyboardEvent<HTMLLIElement>, s: TaskStep) => {
    if ((e.target as HTMLElement).closest("input, textarea, button, [role=menu]")) return;
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>("li.step-row") ?? [])];
    const i = rows.indexOf(e.currentTarget);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
    } else if (e.key === " ") {
      e.preventDefault();
      tick(s);
    } else if (e.key === "e" || e.key === "E") {
      e.preventDefault();
      startEdit(s);
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      skip(s);
    } else if (e.key === "h" || e.key === "H") {
      e.preventDefault();
      e.currentTarget.querySelector<HTMLElement>("[data-hand]")?.click();
    } else if (e.key === "p" || e.key === "P") {
      const w = waiting.find((x) => x.ticket.stepId === s.id);
      if (w) acts.pingOrNudge(w.ticket.participant, data.memberInfo?.find((m) => m.participant === w.ticket.participant)?.mode);
    }
  };

  return (
    <section className="task-steps" aria-label="Steps">
      <div className="task-steps-head">
        <h3 className="t-label-strong">Steps</h3>
        <span className="tabular task-count">
          {doneCount} of {counted.length} done
        </span>
      </div>
      <ul className="task-step-list" ref={listRef}>
        {task.steps.length === 0 ? <li className="task-empty">No steps yet. The agents will add them as they go.</li> : null}
        {task.steps.map((s) => {
          const w = waiting.find((x) => x.ticket.stepId === s.id);
          const pending = skipping.has(s.id);
          const meta = stepMeta(s, w?.stage === 2);
          const ownerName = s.owner ? (s.owner === "owner" ? "you" : nameOf(s.owner)) : null;
          const label = `${plain(s.text)}. ${s.status === "done" ? "Done" : s.status === "doing" ? "Being done" : s.status === "blocked" ? "Blocked" : s.status === "skipped" ? "Skipped" : "To do"}${ownerName ? ` by ${ownerName}` : ""}. ${stepNo(s.id)} of ${task.steps.length}.`;
          return (
            <li
              key={s.id}
              className={`step-row is-${s.status} ${pending ? "is-pending" : ""}`}
              tabIndex={0}
              aria-label={label}
              data-step={stepNo(s.id)}
              onKeyDown={(e) => onRowKey(e, s)}
            >
              <div className="step-main">
                <button type="button" className="step-tick" aria-label={s.status === "done" ? `Step ${stepNo(s.id)} is done` : `Mark step ${stepNo(s.id)} done`} disabled={!editable || s.status === "done" || s.status === "skipped"} onClick={() => tick(s)}>
                  <Box step={s} />
                </button>
                {editing === s.id ? (
                  <input
                    className="text-field step-edit"
                    value={draft}
                    autoFocus
                    maxLength={TASK_LIMITS.stepTextChars}
                    aria-label={`Step ${stepNo(s.id)}`}
                    onChange={(e) => setDraft(e.target.value)}
                    onBlur={() => void saveEdit(s)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void saveEdit(s);
                      if (e.key === "Escape") {
                        e.stopPropagation();
                        setEditing(null);
                      }
                    }}
                  />
                ) : (
                  <button type="button" className="step-text" disabled={!editable || s.status === "done"} onClick={() => startEdit(s)} title={editable && s.status !== "done" ? "Click to reword" : undefined}>
                    {plain(s.text)}
                  </button>
                )}
                {meta ? <span className="step-meta tabular">{meta}</span> : null}
                {editable && s.status !== "done" && s.status !== "skipped" ? (
                  <span className="step-owner" data-hand>
                    <HandToMenu
                      members={members}
                      stepId={s.id}
                      exclude={s.owner}
                      info={data.memberInfo}
                      disabled={acts.busy}
                      onPick={(p) => void acts.handTo(p, s.id)}
                      trigger={s.owner && s.owner !== "owner" ? <Dot handle={s.owner} /> : <Icon name="user-plus" size={14} />}
                    />
                  </span>
                ) : s.owner && s.owner !== "owner" ? (
                  <span className="step-owner" aria-hidden="true">
                    <Dot handle={s.owner} />
                  </span>
                ) : (
                  <span className="step-owner is-empty" aria-hidden="true" />
                )}
                {editable && s.status !== "done" && s.status !== "skipped" ? (
                  <Menu.Root>
                    <Menu.Trigger className="icon-btn icon-btn-compact step-more" aria-label={`More for step ${stepNo(s.id)}`}>
                      <Icon name="more" size={14} />
                    </Menu.Trigger>
                    <Menu.Portal>
                      <Menu.Positioner className="positioner" side="bottom" align="end" sideOffset={6}>
                        <Menu.Popup className="menu-surface">
                          <Menu.Item className="menu-row" onClick={() => startEdit(s)}>
                            <Icon name="pencil" size={16} /> Reword
                            <span className="menu-row-hint">E</span>
                          </Menu.Item>
                          <Menu.Item className="menu-row" onClick={() => tick(s)}>
                            <Icon name="check" size={16} /> Mark done
                            <span className="menu-row-hint">Space</span>
                          </Menu.Item>
                          <Menu.Item className="menu-row" onClick={() => window.setTimeout(() => listRef.current?.querySelector<HTMLElement>(`[data-step="${stepNo(s.id)}"] [data-hand] button`)?.click(), 0)}>
                            <Icon name="user-plus" size={16} /> {TASK_COPY.actions.handTo}
                            <span className="menu-row-hint">H</span>
                          </Menu.Item>
                          <Menu.Item className="menu-row" onClick={() => skip(s)}>
                            <Icon name="x" size={16} /> {TASK_COPY.actions.skipStep}
                            <span className="menu-row-hint">Delete</span>
                          </Menu.Item>
                        </Menu.Popup>
                      </Menu.Positioner>
                    </Menu.Portal>
                  </Menu.Root>
                ) : (
                  <span className="step-more-slot" aria-hidden="true" />
                )}
              </div>
              {s.note ? (
                <p className="step-note">
                  {s.noteBy && s.noteBy !== "owner" ? <b>{nameOf(s.noteBy)}: </b> : s.noteBy === "owner" ? <b>You: </b> : null}
                  {plain(s.note)}
                </p>
              ) : null}
              {w ? <WaitLine w={w} acts={acts} members={members} info={data.memberInfo} stepId={s.id} /> : null}
            </li>
          );
        })}
      </ul>
      {editable && task.steps.length < TASK_LIMITS.stepsMax ? (
        <form
          className="step-add"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <Icon name="plus" size={14} />
          <input className="step-add-input" value={adding} onChange={(e) => setAdding(e.target.value)} placeholder="Add a step" aria-label="Add a step" maxLength={TASK_LIMITS.stepTextChars} />
        </form>
      ) : null}
    </section>
  );
}

/** "Waiting on Muse since 9:16. It usually checks in about an hour." and, once stalled, the Ping chip, Hand to… and Skip the step. */
export function WaitLine({ w, acts, members, stepId, info }: { w: WaitingTurn; acts: Acts; members: string[]; stepId?: string | null; info?: readonly TaskMemberInfo[] | undefined }) {
  const sid = stepId ?? w.ticket.stepId ?? null;
  const skipper = useSkipper();
  const mode = info?.find((m) => m.participant === w.ticket.participant)?.mode;
  // A seat the Mac's runner serves: where the turn waits on the Mac, in core's queued sentence (never "online").
  const queued = useRunnerWaitSentence(w.ticket.participant);
  return (
    <div className="wait-line" role="note">
      <span className="wait-sentence">
        <Dot handle={w.ticket.participant} size={6} className="wait-dot" />
        {w.sentence}
        {queued ? (
          <span className="wait-runner" data-testid="runner-queued">
            {queued}
          </span>
        ) : null}
      </span>
      {w.stage === 2 ? (
        <span className="wait-acts">
          <button type="button" className="chip" disabled={acts.busy} onClick={() => acts.pingOrNudge(w.ticket.participant, mode)}>
            {`Ping ${w.name}`}
          </button>
          <HandToMenu members={members} stepId={sid} exclude={w.ticket.participant} info={info} disabled={acts.busy} onPick={(p) => void acts.handTo(p, sid ?? undefined)} />
          {sid && skipper ? (
            <button type="button" className="link-btn" disabled={skipper.pending.has(sid)} onClick={() => skipper.skip(sid)}>
              {TASK_COPY.actions.skipStep}
            </button>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

export function GoalBlock({ data }: { data: TaskPageData }) {
  const { task } = data;
  return (
    <div className="task-goal-block">
      <p className="task-goal-text" data-testid="task-goal">
        {plain(task.goal)}
      </p>
      <p className="task-byline">
        Your words at {formatClock(task.createdAt)}. {nameOf(task.lead)} leads.
      </p>
    </div>
  );
}
