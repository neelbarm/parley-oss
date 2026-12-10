/**
 * Ownership: FINISH, a finish line on tasks (`packages/core/src/tasks/finish.ts`). The owner's "Done when" lines (0 to 5, each one line of
 * 1 to 140 characters, written by the owner and stored on the task once), the agent's checks against them (`result.checks`, at most one
 * `{n, met, note?}` per item, strict), the three states every client draws (met, not met, not checked), the card's counts, and
 * the Send-back prefill. Pure: nothing here reads a clock or a database.
 */

import { z } from "zod";
import { TASK_LIMITS } from "../constants";
import { TASK_COPY } from "../copy";
import { taskClip, taskLineOk, taskOneLine } from "./text";

const LINE_MESSAGE = "one line of plain text, no hidden characters";


/** `taskFill`'s rule, kept here so this module never imports `./schema` through `./sentences` (schema imports this one). */
function taskFill(template: string, vars: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => (vars[k] === undefined ? "" : String(vars[k])));
}

/** One of the owner's lines: trimmed, 1 to 140 characters, one line of plain text. */
export const taskDoneWhenLineSchema = z
  .string()
  .trim()
  .min(1)
  .max(TASK_LIMITS.doneWhenChars)
  .refine((t) => taskLineOk(t), LINE_MESSAGE);

/** The owner's finish line on the create sheet: 0 to 5 lines. */
export const taskDoneWhenSchema = z.array(taskDoneWhenLineSchema).max(TASK_LIMITS.doneWhenMax);

const N_MESSAGE = `n is the item's number in done_when: a whole number from 1 to ${TASK_LIMITS.doneWhenMax}`;
const MET_MESSAGE = "met is true or false: true only if the result meets that item";

/**
 * One check by the agent that files the result. `n` is the item's number (1-based). The note is untrusted text and is forgiven,
 * never refused (FINISH review): null or blank is no note, and any other text is made one line, hidden characters removed, cut to
 * 200 characters. Only a note that is not text, or past the 4,000-character message cap, is refused.
 */
export const taskFinishCheckSchema = z
  .object({
    n: z.number({ error: N_MESSAGE }).int(N_MESSAGE).min(1, N_MESSAGE).max(TASK_LIMITS.doneWhenMax, N_MESSAGE),
    met: z.boolean({ error: MET_MESSAGE }),
    note: z.string({ error: "note is text, at most 200 characters, or left out" }).max(TASK_LIMITS.messageChars).nullable().optional(),
  })
  .strict()
  .transform(({ n, met, note }): { n: number; met: boolean; note?: string } => {
    const clean = typeof note === "string" ? taskOneLine(note, TASK_LIMITS.checkNoteChars) : "";
    return clean.length > 0 ? { n, met, note: clean } : { n, met };
  });
export type TaskFinishCheck = z.output<typeof taskFinishCheckSchema>;

/**
 * `result.checks`: up to 5 checks, each item at most once. An empty list is the same as none. Whether `n` is on this task's line
 * is checked with the task (below).
 */
export const taskFinishChecksSchema = z
  .array(taskFinishCheckSchema)
  .max(TASK_LIMITS.doneWhenMax, `at most ${TASK_LIMITS.doneWhenMax} checks, one per item of done_when`)
  .superRefine((checks, ctx) => {
    const seen = new Set<number>();
    checks.forEach((c, i) => {
      if (seen.has(c.n)) ctx.addIssue({ code: "custom", path: [i, "n"], message: `item ${c.n} is checked twice; send one check per item` });
      seen.add(c.n);
    });
  })
  .transform((checks) => (checks.length > 0 ? checks : undefined));

/**
 * The checks against this task's finish line, which the schema cannot know: every `n` must be one of its items, and a task with
 * no finish line takes no checks. Paths are the turn's own (`result.checks.1.n`), for `422 SHAPE`'s `issues`.
 */
export function taskFinishCheckIssues(checks: readonly TaskFinishCheck[] | undefined, total: number): { path: string; message: string }[] {
  if (checks === undefined) return [];
  if (total === 0) return [{ path: "result.checks", message: "this task has no done_when, so send no checks" }];
  const out: { path: string; message: string }[] = [];
  checks.forEach((c, i) => {
    if (c.n > total) out.push({ path: `result.checks.${i}.n`, message: `done_when has ${total} items, numbered 1 to ${total}` });
  });
  return out;
}

export type TaskFinishState = "met" | "unmet" | "unchecked";
export type TaskFinishRow = { n: number; text: string; state: TaskFinishState; note: string | null };
export type TaskFinishCount = { total: number; met: number; unchecked: number };

/** Each of the owner's items with its state. An item the agent did not check is "unchecked"; a check for no item is ignored. */
export function taskFinishRows(doneWhen: readonly string[] | undefined, checks?: readonly TaskFinishCheck[] | null): TaskFinishRow[] {
  return (doneWhen ?? []).map((text, i) => {
    const c = (checks ?? []).find((x) => x.n === i + 1);
    return { n: i + 1, text, state: c === undefined ? "unchecked" : c.met ? "met" : "unmet", note: c?.note ?? null };
  });
}

