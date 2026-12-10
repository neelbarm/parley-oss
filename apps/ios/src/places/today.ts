// Ownership: Today v0 rules — which message is the rundown, and what "Due today" is. Pure; the data
// behind it (Main's room, later `today.summary`) is read in one place (`useTodayData`).
import type { ArtifactKind, BlocksArtifact } from "@parley/core";
import type { ArtifactSummary, FeedMessage } from "../data/types";

/**
 * The latest rundown in Main: Instinct's newest finished message on the `today` topic, or (until the backend tags
 * rundowns) its newest message that calls itself one. Instinct keeps Today by default.
 */
export function findRundown(messages: readonly FeedMessage[]): FeedMessage | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.author !== "instinct" || m.status === "thinking") continue;
    if (m.topic === "today" || /\brundown\b/i.test(m.text)) return m;
  }
  return null;
}

/** The existing Today brief: Main's `slug: "today"` blocks artifact. */
export function findBrief(artifacts: Record<string, ArtifactSummary>): ArtifactSummary | null {
  return Object.values(artifacts).find((a) => a.slug === "today" && (a.kind as ArtifactKind) === "blocks") ?? null;
}

export type DueRow = { id: string; text: string; done: boolean };

/** The brief's checklist items, ticks applied: open ones first in brief order, done ones sunk to the bottom. */
export function dueRows(doc: BlocksArtifact | null, ticks: Record<string, boolean> = {}): DueRow[] {
  if (!doc) return [];
  const rows: DueRow[] = [];
  for (const b of doc.blocks) {
    if (b.type !== "checklist") continue;
    for (const item of b.items) rows.push({ id: item.id, text: item.text, done: item.id in ticks ? Boolean(ticks[item.id]) : Boolean(item.done) });
  }
  return [...rows.filter((r) => !r.done), ...rows.filter((r) => r.done)];
}

export function dueOpenCount(rows: readonly DueRow[]): number {
  return rows.filter((r) => !r.done).length;
}

/** The rundown on Today: up to four sentences. */
export const RUNDOWN_MAX_SENTENCES = 4;

/** The first `max` whole sentences (they read complete, so no "…"). A sentence ends at . ! or ? before a space or the end. */
export function clampSentences(text: string, max: number): string {
  const parts = text.trim().match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)\s*/g) ?? [text];
  if (parts.length <= max) return text.trim();
  return parts.slice(0, max).join("").trim();
}
