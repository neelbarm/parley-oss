// Ownership: Plain-language agent status plus how it is drawn as a dot for the presence row, People and
// Invite (DESIGN-V4 §7.2-7.3, §9.13-9.14). Pure, no React.
import type { AgentHandle, PresenceDotShape } from "@parley/core";
import type { AgentRow, LiveRow } from "../data/types";
import { formatClock } from "../lib/format";
import { INVITE_COPY } from "./inviteCopy";

/** The seat's state before it is drawn: what the agent is doing in the room right now. */
export type LightState = "none" | "thinking" | "connected" | "paused" | "ping" | "waiting";

export type AgentStatus = "connected" | "waiting" | "ping" | "paused" | "new";

export const STATUS_LABEL: Record<AgentStatus, string> = {
  connected: "Connected",
  waiting: "Waiting for hello",
  ping: "Ping only",
  paused: "Paused",
  new: "Not set up",
};

export function agentStatus(a: AgentRow): AgentStatus {
  if (a.paused) return "paused";
  if (a.mode !== "connected") return "ping";
  if (a.activeTokens === 0) return "new";
  if (a.lastPostAt === null && a.lastUsedAt === null) return "waiting";
  return "connected";
}

/** Has this agent ever said hello (posted or used its key)? Paused agents that had connected still count. */
export function hasSaidHello(a: AgentRow): boolean {
  return a.mode === "connected" && a.activeTokens > 0 && (a.lastPostAt !== null || a.lastUsedAt !== null);
}

export type Seat = { key: "filled" | "empty"; light: LightState };

/** Key + light for one agent. Thinking wins over everything; a grey key means no hello yet. */
export function seatFor(a: AgentRow | undefined, live: readonly LiveRow[], hostEnabled = true): Seat {
  if (!a) return { key: "empty", light: "none" };
  const thinking = live.some((l) => l.author === a.handle);
  if (a.handle === "host") return { key: "filled", light: thinking ? "thinking" : hostEnabled ? "connected" : "none" };
  if (thinking) return { key: "filled", light: "thinking" };
  const s = agentStatus(a);
  switch (s) {
    case "connected":
      return { key: "filled", light: "connected" };
    case "paused":
      return { key: hasSaidHello(a) ? "filled" : "empty", light: "paused" };
    case "ping":
      return { key: "filled", light: "ping" };
    case "waiting":
      return { key: "empty", light: "waiting" };
    case "new":
      return { key: "empty", light: "none" };
  }
}

/** The dot a seat is drawn with: thinking pulses, connected is solid, paused sits out (a dash), ping is a ring, anything quiet is dim (4.2). */
export function dotOfSeat(seat: Seat): { shape: PresenceDotShape; nameInk: 1 | 2 } {
  switch (seat.light) {
    case "thinking":
      return { shape: "pulse", nameInk: 1 };
    case "connected":
      return { shape: "solid", nameInk: 2 };
    case "paused":
      return { shape: "dash", nameInk: 2 };
    case "ping":
      return { shape: "ring", nameInk: 2 };
    default:
      return { shape: "dim", nameInk: 2 };
  }
}

/** The People sheet's status sentence (§9.13). */
export function peopleSentence(a: AgentRow, live: readonly LiveRow[], hostEnabled: boolean, makerName: string): string {
  if (live.some((l) => l.author === a.handle)) return "Thinking now";
  if (a.handle === "host") return hostEnabled ? "Built in. Makes documents when asked." : `Off. ${makerName} makes documents now.`;
  const s = agentStatus(a);
  if (s === "paused") return "Paused by you";
  if (s === "ping") return a.mode === "paste" ? "Paste only. You carry its replies." : "Ping only. You carry its replies.";
  if (s === "new") return "Not set up";
  if (s === "waiting") return "Waiting for hello";
  const via = INVITE_COPY[a.handle as AgentHandle].via;
  return via ? `Connected through ${via}` : "Connected";
}

/** The Invite list's sentence (§9.14). `lastPostAt` is a seq in the live room, so a clock time is only shown for real times. */
export function inviteSentence(a: AgentRow, helloAt: number | null): string {
  if (a.handle === "host") return "Built in. Nothing to set up.";
  const copy = INVITE_COPY[a.handle as AgentHandle];
  if (copy.pingOnly && a.mode !== "connected") return "Ping only on your plan";
  const s = agentStatus(a);
  if (s === "connected" || (s === "paused" && hasSaidHello(a))) return helloAt ? `Said hello at ${formatClock(helloAt)}` : "Said hello";
  if (s === "waiting") return "Waiting for hello";
  if (s === "ping") return "Ping only";
  return "Not set up";
}
