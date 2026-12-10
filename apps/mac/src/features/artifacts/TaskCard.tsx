// Ownership: the task card — one card per task, patched in place. A header with a state icon in ink 3, the task's
// title and meta; the "now" sentence in body with the holder's dot and name in 600; the step meter (one 3 px segment per step: done
// ink 1, being done ink 3, to do line.strong; no colour, no percentage); buttons only when it waits on the owner; a footer with the budget
// in tabular caption and the members' dots. Nothing turns red, amber or green.
// The Mac app has no task data or renderer hook yet, so this renders from a plain model (the demo gallery feeds it).
import type { ParticipantHandle, Preview } from "@parley/core";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { Dot, type DotShape } from "../../ui/Dot";
import type { IconName } from "../../ui/icons";
import { ResultThumb } from "../report/ResultThumb";
import { CardFooter, CardHeader, FileRow } from "./Card";

export type TaskStepState = "done" | "doing" | "todo";

export type TaskCardModel = {
  state: "running" | "waiting" | "spent" | "result" | "stalled" | "done";
  title: string;
  /** "2 of 6 steps", "Paused for you", "24 of 24 turns". */
  meta: string;
  /** The sentence's lead agent: drawn as its dot before the sentence (its name is the first bold run). */
  holder?: ParticipantHandle | string;
  /** The sentence in parts: plain strings and bold runs. */
  now: (string | { b: string } | ReactElement)[];
  steps: TaskStepState[];
  /** The meter's spoken words when it counts something other than steps (a council's rounds: "Round 2 of 3"). */
  meterLabel?: string;
  actions?: { secondary: string; primary: string; onSecondary?: () => void; onPrimary?: () => void; disabled?: boolean; /** The reader for this result is already open beside the room: the primary is drawn as a secondary (one primary per surface). */ primaryQuiet?: boolean };
  /** A result in review with its stored preview: the page-thumbnail card, in place of the header, steps and file row. */
  thumb?: { preview: Preview; by: { handle: string; name: string }; status: string; fallbackTitle: string; onOpen: () => void; openLabel: string; meta: string };
  /** Stalled: text buttons instead of a primary. A `node` stands in for a button that opens a menu. */
  textActions?: { label: string; onClick?: () => void; node?: ReactNode }[];
  /** An icon other than the state's own (a stopped or expired task keeps the list icon). */
  icon?: IconName;
  /** The result's document, as a surface 2 file row. */
  file?: { title: string; kind: string; /** Opens the document (the normal artifact viewer). */ onOpen?: () => void };
  footer: string;
  /** FINISH: the owner's finish line counted ("2 of 3 done") and its spoken words; a quiet chip, words only, never a colour. */
  finish?: { text: string; label: string };
  members?: { handle: ParticipantHandle | string; shape?: DotShape }[];
};

const ICON: Record<TaskCardModel["state"], IconName> = {
  running: "list-checks",
  waiting: "circle-pause",
  spent: "hourglass",
  result: "circle-check",
  stalled: "list-checks",
  done: "circle-check",
};

export function StepMeter({ steps, label }: { steps: readonly TaskStepState[]; label?: string }) {
  const done = steps.filter((s) => s === "done").length;
  return (
    <div className="step-meter" role="img" aria-label={label ?? `${done} of ${steps.length} steps done`}>
      {steps.map((s, i) => (
        <i key={i} className={`step-seg is-${s}`} />
      ))}
    </div>
  );
}

function FinishChip({ finish }: { finish: NonNullable<TaskCardModel["finish"]> }) {
  return (
    <span className="finish-chip tabular" role="img" aria-label={finish.label} data-testid="finish-chip">
      {finish.text}
    </span>
  );
}

export function TaskCard({ model }: { model: TaskCardModel }) {
  const sentence: ReactNode[] = model.now.map((p, i) => (typeof p === "string" ? p : isValidElement(p) ? p : <b key={i}>{(p as { b: string }).b}</b>));
  const th = model.thumb;
  const a = model.actions;
  // One card element in every state (it is patched in place); a result with a preview draws a page thumbnail instead of the header,
  // steps and file row, with Parley's own line above it.
  return (
    <>
    {th ? (
      <p className="rt-say">
        {model.holder ? <Dot handle={model.holder} /> : null}
        {sentence}
      </p>
    ) : null}
    <div className={`c-card task-card is-${model.state} ${th ? "rt-card" : ""}`} data-task-state={model.state}>
    {th ? (
      <>
        <ResultThumb preview={th.preview} by={th.by} status={th.status} fallbackTitle={th.fallbackTitle} onOpen={th.onOpen} label={th.openLabel} />
        <div className="rt-meta">
          {/* Parley's own line: the task title, never the lead's (§4 rule 6). */}
          <b>{th.fallbackTitle}</b>
          <small className="tabular">{th.meta}</small>
          {model.finish ? <FinishChip finish={model.finish} /> : null}
        </div>
        {a ? (
          <div className="rt-acts">
            <button type="button" className="btn-well" disabled={a.disabled} onClick={a.onSecondary}>
              {a.secondary}
            </button>
            <button type="button" className={a.primaryQuiet ? "btn-well" : "btn-primary"} disabled={a.disabled} onClick={a.onPrimary}>
              {a.primary}
            </button>
          </div>
        ) : null}
      </>
    ) : (
    <>
      <CardHeader icon={model.icon ?? ICON[model.state]} title={model.title} meta={model.meta} />
      <p className="task-now">
        {model.holder ? <Dot handle={model.holder} className="task-now-dot" /> : null}
        {sentence}
      </p>
      <StepMeter steps={model.steps} {...(model.meterLabel ? { label: model.meterLabel } : {})} />
      {model.file ? (
        <div className="task-file">
          {model.file.onOpen ? (
            <button type="button" className="task-file-open" onClick={model.file.onOpen} aria-label={`Open ${model.file.title}`}>
              <FileRow title={model.file.title} meta={model.file.kind} />
            </button>
          ) : (
            <FileRow title={model.file.title} meta={model.file.kind} />
          )}
        </div>
      ) : null}
      {model.actions ? (
        <div className="task-acts">
          <button type="button" className="btn-well" disabled={model.actions.disabled} onClick={model.actions.onSecondary}>
            {model.actions.secondary}
          </button>
          <button type="button" className="btn-primary" disabled={model.actions.disabled} onClick={model.actions.onPrimary}>
            {model.actions.primary}
          </button>
        </div>
      ) : null}
      {model.textActions ? (
        <div className="task-acts is-text">
          {model.textActions.map((t) =>
            t.node ? (
              <span key={t.label}>{t.node}</span>
            ) : (
              <button key={t.label} type="button" className="link-btn" onClick={t.onClick}>
                {t.label}
              </button>
            ),
          )}
        </div>
      ) : null}
      <CardFooter className="task-foot" dots={model.members?.map((m) => m.handle)} dotsLabel={model.members?.map((m) => String(m.handle).replace(/^./, (c) => c.toUpperCase())).join(", ")}>
        {model.finish ? <FinishChip finish={model.finish} /> : null}
        <span className="tabular">{model.footer}</span>
      </CardFooter>
    </>
    )}
    </div>
    </>
  );
}
