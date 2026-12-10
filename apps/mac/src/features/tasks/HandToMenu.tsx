// Ownership: "Hand to…": a menu headed "Hand step 4 to", each member with its dot and how it is reached in a few
// words ("Ping only", "Usually checks in about once an hour"). A text button opens it (or a capsule, when handing over is the
// main thing: a pause with nobody holding the next step); a pick is the owner's act (`tasks.reassign`).
import { Menu } from "@base-ui/react/menu";
import { TASK_COPY, taskFill } from "@parley/core";
import type { ReactNode } from "react";
import { useRoom } from "../../data/RoomContext";
import type { TaskMemberInfo } from "../../data/tasks/types";
import { Dot } from "../../ui/Dot";
import { nameOf, reachWords, stepNo } from "./taskWords";

export function HandToMenu({
  members,
  stepId,
  onPick,
  trigger,
  exclude,
  variant = "link",
  disabled,
  info,
}: {
  members: readonly string[];
  stepId?: string | null | undefined;
  onPick: (participant: string) => void;
  trigger?: ReactNode;
  exclude?: string | null;
  /** `primary`: the one capsule of a block (Hand to… as the main act); `well`: a compact well in a Needs you row. */
  variant?: "link" | "primary" | "well";
  disabled?: boolean;
  /** How each member is reached, from the task page; without it the room's own presence says. */
  info?: readonly TaskMemberInfo[] | undefined;
}) {
  const participants = useRoom((s) => s.participants);
  const head = stepId ? taskFill(TASK_COPY.actions.handStepTo, { step: stepNo(stepId) }) : "Hand the work to";
  return (
    <Menu.Root>
      <Menu.Trigger className={variant === "primary" ? "btn-primary" : variant === "well" ? "btn-well btn-compact" : "link-btn"} disabled={disabled} aria-label={stepId ? `Hand step ${stepNo(stepId)} to someone` : "Hand to someone"}>
        {trigger ?? TASK_COPY.actions.handTo}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="positioner" side="bottom" align="start" sideOffset={6}>
          <Menu.Popup className="menu-surface hand-menu">
            <div className="menu-head">{head}</div>
            {members
              .filter((m) => m !== exclude)
              .map((m) => {
                const p = participants.find((x) => x.handle === m);
                const mi = info?.find((x) => x.participant === m);
                const own: Pick<TaskMemberInfo, "mode" | "usualGapMs"> | undefined = mi ?? (p ? { mode: p.mode, usualGapMs: null } : undefined);
                return (
                  <Menu.Item key={m} className="menu-row hand-row" onClick={() => onPick(m)} disabled={Boolean(p?.paused)}>
                    <Dot handle={m} />
                    <span className="hand-text">
                      <span className="menu-row-label">{nameOf(m)}</span>
                      <span className="hand-sub">{reachWords(own, Boolean(p?.paused))}</span>
                    </span>
                  </Menu.Item>
                );
              })}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