/** The card's counts, or null when the task has no finish line. */
export function taskFinishCount(doneWhen: readonly string[] | undefined, checks?: readonly TaskFinishCheck[] | null): TaskFinishCount | null {
  const rows = taskFinishRows(doneWhen, checks);
  if (rows.length === 0) return null;
  return { total: rows.length, met: rows.filter((r) => r.state === "met").length, unchecked: rows.filter((r) => r.state === "unchecked").length };
}

/** "2 of 3 done": the card's quiet chip. */
export function taskFinishChip(count: TaskFinishCount): string {
  return taskFill(TASK_COPY.finish.chip, { met: count.met, total: count.total });
}

/** "1, 3 and 4" */
function listWords(ns: readonly string[]): string {
  if (ns.length <= 1) return ns.join("");
  return `${ns.slice(0, -1).join(", ")} and ${ns[ns.length - 1]}`;
}

function numbersOnly(ns: readonly number[]): string {
  const F = TASK_COPY.finish;
  return ns.length === 1 ? taskFill(F.sendBackItem, { n: ns[0]! }) : taskFill(F.sendBackItems, { list: listWords(ns.map(String)) });
}

/** The owner's line, quoted as the owner wrote it: one line, a closing "." or ";" dropped (the sentence ends it), a "?" or "!" kept. */
function quoted(text: string): string {
  return `“${taskOneLine(text, TASK_LIMITS.doneWhenChars).replace(/[.;]+$/, "")}”`;
}

/**
 * What Send back starts with: the items not met, then the items not checked, quoted in the owner's own words, on one line that fits the
 * note (280 characters). When the owner's words do not fit, the items go by number ("items 1 and 3"): the lead has the list in its brief.
 * Built from the owner's words only, never the agent's note: the note goes back to the lead marked as the owner's. Empty when all are met.
 */
export function taskSendBackPrefill(doneWhen: readonly string[] | undefined, checks?: readonly TaskFinishCheck[] | null): string {
  const F = TASK_COPY.finish;
  const rows = taskFinishRows(doneWhen, checks);
  const unmet = rows.filter((r) => r.state === "unmet");
  const unchecked = rows.filter((r) => r.state === "unchecked");
  if (unmet.length === 0 && unchecked.length === 0) return "";
  const words = (rs: readonly TaskFinishRow[]) => listWords(rs.map((r) => quoted(r.text)));
  const build = (fmt: (rs: readonly TaskFinishRow[]) => string) =>
    [unmet.length > 0 ? taskFill(F.sendBackUnmet, { items: fmt(unmet) }) : "", unchecked.length > 0 ? taskFill(F.sendBackUnchecked, { items: fmt(unchecked) }) : ""]
      .filter(Boolean)
      .join(" ");
  const full = build(words);
  if (full.length <= TASK_LIMITS.noteChars) return full;
  return taskClip(
    build((rs) => numbersOnly(rs.map((r) => r.n))),
    TASK_LIMITS.noteChars,
  );
}

/**
 * The iPhone dock's one line, collapsed: the count, then the first item not met (or, when none, the first not checked) in the owner's
 * words, e.g. "1 of 3 done · Not met: The payment reference". Just the count when all are met; empty with no finish line.
 */
export function taskFinishSummary(doneWhen: readonly string[] | undefined, checks?: readonly TaskFinishCheck[] | null): string {
  const F = TASK_COPY.finish;
  const count = taskFinishCount(doneWhen, checks);
  if (!count) return "";
  const rows = taskFinishRows(doneWhen, checks);
  const first = rows.find((r) => r.state === "unmet") ?? rows.find((r) => r.state === "unchecked");
  const chip = taskFinishChip(count);
  if (!first) return chip;
  return taskFill(F.summary, { chip, word: first.state === "unmet" ? F.unmet : F.unchecked, text: taskOneLine(first.text, TASK_LIMITS.doneWhenChars) });
}

/**
 * The runner's checks, read leniently (a refused runner result cancels the ticket and parks the task, so a bad entry is dropped
 * and that item reads as not checked): a whole `n` on the line, the first check of each item, and the note made one line and cut
 * to 200 characters. Nothing at all when the task has no finish line.
 */
export function taskFinishFromRunner(raw: readonly unknown[] | null | undefined, total: number): TaskFinishCheck[] | undefined {
  if (!raw || total <= 0) return undefined;
  const out: TaskFinishCheck[] = [];
  for (const entry of raw.slice(0, TASK_LIMITS.doneWhenMax * 4)) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) continue;
    const e = entry as Record<string, unknown>;
    const n = e.n;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > total || typeof e.met !== "boolean") continue;
    if (out.some((c) => c.n === n)) continue;
    const check: TaskFinishCheck = { n, met: e.met };
    if (typeof e.note === "string") {
      const note = taskOneLine(e.note, TASK_LIMITS.checkNoteChars);
      if (note.length > 0 && taskLineOk(note)) check.note = note;
    }
    out.push(check);
  }
  return out.length > 0 ? out : undefined;
}
