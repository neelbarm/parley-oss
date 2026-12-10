// Ownership: The blind ask's view-model, pure (no React): the roll-call seats while the answers are sealed, who closing
// now would leave out, the closed card, the number and note under each answer, and the verdict card's positions, basis, absent members and
// named disagreement. Every sentence is Parley's own and is built from server state (handles, counts, times, flags). An agent's words are only an
// input: they come out as one stripped line of plain text for the screen to quote beside a rule, never inside a Parley sentence.
import { PARTICIPANT_DEFAULTS, stripControlAndBidiChars, taskCouncilMissingSections, taskOneLine, type AgentHandle } from "@parley/core";
import type { AskAnswerPreview, AskView } from "../data/types";
import { formatShortTime } from "../lib/format";
import { parseBlocks } from "./artifactPreview";
import { BLIND_COPY } from "./blindWords";
import { nameList } from "./councilWords";

export type SeatState = "in" | "writing" | "out" | "absent";
export type SeatView = { handle: AgentHandle; name: string; state: SeatState; at: number | null; n: number | null; ping: boolean; visible: string; spoken: string };

export type BlindView = {
  phase: "sealed" | "closed";
  head: string;
  seats: SeatView[];
  answered: number;
  total: number;
  sealedLine: string | null;
  willBeAbsent: AgentHandle[];
  closeSentence: string | null;
  absentSentence: string | null;
  openedLine: string | null;
  canClose: boolean;
  canVerdict: boolean;
};

const nameOf = (h: AgentHandle): string => PARTICIPANT_DEFAULTS[h].displayName;

export function blindView(ask: AskView, o: { thinking: readonly AgentHandle[]; pingOnly: readonly AgentHandle[] }): BlindView {
  const closed = ask.closedAt != null;
  const absent = new Set(ask.absent ?? []);
  const bySeat = new Map((ask.seats ?? []).map((s) => [s.handle, s]));
  const total = ask.targets.length;
  const seats = ask.targets.map((handle): SeatView => {
    const seat = bySeat.get(handle);
    const answered = Boolean(ask.answers[handle]);
    const at = seat?.answeredAt ?? null;
    const name = nameOf(handle);
    const ping = !answered && !closed && o.pingOnly.includes(handle);
    if (answered) {
      const visible = at ? `in at ${formatShortTime(at)}` : "in";
      return { handle, name, state: "in", at, n: seat?.arrivalIndex ?? null, ping: false, visible, spoken: `${name}, ${at ? `in at ${formatShortTime(at)}` : "in"}` };
    }
    if (closed) return { handle, name, state: "absent", at: null, n: null, ping: false, visible: BLIND_COPY.absent, spoken: `${name}, absent` };
    if (o.thinking.includes(handle)) return { handle, name, state: "writing", at: null, n: null, ping, visible: BLIND_COPY.writing, spoken: `${name}, writing` };
    return { handle, name, state: "out", at: null, n: null, ping, visible: BLIND_COPY.stillOut, spoken: `${name}, still out` };
  });
  const answered = seats.filter((s) => s.state === "in").length;
  const missing = ask.targets.filter((h) => !ask.answers[h]);
  const willBeAbsent = closed ? [] : missing;
  const absentList = closed ? [...absent] : [];
  const verdictAsked = Boolean(ask.verdictArtifactId);
  return {
    phase: closed ? "closed" : "sealed",
    head: closed ? `Closed at ${formatShortTime(ask.closedAt!)}, ${answered} of ${total} answered` : `${answered} of ${total} in`,
    seats,
    answered,
    total,
    sealedLine: closed ? null : BLIND_COPY.sealedLine,
    willBeAbsent,
    closeSentence: closed
      ? null
      : willBeAbsent.length
        ? `Closing now leaves out ${nameList(willBeAbsent)}. ${willBeAbsent.length === 1 ? "It cannot" : "They cannot"} answer after that.`
        : "Every agent is in. The answers open to the room.",
    absentSentence: absentList.length ? `Absent: ${nameList(absentList)}. ${absentList.length === 1 ? "It did" : "They did"} not answer before the ask closed.` : null,
    openedLine: closed ? `Open to the room since ${formatShortTime(ask.closedAt!)}.` : null,
    canClose: !closed && answered > 0,
    canVerdict: closed && answered >= 2 && !verdictAsked,
  };
}

export type AnswerNote = { kind: "sealed" | "numbered"; text: string; spoken: string; basis?: boolean };

