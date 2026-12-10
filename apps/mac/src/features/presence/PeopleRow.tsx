// Ownership: one People row — the agent's dot in its state, the name, the one honest
// sentence, then "See why" when the agent has a flag (else a chevron), and the "…" menu. Clicking the row opens the doctor. Shared
// by the room's People popover and the Agents place.
import { Menu } from "@base-ui/react/menu";
import { AGENT_SETUP, PARTICIPANT_DEFAULTS, presenceNameInk, type AgentHandle } from "@parley/core";
import { toast } from "sonner";
import { uiActions } from "../../app/uiStore";
import { useBackend } from "../../data/RoomContext";
import type { Participant } from "../../data/types";
import { Dot } from "../../ui/Dot";
import { Icon } from "../../ui/icons";
import { seatShape } from "../settings/seatDot";
import type { AgentSeat } from "./presenceModel";

export function PeopleRow({
  participant: p,
  seat,
  onSetupAgain,
  onReplaceKey,
  onRemove,
  large = false,
}: {
  participant: Participant;
  seat: AgentSeat;
  onSetupAgain: (handle: AgentHandle) => void;
  onReplaceKey: (handle: AgentHandle) => void;
  onRemove: (handle: AgentHandle) => void;
  /** The Agents place's row (8.6): name in bodyStrong, the sentence in label ink 2, 10 above and below. The popover's is compact. */
  large?: boolean;
}) {
  const backend = useBackend();
  const isAgent = p.kind === "agent";
  const handle = p.handle as AgentHandle;
  const name = AGENT_SETUP[handle]?.displayName ?? PARTICIPANT_DEFAULTS[p.handle].displayName;
  const flagged = (seat.result?.flags.length ?? 0) > 0;
  const shape = p.kind === "host" ? (p.paused ? "dash" : "solid") : seatShape(seat);
  // In the compact row the name brightens while reading or holding the floor (4.2); the Agents list keeps names in ink 1.
  const ink = !large && seat.result ? presenceNameInk(seat.result) : 1;
  const body = (
    <>
      <span className="prow-dot">
        <Dot handle={p.handle} shape={shape} />
      </span>
      <span className="prow-who" data-ink={ink}>
        <b>{name}</b>
        {seat.sentence ? <span>{seat.sentence}</span> : null}
      </span>
    </>
  );
  return (
    <div className={`prow${large ? " prow-lg" : ""}`} data-handle={p.handle} data-shape={shape}>
      {isAgent ? (
        <button type="button" className="prow-open" onClick={() => uiActions.openDoctor(handle)}>
          {body}
        </button>
      ) : (
        <div className="prow-open is-static">{body}</div>
      )}
      {isAgent ? (
        p.paused ? (
          <button type="button" className="btn-well btn-compact prow-act" onClick={() => void backend.setAgentPaused(handle, false).catch((e: Error) => toast.error(e.message))}>
            Resume
          </button>
        ) : (
          <Menu.Root>
            <Menu.Trigger className="icon-btn prow-more" aria-label={`More for ${p.displayName}`}>
              <Icon name="more" size={16} />
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Positioner className="positioner" side="bottom" align="end" sideOffset={6}>
                <Menu.Popup className="menu-surface">
                  <Menu.Item className="menu-row" onClick={() => void backend.setAgentPaused(handle, true).catch((e: Error) => toast.error(e.message))}>
                    Pause
                  </Menu.Item>
                  <Menu.Item className="menu-row" onClick={() => onSetupAgain(handle)}>
                    Set up again
                  </Menu.Item>
                  {p.activeTokens > 0 ? (
                    <Menu.Item className="menu-row" onClick={() => onReplaceKey(handle)}>
                      Replace key
                    </Menu.Item>
                  ) : null}
                  <div className="menu-sep" />
                  <Menu.Item className="menu-row is-destructive" onClick={() => onRemove(handle)}>
                    Remove
                  </Menu.Item>
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        )
      ) : null}
      {isAgent && flagged ? (
        <button type="button" className="link-btn prow-why" aria-label={`See why, ${name}`} onClick={() => uiActions.openDoctor(handle)}>
          See why
        </button>
      ) : null}
      {isAgent && !flagged && large ? <Icon name="chevron-right" size={16} className="prow-go" /> : null}
    </div>
  );
}
