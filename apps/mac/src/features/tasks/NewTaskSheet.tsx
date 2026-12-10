// Ownership: the New task sheet (620 wide) — the goal in the owner's words, who works on it (a row per
// agent in the room: dot, name, how it is reached, a role word, a switch; the first one on leads), three settings (Ends, Budget, Check
// with me), the sentence that says what it means (core's `taskCreateMeaning`), and one primary. "Work together" or "Council" (TM3): a
// council asks for the question, the members, the chair and "Ask me before each round", and sends no budget, steps, roles or checkpoint
// (the server fixes a council at 2N + 1 turns). Create and Start are two acts with their own `clientId`; a failed Start keeps the draft.
// FINISH: a work task may carry the owner's finish line, "Done when": up to 5 short lines added one at a time, sent trimmed, blanks left out,
// and not sent at all when the owner wrote none. A council has no finish line in this sheet (its verdict is the answer).
import { Dialog } from "@base-ui/react/dialog";
import { AGENT_HANDLES, TASK_LIMITS, TASK_COPY, generateClientId, inspectUntrustedText, taskCreateMeaning, taskFill, taskLineOk, taskOneLine, taskTextOk, type AgentHandle } from "@parley/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { uiActions, useUi } from "../../app/uiStore";
import { useBackend, useRoom } from "../../data/RoomContext";
import { Dot } from "../../ui/Dot";
import { Segmented, Switch } from "../../ui/controls";
import { Icon } from "../../ui/icons";
import { PickMenu } from "../../ui/PickMenu";
import { useSeats } from "../presence/usePresence";
import { seatShape } from "../settings/seatDot";
import { nameOf, whenWords } from "./taskWords";
import { useTasksEnabled, useTasksPort } from "./useTasks";

const HOUR = 3_600_000;
type TaskKind = "work" | "council";
const KIND_OPTIONS: ReadonlyArray<{ value: TaskKind; label: string }> = [
  { value: "work", label: "Work together" },
  { value: "council", label: "Council" },
];
const WORK_LINE = "They share the work, hand steps to each other and one of them files the result.";
export const COUNCIL_LINE = "Each answers alone, then they critique each other without names, then the chair gives the verdict.";
export const ENDS_OPTIONS = [
  { value: HOUR, label: "In an hour" },
  { value: 4 * HOUR, label: "In 4 hours" },
  { value: 12 * HOUR, label: "In 12 hours" },
  { value: 24 * HOUR, label: "Tomorrow" },
  { value: 72 * HOUR, label: "In 3 days" },
  { value: 168 * HOUR, label: "In a week" },
] as const;
export const BUDGET_OPTIONS = [8, 16, 24, 40, 60] as const;
export const CHECK_OPTIONS: ReadonlyArray<{ value: number | null; label: string }> = [
  { value: 4, label: "Every 4 turns" },
  { value: 8, label: "Every 8 turns" },
  { value: 12, label: "Every 12 turns" },
  { value: 24, label: "Every 24 turns" },
  { value: null, label: "Only at the end" },
];

/** The title the server needs: the goal's first line, one line, 80 characters at most. */
export function titleFromGoal(goal: string): string {
  const first = goal.trim().split(/\n/)[0] ?? "";
  return taskOneLine(first, TASK_LIMITS.titleChars) || "New task";
}

