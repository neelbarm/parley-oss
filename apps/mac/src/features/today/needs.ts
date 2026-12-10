// Ownership: Today's Needs you rows — what waits on the owner's word in the open room: connection calls
// (Review, then Run it), other approvals (a row that opens the room), open questions (their options) and agent flags (See why).
// Every sentence is a plain human one through the room card's describer: a tool call never shows the tool's own name (that stays in
// the card's Details).
import {
  PARTICIPANT_DEFAULTS,
  actionSentence,
  describeArguments,
  flagSentence,
  inspectUntrustedText,
  questionSentence,
  type AgentHandle,
  type ArgumentLine,
  type ParticipantHandle,
} from "@parley/core";
import type { PendingActionView, QuestionView } from "../../data/types";
import { describePendingAction, isAskPing, toolCallSentence } from "../room/pendingActions";
import type { AgentSeat } from "../presence/presenceModel";
import { formatClock } from "../../ui/time";

/** Re-exported for Today's tests: the one describer the room's approval card uses too. */
export { humanToolAction } from "../room/pendingActions";

const plain = (s: string) => inspectUntrustedText(s).displayPlainText.replace(/\s+/g, " ").trim();
const nameOf = (h: ParticipantHandle | string) => (PARTICIPANT_DEFAULTS as Record<string, { displayName: string } | undefined>)[h]?.displayName ?? h;

export type NeedRow =
  | { kind: "tool"; id: string; agent: AgentHandle | "host"; sentence: string; meta: string; roomName: string; action: PendingActionView; lines: ArgumentLine[] }
  | { kind: "action"; id: string; agent: ParticipantHandle; sentence: string; meta: string }
  | { kind: "question"; id: string; agent: AgentHandle; sentence: string; meta: string; question: QuestionView }
  | { kind: "flag"; id: string; agent: AgentHandle; sentence: string; meta: string };

/** The argument lines of a connection call (core `describeArguments`): one per leaf, never JSON. */
export function argumentLinesOf(payload: string): ArgumentLine[] {
  try {
    const p = JSON.parse(payload) as { args?: unknown };
    return describeArguments(p.args ?? {});
  } catch {
    return [];
  }
}

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "long" });

/**
 * The rows, in order: connection calls, other approvals, open questions, then flags. Expired actions and the owner's
 * own Ask pings are left out (the pings live on the roll call).
 */
export function needRows(input: {
  roomName: string;
  pendingActions: readonly PendingActionView[];
  questions: Readonly<Record<string, QuestionView>>;
  seats: readonly AgentSeat[];
  now: number;
}): NeedRow[] {
  const { roomName, now } = input;
  const where = (at: number) => `in ${roomName}, ${formatClock(at)}`;
  const tools: NeedRow[] = [];
  const others: NeedRow[] = [];
  for (const a of [...input.pendingActions].sort((x, y) => x.createdAt - y.createdAt)) {
    if (a.expiresAt <= now || isAskPing(a)) continue;
    const m = describePendingAction(a);
    if (m.kind === "tool") {
      tools.push({
        kind: "tool",
        id: a.id,
        agent: a.proposedBy as AgentHandle,
        sentence: `${toolCallSentence(nameOf(a.proposedBy), plain(m.tool), plain(m.connectorName))}.`,
        meta: where(a.createdAt),
        roomName,
        action: a,
        lines: argumentLinesOf(a.payload),
      });
    } else if (m.kind === "ping" || m.kind === "ask" || m.kind === "post") {
      const type = m.kind === "ping" ? "ping_agent" : m.kind === "ask" ? "ask_everyone" : "post_as_owner";
      others.push({ kind: "action", id: a.id, agent: a.proposedBy, sentence: actionSentence(type, a.proposedBy, m.kind === "ping" ? [m.target] : []), meta: where(a.createdAt) });
    }
  }
  const questions: NeedRow[] = Object.values(input.questions)
    .filter((q) => q.status === "open" && q.expiresAt > now)
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((q) => ({ kind: "question", id: q.id, agent: q.agent, sentence: questionSentence(q.agent, q.text), meta: `in ${roomName}, open until ${dayFmt.format(q.expiresAt)}`, question: q }));
  const flags: NeedRow[] = [];
  for (const seat of input.seats) {
    const flag = seat.result?.flags.find((f) => f.kind === "refusals" || f.kind === "stale");
    if (!flag || seat.handle === "host" || seat.handle === "owner") continue;
    const count = flag.kind === "refusals" ? Number(/^(\d+)/.exec(flag.text)?.[1] ?? NaN) : NaN;
    flags.push({
      kind: "flag",
      id: `flag-${seat.handle}`,
      agent: seat.handle as AgentHandle,
      sentence: flagSentence(flag.kind as "refusals" | "stale", seat.handle, Number.isFinite(count) ? count : null),
      // A stale flag's sentence already says it; the seat's sentence would repeat it.
      meta: flag.kind === "stale" ? "" : seat.sentence ?? "",
    });
  }
  return [...tools, ...others, ...questions, ...flags];
}
