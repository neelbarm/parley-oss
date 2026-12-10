// Ownership: the People popover: the overlay surface with 12 px padding, opened from the header's presence row.
// One row per member (dot, name, the one honest sentence), Invite an agent, and Settings.
import { Popover } from "@base-ui/react/popover";
import { PARTICIPANT_DEFAULTS, type AgentHandle } from "@parley/core";
import type { ReactElement } from "react";
import { useBackend, useRoom } from "../../data/RoomContext";
import { getRoomParticipants } from "../../data/types";
import { uiActions, useUi } from "../../app/uiStore";
import { useConfirm } from "../../ui/ConfirmDialog";
import { Icon } from "../../ui/icons";
import { PeopleRow } from "../presence/PeopleRow";
import { useSeats } from "../presence/usePresence";

export function PeoplePopover({ trigger }: { trigger: ReactElement }) {
  const open = useUi((u) => u.peopleOpen);
  const backend = useBackend();
  const allParticipants = useRoom((s) => s.participants);
  const currentRoomMembers = useRoom((s) => s.currentRoomMembers);
  const participants = getRoomParticipants({ participants: allParticipants, currentRoomMembers });
  const seats = useSeats("room");
  const { ask, node: confirmNode } = useConfirm();

  const confirmRevoke = (handle: AgentHandle) => {
    const name = PARTICIPANT_DEFAULTS[handle].displayName;
    ask({
      title: `Remove ${name}?`,
      description: `${name} loses access right away and needs a new setup to come back.`,
      confirmLabel: "Remove",
      success: `${name} removed`,
      failure: `Couldn't remove ${name}.`,
      run: async () => {
        const tokens = await backend.listTokens();
        await Promise.all(tokens.filter((t) => t.participant === handle && !t.revokedAt).map((t) => backend.revokeToken(t.id)));
      },
    });
  };

  return (
    <>
      <Popover.Root open={open} onOpenChange={(next) => uiActions.setPeople(next)}>
        <Popover.Trigger render={trigger} />
        <Popover.Portal>
          <Popover.Positioner className="positioner is-popover" side="bottom" align="start" sideOffset={8}>
            <Popover.Popup className="people-pop" aria-label="People">
              <div className="pop-head">
                <Popover.Title className="pop-title">People</Popover.Title>
                <Popover.Description className="pop-sub">Who is in the room, and when each one last came by.</Popover.Description>
              </div>
              <div className="pop-panel">
                {seats.map((seat) => {
                  const p = participants.find((x) => x.handle === seat.handle);
                  if (!p) return null;
                  return (
                    <PeopleRow
                      key={p.handle}
                      participant={p}
                      seat={seat}
                      onSetupAgain={(h) => uiActions.openInvite(h)}
                      onReplaceKey={(h) => uiActions.openInvite(h)}
                      onRemove={confirmRevoke}
                    />
                  );
                })}
              </div>
              <div className="pop-foot">
                <button type="button" className="pop-invite" onClick={() => uiActions.openInvite()}>
                  <Icon name="user-plus" size={16} />
                  <span className="pop-invite-text">
                    <b>Invite an agent</b>
                    <span>Anything that speaks MCP or HTTPS</span>
                  </span>
                </button>
                <button type="button" className="link-btn quiet" onClick={() => uiActions.openSettings()}>
                  Settings
                </button>
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      {confirmNode}
    </>
  );
}
