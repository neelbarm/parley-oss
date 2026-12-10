// Ownership: closes feed gaps after a long sleep/offline stretch — the live window (newest N) may start past what we stored.
import type { RoomMessage } from "@parley/core";

export type FeedGap = { beforeSeq: number; closeAtSeq: number };

/** A gap exists when the new window's oldest seq is more than one past the newest seq we already hold. */
export function findGap(stored: readonly Pick<RoomMessage, "seq">[], window: readonly Pick<RoomMessage, "seq">[]): FeedGap | null {
  const newest = stored.length > 0 ? Math.max(...stored.map((m) => m.seq)) : 0;
  if (newest === 0 || window.length === 0) return null;
  const oldestInWindow = Math.min(...window.map((m) => m.seq));
  return oldestInWindow > newest + 1 ? { beforeSeq: oldestInWindow, closeAtSeq: newest + 1 } : null;
}

export type FetchBefore = (beforeSeq: number) => Promise<{ messages: RoomMessage[]; hasMore: boolean }>;

/** Pages backwards with `beforeSeq` until the page reaches the stored newest + 1 (or the server has no more). */
export async function backfillGap(gap: FeedGap, fetchBefore: FetchBefore, maxPages = 200): Promise<RoomMessage[]> {
  const out: RoomMessage[] = [];
  let before = gap.beforeSeq;
  for (let page = 0; page < maxPages; page += 1) {
    const r = await fetchBefore(before);
    if (r.messages.length === 0) break;
    out.push(...r.messages);
    const oldest = Math.min(...r.messages.map((m) => m.seq));
    if (oldest <= gap.closeAtSeq || !r.hasMore) break;
    before = oldest;
  }
  return out;
}