/** The note under an agent's answer to a blind ask: "Sealed ..." until it closes, then "Answer n of m" in arrival order. `sealed` is the row's own flag. */
export function answerNoteOf(ask: AskView, messageId: string, sealed: boolean): AnswerNote | null {
  if (!ask.blind) return null;
  const mine = Object.values(ask.answers).includes(messageId);
  if (!mine) return null;
  if (sealed || ask.closedAt == null) {
    return { kind: "sealed", text: "Sealed from the other agents", spoken: "Sealed from the other agents" };
  }
  const order = [...(ask.seats ?? [])].filter((s) => s.arrivalIndex != null && ask.answers[s.handle]).sort((a, b) => a.arrivalIndex! - b.arrivalIndex!);
  const seat = order.find((s) => ask.answers[s.handle] === messageId);
  const n = seat ? order.indexOf(seat) + 1 : null;
  if (n == null) return null;
  const basis = ask.primaryAnswerId === messageId;
  const text = `Answer ${n} of ${order.length}`;
  return { kind: "numbered", text, spoken: basis ? `${text}, the basis` : text, basis };
}

export type Position = { handle: AgentHandle; name: string; n: number; line: string; basis: boolean };
export type VerdictCard = {
  positions: Position[];
  absentSentence: string | null;
  chairLine: string | null;
  disagreement: string | null;
  missing: string[];
  missingLine: string | null;
};

const DISAGREE = "Where we still disagree";
const headingOf = (l: string): string => l.replace(/^[\s#>*_\-+\d.)]+/, "").replace(/[\s*_:.]+$/, "").toLowerCase();

/** The body of one of the chair's sections, from its heading to the next of the four. Plain text: no markup is kept, nothing is rendered as a card. */
export function sectionOf(text: string, section: string): string | null {
  const want = section.toLowerCase();
  const names = ["the call", "how sure", "where we still disagree", "what would change the answer"];
  const lines = stripControlAndBidiChars(text).split(/\r\n|\r|\n/);
  const isHead = (l: string, name: string) => {
    const h = headingOf(l);
    return h === name || h.startsWith(`${name}:`) || h.startsWith(`${name} -`) || h.startsWith(`${name} —`);
  };
  const start = lines.findIndex((l) => isHead(l, want));
  if (start < 0) return null;
  const body: string[] = [];
  const first = lines[start]!.replace(/^[\s#>*_\-+\d.)]+/, "");
  const inline = first.slice(first.toLowerCase().indexOf(want) + want.length).replace(/^[\s*_:.\-—]+/, "").trim();
  if (inline) body.push(inline);
  for (const l of lines.slice(start + 1)) {
    if (names.some((n) => n !== want && isHead(l, n))) break;
    body.push(l.replace(/^\s*[#>]+\s*/, "").replace(/^\s*[-*+]\s+/, "").replace(/[*_`]/g, "").trimEnd());
  }
  const out = body.join("\n").replace(/\n{2,}/g, "\n").trim();
  return out || null;
}

/**
 * A live verdict is a blocks artifact (B12 requires kind "blocks" with a heading block for each of the four sections), so its content is JSON.
 * It is read as plain lines: a heading block is a "## " line, every other block its plain words. Anything that is not blocks JSON (the demo's
 * markdown, an older text verdict) is read as it is.
 */
export function verdictPlainText(content: string): string {
  const doc = parseBlocks(content);
  if (!doc) return content;
  const lines: string[] = [];
  for (const b of doc.blocks) {
    switch (b.type) {
      case "heading":
        lines.push(`## ${b.text.replace(/\s+/g, " ").trim()}`);
        break;
      case "text":
        lines.push(b.text);
        break;
      case "callout":
        if (b.title) lines.push(b.title);
        lines.push(b.text);
        break;
      case "draft":
        lines.push(b.text);
        break;
      case "checklist":
        for (const i of b.items) lines.push(`- ${i.text}`);
        break;
      case "table":
        for (const r of b.rows) lines.push(r.join(" | "));
        break;
      case "link_list":
        for (const i of b.items) lines.push(`- ${i.label}`);
        break;
    }
  }
  return lines.join("\n");
}

export function verdictCardOf(input: { ask: AskView; answers: readonly AskAnswerPreview[]; artifactText: string | null }): VerdictCard {
  const { ask, answers } = input;
  const artifactText = input.artifactText == null ? null : verdictPlainText(input.artifactText);
  const positions = [...answers]
    .sort((a, b) => a.index - b.index)
    .map((a): Position => ({
      handle: a.participant,
      name: nameOf(a.participant),
      n: a.index,
      line: taskOneLine((stripControlAndBidiChars(a.text).split(/\n/).find((l) => l.trim()) ?? a.text).trim(), 140),
      basis: ask.primaryAnswerId === a.messageId,
    }));
  const absent = ask.absent ?? [];
  const missing = artifactText == null ? [] : taskCouncilMissingSections(artifactText);
  const disagreement = artifactText == null ? null : sectionOf(artifactText, DISAGREE);
  return {
    positions,
    absentSentence: absent.length ? `Absent: ${nameList(absent)}.` : null,
    chairLine: ask.chair ? `${nameOf(ask.chair)} wrote this verdict.` : null,
    disagreement,
    missing,
    missingLine: artifactText != null && missing.includes(DISAGREE) ? `This verdict has no ${DISAGREE} section, so Parley cannot say where they differ.` : null,
  };
}
