// Ownership: a seat's dot shape and name ink. Core's `dotShape` / `presenceNameInk` when the seat has derived
// presence; otherwise from what the participant row says (Host at work, paused, reached by Ping, never came).
import { dotShape, presenceNameInk } from "@parley/core";
import type { DotShape } from "../../ui/Dot";
import type { AgentSeat } from "../presence/presenceModel";

/** The one seat-to-dot rule: the header, sidebar, People, Invite, Doctor and member picker all draw a seat through this. */
export function seatShape(seat: Pick<AgentSeat, "result" | "keyState" | "lightState"> | undefined, fallback: DotShape = "solid"): DotShape {
  if (!seat) return fallback;
  if (seat.result) return dotShape(seat.result);
  switch (seat.lightState) {
    case "think":
      return "pulse";
    case "reading":
      return "halo";
    case "pause":
      return "dash";
    case "ping":
    case "wait":
      return "ring";
    default:
      return seat.keyState === "empty" ? "dim" : "solid";
  }
}

export function seatNameInk(seat: Pick<AgentSeat, "result" | "keyState" | "lightState">): 1 | 2 {
  if (seat.result) return presenceNameInk(seat.result);
  const shape = seatShape(seat);
  return shape === "halo" || shape === "pulse" ? 1 : 2;
}
