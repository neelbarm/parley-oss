// Ownership: the words and small pieces every Tasks surface shares — display names, "when" in words, the budget line, step numbers,
// bold names inside one of Parley's sentences, and the one way agent text reaches the screen (inspected plain text; markdown only
// through the room's own renderer, whose links go through the link confirm).
import { PARTICIPANT_DEFAULTS, TASK_COPY, inspectUntrustedText, taskFill, taskStepNumber, type TaskStatus } from "@parley/core";
import type { ReactNode } from "react";
import type { TaskBudget, TaskMemberInfo } from "../../data/tasks/types";
import { formatClock } from "../../ui/time";
import { Markdown } from "../room/Markdown";

/** "Duet", "Muse"; an unknown handle is capitalised, never shown raw with its id shape. */
export function nameOf(handle: string): string {
  if (handle === "owner") return TASK_COPY.you;
  const known = (PARTICIPANT_DEFAULTS as Record<string, { displayName: string } | undefined>)[handle]?.displayName;
  if (known) return known;
  const clean = handle.replace(/[_-]+/g, " ").trim();
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : "Someone";
}

export function stepNo(stepId: string): number {
  return taskStepNumber(stepId);
}

const DAY = 86_400_000;
const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "long" });
const dateFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

/** "today at 18:00", "tomorrow at 18:00", "Thursday at 18:00", "Dec 20 at 18:00". */
export function whenWords(at: number, now: number = Date.now()): string {
  const startOf = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((startOf(at) - startOf(now)) / DAY);
  const time = formatClock(at);
  if (days === 0) return `today at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  if (days === -1) return `yesterday at ${time}`;
  if (days > 1 && days < 7) return `${dayFmt.format(at)} at ${time}`;
  return `${dateFmt.format(at)} at ${time}`;
}

/** "5 of 24 turns used, 1 of 12 writes. Ends tomorrow at 18:00." (core's template, the client's words for the time). */
export function budgetLine(b: TaskBudget, deadlineAt: number, now?: number): string {
  return taskFill(TASK_COPY.budgetLine, { used: b.turnsUsed, max: b.turnsMax, wused: b.writesUsed, wmax: b.writesMax, when: whenWords(deadlineAt, now) });
}

/** The last sentence of an ended task reads "Ended …": a past tense for the deadline. */
export function endedWords(status: TaskStatus): string {
  return status === "done" ? "Done" : status === "stopped" ? "Stopped" : status === "expired" ? "Expired" : "";
}

/** One of Parley's sentences with the first run of names in bold. Never parses markdown; the names are display names. */
export function emphasize(text: string, names: readonly string[]): ReactNode[] {
  const list = [...new Set(names)].filter(Boolean).sort((a, b) => b.length - a.length);
  if (list.length === 0) return [text];
  const esc = list.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = new RegExp(`\\b(${esc.join("|")})\\b`, "g");
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const m of text.matchAll(re)) {
    const i = m.index ?? 0;
    if (i > last) out.push(text.slice(last, i));
    out.push(<b key={key++}>{m[0]}</b>);
    last = i + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** The first sentence of a line in bold ("8 turns in." of "8 turns in. Continue?"), the rest plain. */
export function boldFirstSentence(text: string): ReactNode[] {
  const m = /^(.+?[.!?])(\s+.*)?$/s.exec(text);
  if (!m) return [text];
  return [<b key="b">{m[1]}</b>, m[2] ?? ""];
}

/** Agent text, as plain words: hidden and bidi characters removed. For a step, a note, a role, a quote. */
export function plain(text: string | null | undefined): string {
  return text ? inspectUntrustedText(text).displayPlainText : "";
}

export function UntrustedText({ text, className }: { text: string | null | undefined; className?: string }) {
  return <span className={className}>{plain(text)}</span>;
}

/** Agent text with safe markdown: inspected first, links go through the confirm, no raw HTML or images. */
export function UntrustedMarkdown({ text, className }: { text: string; className?: string }) {
  const inspected = inspectUntrustedText(text);
  if (inspected.hasControlChars) return <p className={`agent-text plain ${className ?? ""}`}>{inspected.displayPlainText}</p>;
  return <Markdown text={inspected.displayPlainText} className={className ?? "agent-text"} />;
}

/** "about once an hour", "about every 20 minutes": a usual gap between one agent's reads, in words. */
export function usualGapWords(ms: number): string {
  const minutes = ms / 60_000;
  if (minutes < 55) return `about every ${Math.max(5, Math.round(minutes / 5) * 5)} minutes`;
  const hours = ms / 3_600_000;
  if (hours < 1.5) return "about once an hour";
  if (hours < 36) return `about every ${Math.round(hours)} hours`;
  return `about every ${Math.round(hours / 24)} days`;
}

/**
 * How one member is reached, in a few words, from `tasks.get`'s memberInfo (core has no sentence for it): "Ping only" for an agent
 * reached by Ping or paste (Dots), "Usually checks in about once an hour" for one that polls, and "Checks in" while its gap is unknown.
 */
export function reachWords(info: Pick<TaskMemberInfo, "mode" | "usualGapMs"> | undefined, paused = false): string {
  if (paused) return "Paused";
  if (!info) return "Checks in";
  if (info.mode === "ping" || info.mode === "paste") return "Ping only";
  return info.usualGapMs !== null ? `Usually checks in ${usualGapWords(info.usualGapMs)}` : "Checks in";
}

/** True when the agent never checks in by itself (reached by Ping or paste). */
export function isPingOnlyMode(mode: string | undefined): boolean {
  return mode === "ping" || mode === "paste";
}
