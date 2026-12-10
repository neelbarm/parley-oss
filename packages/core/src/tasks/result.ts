/**
 * Ownership: The result card composer: the lead's text under its name, then Parley's facts sections
 * written from rows only, and the folded log (`packages/core/src/tasks/result.ts`),
 * including the expired card. TB4 writes the `blocks` artifact from this.
 */

import { TASK_LIMITS } from "../constants";
import { TASK_COPY } from "../copy";
import { blocksArtifactSchema, type Block, type BlocksArtifact } from "../schemas";
import type { TaskEndReason, TaskLogEntry, TaskState } from "./schema";
import { taskStepNumber } from "./schema";
import { taskFill, taskLogSentence, taskName } from "./sentences";
import { taskOneLine, taskUtf8Bytes } from "./text";

const R = TASK_COPY.result;
const TEXT_BLOCK_CHARS = 20_000;

/** What the facts are made from: the task row as it ended and its log. No agent result text. */
export type TaskFactsRows = {
  state: TaskState;
  log: readonly TaskLogEntry[];
  endedAt: number;
  /** Runner runs for this task, if any ran. */
  runnerRuns?: number;
  names?: Readonly<Record<string, string>>;
  /** A council's basis: the log number of the round-one answer the owner marked. */
  basisTurn?: number;
};

/**
 * Which of the chair's four sections the verdict text has no heading for. A
 * heading is a line that is the section's name, or starts with it, once markdown marks, bullets and a
 * trailing colon are stripped; case does not matter.
 */
