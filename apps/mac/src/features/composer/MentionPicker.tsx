// Ownership: the @mention picker and /slash menu above the composer, drawn as a menu: per agent its dot in
// its presence state, the name and the presence sentence in caption ink 3. The first row is selected; arrows move; Return picks.
import type { ParticipantHandle } from "@parley/core";
import { Icon } from "../../ui/icons";
import { Dot, type DotShape } from "../../ui/Dot";
import { seatShape } from "../shell/seatDot";
import { useSeats } from "../presence/usePresence";

export type PickerOption =
  | { kind: "mention"; id: string; handle: ParticipantHandle | "everyone"; label: string; hint: string; mode?: string }
  | { kind: "slash"; id: "make" | "ask"; label: string; hint: string };

export function Picker({
  options,
  active,
  onPick,
  onHover,
  listId,
}: {
  options: PickerOption[];
  active: number;
  onPick: (o: PickerOption) => void;
  onHover: (i: number) => void;
  listId: string;
}) {
  const seats = useSeats("room");
  if (options.length === 0) return null;
  return (
    <ul className="picker menu-surface" role="listbox" id={listId} aria-label={options[0]?.kind === "slash" ? "Commands" : "Mention someone"}>
      {options.map((o, i) => (
        <li
          key={o.id}
          id={`${listId}-${i}`}
          role="option"
          aria-selected={i === active}
          className="picker-row menu-row"
          onMouseDown={(e) => {
            e.preventDefault();
            onPick(o);
          }}
          onMouseMove={() => i !== active && onHover(i)}
        >
          {o.kind === "mention" ? (
            o.handle === "everyone" ? (
              <span className="picker-icon"><Icon name="users" size={16} /></span>
            ) : (
              <span className="picker-icon">
                <Dot handle={o.handle} shape={seatOf(seats, o.handle)} />
              </span>
            )
          ) : (
            <span className="picker-icon"><Icon name={o.id === "make" ? "doc" : "users"} size={16} /></span>
          )}
          <span className="picker-text">
            <span className="picker-label">{o.label}</span>
            {sentenceOf(seats, o) ? <span className="picker-hint">{sentenceOf(seats, o)}</span> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

type Seats = ReturnType<typeof useSeats>;

function seatOf(seats: Seats, handle: ParticipantHandle): DotShape {
  const seat = seats.find((x) => x.handle === handle);
  return seat ? seatShape(seat) : "solid";
}

/** The presence sentence when presence has one; else the built hint ("Maker", "Paused", "Ask everyone", a command's hint). */
function sentenceOf(seats: Seats, o: PickerOption): string {
  if (o.kind === "mention" && o.handle !== "everyone") {
    const sentence = seats.find((x) => x.handle === o.handle)?.sentence;
    if (sentence) return sentence;
  }
  return o.hint;
}
