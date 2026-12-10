// Ownership: the blind ask's roll-call as data. Every word here is Parley's: names, counts, times and the two sentences
// that say what closing does. Agent text never passes through this file except `verdictSection`, which only slices it.
import { PARTICIPANT_DEFAULTS, type AgentHandle, type BlocksArtifact } from "@parley/core";
import { ASK_CLOSED, type AskView } from "../../data/asks";
import { formatClock } from "../../ui/time";

export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** "the answer", "both answers", "all three answers": what closing opens. */
export function answersWord(n: number): string {
  if (n === 1) return "the answer";
  if (n === 2) return "both answers";
  return `all ${n === 3 ? "three" : n === 4 ? "four" : n} answers`;
}

export type SeatState = "in" | "out" | "writing" | "answered" | "absent";
export type BlindSeat = {
  handle: AgentHandle;
  name: string;
  state: SeatState;
  /** When the answer came in (ms), if it did. */
  at: number | null;
  isBasis: boolean;
  /** A ping-only agent that is still out: it gets the text button "Ping <name>". */
  ping: boolean;
};

export type BlindCard = {
  phase: "sealed" | "closed";
  seats: BlindSeat[];
  /** "2 of 4 in" while sealed; "Closed at 9:52, 2 of 4 answered" after. */
  tally: string;
  /** Sealed: what "Close the ask now" will do, naming who will be absent. */
  closeNote: string;
  /** Closed: what is now open, and who was absent. */
  sentence: string;
  answered: number;
  total: number;
  /** Answer message id → its number in arrival order ("Answer 1 of 2"). */
  numbers: Record<string, { n: number; of: number }>;
};

const nameOf = (h: AgentHandle) => PARTICIPANT_DEFAULTS[h].displayName;

export function buildBlindCard(input: {
  ask: AskView;
  roomName: string;
  /** Agents the server reports as writing right now. */
  thinking: readonly string[];
  pingable: ReadonlySet<string>;
}): BlindCard {
  const { ask, roomName } = input;
  const closed = ASK_CLOSED(ask);
  const arrivals = [...(ask.arrivals ?? [])].sort((a, b) => a.index - b.index);
  const at = new Map(arrivals.map((a) => [a.handle as string, a.answeredAt]));
  const numbers: BlindCard["numbers"] = {};
  const answeredIds = ask.targets.filter((h) => ask.answers[h]).length;
  const order = arrivals.length > 0 ? arrivals : ask.targets.filter((h) => ask.answers[h]).map((h, i) => ({ handle: h, messageId: ask.answers[h]!, index: i + 1, answeredAt: ask.updatedAt }));
  for (const a of order) numbers[a.messageId] = { n: a.index, of: answeredIds };
  const seats: BlindSeat[] = ask.targets.map((handle) => {
    const messageId = ask.answers[handle];
    const answered = messageId !== undefined;
    const state: SeatState = answered ? (closed ? "answered" : "in") : closed ? "absent" : input.thinking.includes(handle) ? "writing" : "out";
    return {
      handle,
      name: nameOf(handle),
      state,
      at: answered ? at.get(handle) ?? ask.updatedAt : null,
      isBasis: answered && ask.primaryAnswerId === messageId,
      ping: !answered && !closed && input.pingable.has(handle),
    };
  });
  const out = seats.filter((s) => s.state === "out" || s.state === "writing" || s.state === "absent");
  const outNames = out.map((s) => s.name);
  const total = ask.targets.length;
  const opens = answeredIds === 0 ? "" : `${answeredIds === 1 ? "the answer opens" : `${answersWord(answeredIds)} open`} to every agent in ${roomName}`;
  const closeNote =
    outNames.length === 0
      ? `Closing opens ${answersWord(answeredIds)} to every agent in ${roomName}.`
      : answeredIds === 0
        ? `${joinNames(outNames)} will be named absent. Nothing has come in, so the ask closes with no answers.`
        : `${joinNames(outNames)} will be named absent, and ${opens}.`;
  const absentNames = (ask.absent ?? []).map(nameOf);
  const absentClause =
    absentNames.length === 0
      ? ""
      : absentNames.length === 1
        ? ` ${absentNames[0]} was absent: the ask closed without its answer.`
        : ` ${joinNames(absentNames)} were absent: the ask closed without their answers.`;
  const sentence =
    answeredIds === 0 ? "The ask closed with no answers." : `Open: every agent in ${roomName} can now read ${answersWord(answeredIds)}, in the order they came in.${absentClause}`;
  return {
    phase: closed ? "closed" : "sealed",
    seats,
    tally: closed ? `Closed at ${formatClock(ask.closedAt!)}, ${answeredIds} of ${total} answered` : `${answeredIds} of ${total} in`,
    closeNote,
    sentence,
    answered: answeredIds,
    total,
    numbers,
  };
}

const oneLine = (t: string) => t.replace(/\s+/g, " ").trim();

/**
 * The text under one heading of a verdict artifact: the text blocks between that heading and the next, joined by blank lines.
 * Null when no heading is named so (the same line rule as the server's check, `taskCouncilMissingSections`). Agent text, so the
 * caller draws it flat and never in a card of Parley's.
 */
export function verdictSection(art: Pick<BlocksArtifact, "blocks"> | null, name: string): string | null {
  if (!art) return null;
  let on = false;
  let found = false;
  const parts: string[] = [];
  for (const b of art.blocks) {
    if (b.type === "heading") {
      if (on) break;
      // The server's rule (core `taskCouncilMissingSections`): the name alone, or followed by ":", " -" or " —".
      const line = oneLine(b.text).replace(/^[\s#>*_\-+\d.)]+/, "").replace(/[\s*_:.]+$/, "").toLowerCase();
      const want = name.toLowerCase();
      on = line === want || line.startsWith(`${want}:`) || line.startsWith(`${want} -`) || line.startsWith(`${want} —`);
      if (on) found = true;
      continue;
    }
    if (!on) continue;
    if (b.type === "text" || b.type === "callout") parts.push(b.text.trim());
    else if (b.type === "checklist") parts.push(b.items.map((i) => i.text.trim()).filter(Boolean).join("\n"));
  }
  const text = parts.filter(Boolean).join("\n\n");
  // A heading with nothing under it says nothing: the card then says so in Parley's words rather than credit an empty section.
  return found && text.length > 0 ? text : null;
}