export function NewTaskSheet() {
  const seed = useUi((u) => u.newTask);
  const on = useTasksEnabled();
  const open = seed !== null && on;
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && uiActions.closeNewTask()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="sheet-scrim" />
        <Dialog.Popup className="sheet task-sheet">{open && seed ? <NewTaskBody key={seed.nonce} initialGoal={seed.goal} /> : null}</Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

type Draft = { taskId: string } | null;

function NewTaskBody({ initialGoal }: { initialGoal: string }) {
  const port = useTasksPort();
  const backend = useBackend();
  const roomId = useRoom((s) => s.currentRoomId);
  const roomName = useRoom((s) => s.roomName);
  const members = useRoom((s) => s.currentRoomMembers);
  const participants = useRoom((s) => s.participants);
  const seats = useSeats("room");
  const agents = useMemo(() => AGENT_HANDLES.filter((h) => members.includes(h)), [members]);

  const [goal, setGoal] = useState(() => initialGoal.slice(0, TASK_LIMITS.goalChars));
  const [kind, setKind] = useState<TaskKind>("work");
  const council = kind === "council";
  const [askEachRound, setAskEachRound] = useState(false);
  const [chosen, setChosen] = useState<AgentHandle[]>([]);
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [lead, setLead] = useState<AgentHandle | null>(null);
  const [endsMs, setEndsMs] = useState<number>(24 * HOUR);
  const [turns, setTurns] = useState<number>(TASK_LIMITS.turnsDefault);
  const [check, setCheck] = useState<number | null>(TASK_LIMITS.checkpointDefault);
  const [doneWhen, setDoneWhen] = useState<string[]>([]);
  const lineRefs = useRef<Array<HTMLInputElement | null>>([]);
  const focusLine = useRef<number | null>(null);
  useEffect(() => {
    if (focusLine.current === null) return;
    lineRefs.current[focusLine.current]?.focus();
    focusLine.current = null;
  }, [doneWhen.length]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(null);
  // One clientId per act for the life of the sheet: a Start that is retried is the same act. `flight` stops a second press (Return
  // and a click in the same breath, a tap while offline) from making a second call before the first settles.
  const ids = useRef({ create: generateClientId(), start: generateClientId() });
  const flight = useRef(false);

  const unavailable = (h: AgentHandle): string | null => {
    const p = participants.find((x) => x.handle === h);
    const f = seats.find((s) => s.handle === h)?.facts;
    if (p?.paused || f?.agentPaused) return "Paused by you. Resume it to add it.";
    if (f?.roomPaused) return "Paused in this room.";
    if (f?.replyMode === "muted") return "Muted in this room.";
    return null;
  };

  // Everyone who can work starts switched on, in the room's order, so the usual three need no taps.
  const touched = useRef(false);
  useEffect(() => {
    if (touched.current || chosen.length > 0) return;
    const ready = agents.filter((h) => unavailable(h) === null);
    if (ready.length >= 2) {
      setChosen(ready);
      setLead(ready[0] ?? null);
    }
  }, [agents.join(","), seats.length]);

  const toggle = (h: AgentHandle, on: boolean) => {
    touched.current = true;
    const next = on ? [...chosen, h] : chosen.filter((x) => x !== h);
    setChosen(next);
    if (!next.includes(lead as AgentHandle)) setLead(next[0] ?? null);
  };

  const goalTrim = goal.trim();
  const goalHidden = inspectUntrustedText(goalTrim).hasControlChars;
  const goalOk = goalTrim.length > 0 && taskTextOk(goalTrim) && goalTrim.length <= TASK_LIMITS.goalChars;
  const rolesOk = council || chosen.every((h) => (roles[h] ?? "").trim().length <= TASK_LIMITS.roleChars && taskLineOk(roles[h]?.trim() || "x"));
  const enough = chosen.length >= TASK_LIMITS.membersMin && chosen.length <= TASK_LIMITS.membersMax;
  const doneLines = council ? [] : doneWhen.map((l) => l.trim()).filter((l) => l.length > 0);
  const doneHidden = !council && doneWhen.some((l) => inspectUntrustedText(l).hasControlChars);
  const doneOk = doneLines.length <= TASK_LIMITS.doneWhenMax && doneLines.every((l) => l.length <= TASK_LIMITS.doneWhenChars && taskLineOk(l));
  const valid = goalOk && enough && rolesOk && doneOk && lead !== null;
  const meaning = council ? taskCreateMeaning(turns, check, { count: chosen.length }) : taskCreateMeaning(turns, check);
  const locked = draft !== null || busy;

  const submit = async () => {
    if (!valid || busy || flight.current || !port || !lead) return;
    flight.current = true;
    setBusy(true);
    setError(null);
    try {
      let taskId = draft?.taskId;
      if (!taskId) {
        const made = await port.create({
          clientId: ids.current.create,
          ...(roomId ? { roomId } : {}),
          title: titleFromGoal(goalTrim),
          goal: goalTrim,
          type: kind,
          // A council member has no role: each answers the same question alone.
          members: chosen.map((h) => ({ participant: h, ...(!council && roles[h]?.trim() ? { role: roles[h]!.trim() } : {}) })),
          lead,
          ...(council ? { askEachRound } : { turnsMax: turns, checkpointEvery: check, deadlineMs: endsMs }),
          ...(doneLines.length > 0 ? { doneWhen: doneLines } : {}),
        });
        taskId = made.taskId;
        setDraft({ taskId });
      }
      await port.act({ op: "start", taskId, clientId: ids.current.start });
      uiActions.closeNewTask();
      toast("Task started. It's in the room.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work. Try again.");
    } finally {
      flight.current = false;
      setBusy(false);
    }
  };

  const ends = (ms: number) => whenWords(Date.now() + ms);
  void backend;

  return (
    <form
      className="sheet-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          void submit();
        }
      }}
    >
      <div className="sheet-in">
        <div className="sheet-head">
          <div className="sheet-head-text">
            <Dialog.Title className="sheet-title">{TASK_COPY.actions.newTask}</Dialog.Title>
            <Dialog.Description className="sheet-sub">
              {council ? `Ask agents in ${roomName} one question.` : `Give a goal to agents in ${roomName}. They take turns and report back.`}
            </Dialog.Description>
          </div>
        </div>

        <div className="task-kind">
          <Segmented label="Kind of task" value={kind} onChange={setKind} options={KIND_OPTIONS} disabled={locked} />
          <p className="task-kind-line" data-testid="task-kind-line">
            {council ? COUNCIL_LINE : WORK_LINE}
          </p>
        </div>

        <div className="field-block">
          <div className="field-label-row">
            <label htmlFor="new-task-goal" className="field-label">
              {council ? "Question" : "Goal"}
            </label>
            {goal.length >= TASK_LIMITS.goalChars - 120 ? (
              <span className="field-counter" aria-live="polite">
                {goal.length}/{TASK_LIMITS.goalChars}
              </span>
            ) : null}
          </div>
          <textarea
            id="new-task-goal"
            className="text-field task-goal"
            rows={3}
            value={goal}
            disabled={locked}
            onChange={(e) => setGoal(e.target.value)}
            placeholder={council ? TASK_COPY.create.councilPlaceholder : "What should they get done? Say it the way you would to a person."}
            maxLength={TASK_LIMITS.goalChars}
            autoFocus
          />
          {goalHidden ? (
            <p className="field-error" role="status" data-testid="goal-hidden">
              The goal has hidden characters. Paste it as plain text.
            </p>
          ) : null}
        </div>

        <div className="field-block">
          <span className="field-label" id="new-task-who">
            {council ? "Who answers" : "Who works on it"}
          </span>
          <ul className="task-who" aria-labelledby="new-task-who">
            {agents.map((h) => {
              const seat = seats.find((s) => s.handle === h);
              const why = unavailable(h);
              const isOn = chosen.includes(h);
              const name = nameOf(h);
              return (
                <li key={h} className="task-who-row" data-on={isOn || undefined}>
                  <Dot handle={h} shape={seat ? seatShape(seat) : "solid"} />
                  <span className="task-who-text">
                    <span className="task-who-name">
                      <b>{name}</b>
                      {isOn && lead === h ? <span className="task-leads">{council ? "chairs" : "leads"}</span> : null}
                      {isOn && lead !== h ? (
                        <button type="button" className="link-btn quiet task-lead-btn" disabled={locked} onClick={() => setLead(h)} aria-label={council ? `Make ${name} the chair` : `Make ${name} the lead`}>
                          {council ? "Make chair" : "Make lead"}
                        </button>
                      ) : null}
                    </span>
                    <span className="task-who-sentence">{why ?? seat?.sentence ?? ""}</span>
                  </span>
                  {council ? null : (
                  <input
                    className="text-field task-role"
                    value={roles[h] ?? ""}
                    disabled={locked || !isOn}
                    onChange={(e) => setRoles((r) => ({ ...r, [h]: e.target.value }))}
                    placeholder="Role"
                    maxLength={TASK_LIMITS.roleChars}
                    aria-label={`${name}'s role`}
                  />
                  )}
                  <Switch checked={isOn} disabled={locked || why !== null} label={council ? `${name} answers` : `${name} works on this`} onChange={(v) => toggle(h, v)} />
                </li>
              );
            })}
          </ul>
        </div>

        {council ? null : (
          <div className="field-block task-done" role="group" aria-labelledby="new-task-done">
            <div className="field-label-row">
              <span className="field-label" id="new-task-done">
                {TASK_COPY.finish.heading}
              </span>
              <span className="field-optional">Optional</span>
            </div>
            <p className="task-done-hint">{TASK_COPY.finish.createHint}</p>
            {doneWhen.length > 0 ? (
              <ol className="task-done-lines">
                {doneWhen.map((line, i) => (
                  <li key={i} className="task-done-row">
                    <span className="task-done-n tabular" aria-hidden="true">
                      {i + 1}
                    </span>
                    <input
                      ref={(el) => {
                        lineRefs.current[i] = el;
                      }}
                      className="task-done-input"
                      value={line}
                      disabled={locked}
                      maxLength={TASK_LIMITS.doneWhenChars}
                      placeholder={TASK_COPY.finish.linePlaceholder}
                      aria-label={`${TASK_COPY.finish.heading}, line ${i + 1}`}
                      onChange={(e) => setDoneWhen((ls) => ls.map((x, j) => (j === i ? e.target.value : x)))}
                      onKeyDown={(e) => {
                        // Return adds the next line (as a list does); Cmd+Return still starts the task.
                        if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
                          e.preventDefault();
                          if (doneWhen.length < TASK_LIMITS.doneWhenMax && line.trim().length > 0) {
                            focusLine.current = doneWhen.length;
                            setDoneWhen((ls) => [...ls, ""]);
                          }
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="icon-btn task-done-remove"
                      disabled={locked}
                      aria-label={taskFill(TASK_COPY.finish.removeLine, { n: i + 1 })}
                      onClick={() => setDoneWhen((ls) => ls.filter((_, j) => j !== i))}
                    >
                      <Icon name="x" size={14} />
                    </button>
                  </li>
                ))}
              </ol>
            ) : null}
            {doneWhen.length < TASK_LIMITS.doneWhenMax ? (
              <button
                type="button"
                className="link-btn quiet task-done-add"
                disabled={locked}
                onClick={() => {
                  focusLine.current = doneWhen.length;
                  setDoneWhen((ls) => [...ls, ""]);
                }}
              >
                <Icon name="plus" size={14} />
                {TASK_COPY.finish.addLine}
              </button>
            ) : null}
            {doneHidden ? (
              <p className="field-error" role="status">
                A line has hidden characters. Type it as plain text.
              </p>
            ) : null}
          </div>
        )}

        {council ? (
          <div className="task-council-settings">
            <span className="task-council-ask" aria-hidden="true">
              <span className="task-council-ask-name">Ask me before each round</span>
              <span className="task-council-ask-sentence">{askEachRound ? "Each round waits for your tap before it opens." : "The rounds follow each other on their own."}</span>
            </span>
            <Switch checked={askEachRound} disabled={locked} label="Ask me before each round" onChange={setAskEachRound} />
          </div>
        ) : (
        <div className="task-settings">
          <div className="field-block">
            <span className="field-label">Ends</span>
            <PickMenu
              className="task-select"
              label="Ends"
              value={endsMs}
              disabled={locked}
              onChange={setEndsMs}
              options={ENDS_OPTIONS.map((o) => ({ value: o.value as number, label: ends(o.value).replace(/^./, (c) => c.toUpperCase()) }))}
            />
          </div>
          <div className="field-block">
            <span className="field-label">Budget</span>
            <PickMenu className="task-select" label="Budget" value={turns} disabled={locked} onChange={setTurns} options={BUDGET_OPTIONS.map((n) => ({ value: n as number, label: `${n} turns` }))} />
          </div>
          <div className="field-block">
            <span className="field-label">Check with me</span>
            <PickMenu
              className="task-select"
              label="Check with me"
              value={check === null ? "end" : String(check)}
              disabled={locked}
              onChange={(v) => setCheck(v === "end" ? null : Number(v))}
              options={CHECK_OPTIONS.map((o) => ({ value: o.value === null ? "end" : String(o.value), label: o.label }))}
            />
          </div>
        </div>
        )}

        <p className="task-meaning" data-testid="task-meaning">
          {meaning}
        </p>
        {!enough && chosen.length < TASK_LIMITS.membersMin ? <p className="fine">Switch on at least two agents.</p> : null}
        {error ? (
          <p className="sheet-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <div className="sheet-foot">
        <button type="button" className="btn-well" onClick={() => uiActions.closeNewTask()}>
          Cancel
        </button>
        <button type="submit" className={valid ? "btn-primary" : "btn-well"} disabled={!valid || busy} aria-disabled={!valid || busy}>
          {draft ? "Try again" : TASK_COPY.actions.startTask}
        </button>
      </div>
    </form>
  );
}
