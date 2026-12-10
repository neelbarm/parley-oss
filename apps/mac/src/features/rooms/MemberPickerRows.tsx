// Ownership: shared member rows for New room and Room settings — the agent's dot, its name, a 16 px checkbox.
import { PARTICIPANT_DEFAULTS, ROOM_MEMBER_HANDLES, type RoomMemberHandle } from "@parley/core";
import { Dot } from "../../ui/Dot";
import { Icon } from "../../ui/icons";
import { useSeats } from "../presence/usePresence";
import { seatShape } from "../settings/seatDot";

export function MemberPickerRows({
  selected,
  onToggle,
  disabled = false,
}: {
  selected: readonly RoomMemberHandle[];
  onToggle: (handle: RoomMemberHandle) => void;
  disabled?: boolean;
}) {
  const seats = useSeats("agent");
  const selectedSet = new Set(selected);

  return (
    <ul className="member-pick-list" role="group" aria-label="Members">
      {ROOM_MEMBER_HANDLES.map((handle) => {
        // The picker is about who joins, so a dot shows what is known across rooms; an agent with no facts shows a plain dot.
        const seat = seats.find((x) => x.handle === handle);
        const shape = seat ? seatShape(seat) : handle === "dots" ? "ring" : "solid";
        const checked = selectedSet.has(handle);
        const name = PARTICIPANT_DEFAULTS[handle].displayName;
        return (
          <li key={handle}>
            <button
              type="button"
              role="checkbox"
              aria-checked={checked}
              disabled={disabled}
              className="member-pick-row"
              onClick={() => onToggle(handle)}
            >
              <Dot handle={handle} shape={shape} />
              <span className="member-pick-name">{name}</span>
              <span className={`pick-box ${checked ? "is-checked" : ""}`} aria-hidden="true">
                {checked ? <Icon name="check" size={12} stroke={2} /> : null}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