export function taskCouncilMissingSections(text: string): string[] {
  const lines = text.split(/\r\n|\r|\n/).map((l) => l.replace(/^[\s#>*_\-+\d.)]+/, "").replace(/[\s*_:.]+$/, "").toLowerCase());
  return TASK_COPY.councilVerdict.sections.filter((name) => {
    const want = name.toLowerCase();
    return !lines.some((l) => l === want || l.startsWith(`${want}:`) || l.startsWith(`${want} -`) || l.startsWith(`${want} —`));
  });
}

function durationWords(ms: number): string {
  const mins = Math.max(0, Math.round(ms / 60_000));
  if (mins < 60) return mins === 1 ? "1 minute" : `${mins} minutes`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const hs = h === 1 ? "1 hour" : `${h} hours`;
  return m === 0 ? hs : `${hs} ${m === 1 ? "1 minute" : `${m} minutes`}`;
}

/** One cell: one line, no hidden characters, at most 300 characters. Agent words never become markup. */
function cell(text: string): string {
  return taskOneLine(text, 300) || "–";
}

/**
 * The folded log (10): Parley's sentence per row, numbered, at most 8 KB. When it is longer, the first
 * and last rows are kept and the middle is counted.
 */
export function taskFoldLog(state: TaskState, log: readonly TaskLogEntry[], names?: Readonly<Record<string, string>>): string {
  const lines = [...log].sort((a, b) => a.n - b.n).map((e) => `${e.n}. ${taskLogSentence(e, state, names)}`);
  const all = lines.join("\n");
  const cap = TASK_LIMITS.foldedLogBytes;
  if (taskUtf8Bytes(all) <= cap) return all;
  const head: string[] = [];
  const tail: string[] = [];
  let i = 0;
  let j = lines.length - 1;
  let used = 120; // room for the "left out" line
  while (i <= j) {
    const next = head.length <= tail.length ? lines[i]! : lines[j]!;
    const size = taskUtf8Bytes(next) + 1;
    if (used + size > cap) break;
    used += size;
    if (head.length <= tail.length) {
      head.push(next);
      i += 1;
    } else {
      tail.unshift(next);
      j -= 1;
    }
  }
  const cut = j - i + 1;
  return [...head, taskFill(R.logCut, { count: cut }), ...tail].join("\n");
}

/** What was done, and Left open: the board's own facts (a work task). */
function stepSections(state: TaskState, name: (h: string | null) => string, by: Block): Block[] {
  const blocks: Block[] = [];
  const done = state.steps.filter((s) => s.status === "done");
  blocks.push({ type: "heading", level: 2, text: R.doneHeading }, by);
  if (done.length > 0) {
    blocks.push({
      type: "table",
      headers: [...R.stepColumns],
      rows: done.map((s) => [String(taskStepNumber(s.id)), name(s.owner), cell(s.text), s.note !== undefined ? cell(s.note) : "–"]),
    });
  } else {
    blocks.push({ type: "text", text: R.noneDone });
  }

  const open = state.steps.filter((s) => s.status !== "done" && s.status !== "skipped");
  blocks.push({ type: "heading", level: 2, text: R.openHeading });
  if (open.length > 0) {
    blocks.push({
      type: "table",
      headers: [...R.stepColumns],
      rows: open.map((s) => [String(taskStepNumber(s.id)), name(s.owner), cell(s.text), TASK_COPY.status[s.status]]),
    });
  } else {
    blocks.push({ type: "text", text: R.nothingOpen });
  }
  return blocks;
}

/**
 * Parley's facts sections: What was done, Left open, Who did what, Budget (and Who was absent in a
 * council), then the folded log. A function of rows only; agent-written step text and notes appear
 * only flattened inside table cells.
 */
export function taskResultFacts(rows: TaskFactsRows): Block[] {
  const { state, names } = rows;
  const name = (h: string | null) => (h === null ? TASK_COPY.status.unowned : taskName(h, names));
  const blocks: Block[] = [];
  const by = { type: "text", text: R.byParley } as const;

  if (state.council) {
    // A council has no board: its card says what each member held (from the sealed rows) and which answer is the basis.
    const answerOf = (member: string, round: 1 | 2): TaskLogEntry | undefined =>
      rows.log.find((e) => e.actor === member && e.sealed === true && e.detail?.phase === round && e.kind !== "refused");
    blocks.push({ type: "heading", level: 2, text: R.positionsHeading }, by);
    blocks.push({
      type: "table",
      headers: [...R.positionColumns],
      rows: state.members.map((m) => [
        name(m.participant),
        cell(answerOf(m.participant, 1)?.text ?? R.noAnswer),
        cell(answerOf(m.participant, 2)?.text ?? R.noAnswer),
      ]),
    });
    const basis = rows.basisTurn !== undefined ? rows.log.find((e) => e.n === rows.basisTurn && e.detail?.phase === 1) : undefined;
    blocks.push({ type: "text", text: basis ? taskFill(R.basis, { name: name(basis.actor) }) : R.noBasis });
  } else {
    blocks.push(...stepSections(state, name, by));
  }

  const made: Record<string, number> = {};
  for (const e of rows.log) if (e.detail?.wrote === true) made[e.actor] = (made[e.actor] ?? 0) + 1;
  blocks.push({ type: "heading", level: 2, text: R.whoHeading });
  blocks.push({
    type: "table",
    headers: [...R.whoColumns],
    rows: state.members.map((m) => [name(m.participant), String(state.agentTurns[m.participant] ?? 0), String(made[m.participant] ?? 0)]),
  });

  if (state.council) {
    const absent = [...new Set([...state.council.absent[1], ...state.council.absent[2]])];
    blocks.push({ type: "heading", level: 2, text: R.absentHeading });
    blocks.push({ type: "text", text: absent.length > 0 ? absent.map((a) => name(a)).join(", ") : R.nobodyAbsent });
  }

  const start = state.startedAt ?? state.createdAt;
  let budget = taskFill(R.budget, {
    turns: state.budget.turnsUsed,
    turnsMax: state.budget.turnsMax,
    writes: state.budget.writesUsed,
    writesMax: state.budget.writesMax,
    time: durationWords(rows.endedAt - start),
  });
  if (rows.runnerRuns !== undefined && rows.runnerRuns > 0) budget += ` ${rows.runnerRuns} runs on your Mac.`;
  blocks.push({ type: "heading", level: 2, text: R.budgetHeading }, { type: "text", text: budget });

  blocks.push({ type: "heading", level: 2, text: R.logHeading }, { type: "text", text: taskFoldLog(state, rows.log, names) || "–" });
  return blocks;
}

const LINE_END_RE = /\r\n|\r|\n/;
/** Quote and list markers that may sit before a heading's `#` (`> # x`, `- # x`, `1. # x`). */
const ATX_RE = /^(\s{0,3}(?:(?:>\s?|[-*+]\s+|\d{1,9}[.)]\s+))*\s{0,3})#/;
/**
 * A setext underline (`===` or `---`), at any indent and behind any quote or list markers
 * (`> ===`, `- x` then `    ---`): escaped so it never turns the line above into a heading.
 * Scanned, not matched by one regex: the lead controls this text, and a nested optional-space
 * pattern backtracks exponentially on a long run of `> ` or `-  `.
 */
function isSetextUnderline(line: string): boolean {
  let i = 0;
  for (;;) {
    while (i < line.length && /\s/.test(line[i]!)) i += 1;
    const c = line[i];
    if (c === ">") {
      i += 1;
    } else if ((c === "-" || c === "*" || c === "+") && i + 1 < line.length && /\s/.test(line[i + 1]!)) {
      i += 1;
    } else if (c !== undefined && c >= "0" && c <= "9") {
      let j = i;
      while (j < line.length && line[j]! >= "0" && line[j]! <= "9") j += 1;
      if (j - i <= 9 && (line[j] === "." || line[j] === ")") && j + 1 < line.length && /\s/.test(line[j + 1]!)) i = j + 1;
      else break;
    } else {
      break;
    }
  }
  return /^(?:=+|-+)\s*$/.test(line.slice(i));
}
/** Quote, list and table markers before the words of a line, stripped to compare it with Parley's lines. */
const MARKER_PREFIX_RE = /^(?:\s*(?:>|[-*+|]|\d{1,9}[.)]))+\s*/;
const FENCE_RE = /^\s{0,3}(?:`{3,}|~{3,})/;
/** Raw lines of the lead's text are split before escaping, so an escaped piece stays under 20,000. */
const RAW_PIECE_CHARS = 9_000;

/** Parley's own short lines and headings; a lead line equal to one is marked as the lead's. */
export function parleyMarkers(): Set<string> {
  const out = new Set<string>();
  for (const v of Object.values(R)) if (typeof v === "string" && !v.includes("{")) out.add(v.toLowerCase());
  // The labels of the arranged result: the board card's header and its meta line.
  for (const v of [TASK_COPY.present.fromBoard, TASK_COPY.present.writtenByParley, TASK_COPY.present.asWritten, TASK_COPY.present.arrangedView]) out.add(v.toLowerCase());
  return out;
}

/** Escapes what renders inline as markup or a link: backslashes first, then `<` and `[`. */
function escapeInline(text: string): string {
  // `|` too: a pipe table needs unescaped pipes, so the lead can write none that look like Parley's.
  return text.replace(/\\/g, "\\\\").replace(/[<[|]/g, (c) => `\\${c}`);
}

/** At a line start: no heading (ATX, behind quote or list markers, or setext), no fence, no copy of Parley's lines. */
function neutraliseLineStart(line: string, markers: Set<string>): string {
  let out = line;
  const atx = ATX_RE.exec(out);
  if (atx) out = `${atx[1]}\\#${out.slice(atx[0].length)}`;
  if (isSetextUnderline(out) || FENCE_RE.test(out)) out = `\\${out}`;
  // `1.`, `+` and `|` before the words count as markers too, so "1. Written by Parley…" is marked.
  const bare = out.replace(MARKER_PREFIX_RE, "").replace(/[\\#>*_`~=+|\-\s]+/g, " ").trim().toLowerCase();
  if (bare.length > 0 && (markers.has(bare) || markers.has(`${bare}.`) || bare.startsWith("written by"))) out = `${R.quotedLine}${out}`;
  return out;
}

function splitRaw(line: string, size: number): string[] {
  if (line.length <= size) return [line];
  const out: string[] = [];
  let i = 0;
  while (i < line.length) {
    let end = Math.min(line.length, i + size);
    const c = line.charCodeAt(end - 1);
    if (end < line.length && c >= 0xd800 && c <= 0xdbff) end -= 1;
    out.push(line.slice(i, end));
    i = end;
  }
  return out;
}

/**
 * The lead's text as lines safe under both Markdown and plain rendering (review S3). Line ends are
 * CRLF, CR or LF (CommonMark's three). Each raw line is split into pieces of at most 9,000 before
 * escaping, so no escape is ever cut; every piece then starts a line, and every line start is
 * neutralised: headings, setext underlines, fences, raw HTML, links, and copies of Parley's lines.
 * RENDERING CONTRACT (TB4, resolves the TB1 review's "plain text or Markdown escapes" contradiction):
 * the Result section's `text` blocks are rendered as Markdown through the clients' safe path (raw
 * HTML neutralised, no images, links classified and inert until tapped; `Markdown` on Mac,
 * `AgentMarkdown` on iOS, `safeMarkdown.ts`). The backslash escapes are Markdown escapes: they are
 * invisible there and are the first defence. Plain-text rendering of this section is NOT supported
 * (it would show the backslashes). Everything else on the card (headings, table cells, the facts
 * text and the log) is Parley's own text or flattened one-line cells and carries no lead text.
 */
export function taskEscapeLeadText(text: string): string[] {
  const markers = parleyMarkers();
  return text
    .split(LINE_END_RE)
    .flatMap((line) => splitRaw(line, RAW_PIECE_CHARS))
    .map((piece) => neutraliseLineStart(escapeInline(piece), markers));
}

/** Backwards-compatible name: the lead's text escaped and joined with newlines. */
export function taskEscapeHeadings(text: string): string {
  return taskEscapeLeadText(text).join("\n");
}

/** Packs lines into text blocks of at most `size` characters, never splitting a line. */
function chunks(lines: readonly string[], size: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const line of lines) {
    const next = cur.length === 0 ? line : `${cur}\n${line}`;
    if (next.length > size && cur.length > 0) {
      out.push(cur);
      cur = line;
    } else {
      cur = next;
    }
  }
  if (cur.length > 0) out.push(cur);
  return out.filter((c) => c.trim().length > 0);
}

export type TaskResultInput = TaskFactsRows & {
  /** The lead's accepted text (markdown, at most 50 KB). Absent when nobody filed one. */
  resultText?: string;
  endReason: TaskEndReason;
  /** True when the lead's text was cut so the card fits its size cap (TB4); a line says so. */
  resultCut?: boolean;
  /**
   * Members who took at least one turn, written by Parley from the turn rows (never from the lead's
   * text). Stored on the first `report` block so an old card still shows who took part.
   */
  credited?: readonly { handle: string; name: string }[];
  /**
   * Write the lead's text as `report` blocks. Off by default: a client built before
   * `report` existed validates the whole blocks artifact and refuses one with an unknown block type, so
   * the card would not open at all. Until every client draws `report`, the text stays escaped `text`.
   */
  reportBlocks?: boolean;
};

/**
 * The result card (10): **Result** (the lead's text, under its name, in `report` blocks, or escaped `text` blocks while `reportBlocks` is off), then
 * `taskResultFacts`. The order is fixed and an agent can write no heading block, so a fake
 * "What was done" in its text stays inside its own section.
 */
export function taskComposeResult(input: TaskResultInput): BlocksArtifact {
  const { state, names } = input;
  const blocks: Block[] = [{ type: "heading", level: 2, text: R.resultHeading }];
  const author = state.council?.chair ?? state.lead;
  if (input.resultText !== undefined && input.resultText.trim().length > 0 && input.endReason === "accepted") {
    blocks.push({ type: "text", text: taskFill(R.byLead, { name: taskName(author, names) }) });
    if (input.reportBlocks !== true) {
      for (const c of chunks(taskEscapeLeadText(input.resultText), TEXT_BLOCK_CHARS)) blocks.push({ type: "text", text: c });
    } else {
      // The lead's words as written, in `report` blocks: clients draw them through core's typed parse, never as markup.
      const lines = input.resultText.split(LINE_END_RE).flatMap((line) => splitRaw(line, TEXT_BLOCK_CHARS));
      chunks(lines, TEXT_BLOCK_CHARS).forEach((text, i) => {
        const credited = i === 0 && input.credited !== undefined && input.credited.length > 0 ? input.credited.slice(0, 8).map((c) => ({ handle: c.handle, name: c.name })) : undefined;
        blocks.push({ type: "report", text, ...(credited !== undefined ? { credited } : {}) });
      });
    }
    if (input.resultCut === true) blocks.push({ type: "text", text: R.cut });
    if (state.council) {
      const missing = taskCouncilMissingSections(input.resultText);
      if (missing.length > 0) blocks.push({ type: "text", text: taskFill(R.missingSections, { sections: missing.join(", ") }) });
    }
  } else if (input.endReason === "expired") {
    const counted = state.steps.filter((s) => s.status !== "skipped");
    blocks.push({ type: "text", text: taskFill(R.expired, { done: counted.filter((s) => s.status === "done").length, total: counted.length }) });
  } else if (input.endReason === "stopped") {
    blocks.push({ type: "text", text: R.stopped });
  } else {
    blocks.push({ type: "text", text: R.noResult });
  }
  blocks.push(...taskResultFacts(input));
  return blocksArtifactSchema.parse({ blocks });
}
