/**
 * Ownership: Unit tests for frame-coalesced `StreamingTextChunker` and stable word-chunk bookkeeping.
 */

import { describe, expect, it } from "vitest";
import { StreamingTextChunker, type FrameScheduler } from "../streaming";

function createManualScheduler() {
  let nextHandle = 1;
  let clock = 1000;
  const callbacks = new Map<number, () => void>();
  let scheduleCount = 0;

  const scheduler: FrameScheduler = {
    requestFrame(cb) {
      scheduleCount += 1;
      const handle = nextHandle++;
      callbacks.set(handle, cb);
      return handle;
    },
    cancelFrame(handle) {
      callbacks.delete(handle);
    },
    now: () => clock,
  };

  return {
    scheduler,
    get scheduleCount() {
      return scheduleCount;
    },
    flushNextFrame(advanceMs = 16) {
      clock += advanceMs;
      const first = callbacks.entries().next();
      if (first.done) return false;
      const [handle, cb] = first.value;
      callbacks.delete(handle);
      cb();
      return true;
    },
  };
}

describe("StreamingTextChunker", () => {
  it("coalesces multiple deltas into one commit per animation frame with stable chunk IDs", () => {
    const manual = createManualScheduler();
    const commits: number[] = [];
    const chunker = new StreamingTextChunker({
      wordsPerFrame: 2,
      scheduler: manual.scheduler,
      onCommit: (snap) => commits.push(snap.chunks.length),
    });

    chunker.pushDelta("Hello ");
    chunker.pushDelta("world ");
    chunker.pushDelta("from Parley");
    expect(manual.scheduleCount).toBe(1);
    expect(chunker.getSnapshot().revealedText).toBe("");

    // Frame 1 commits 2 words
    manual.flushNextFrame();
    const snap1 = chunker.getSnapshot();
    expect(snap1.revealedText).toBe("Hello world ");
    expect(snap1.chunks.length).toBe(1);
    const firstChunkId = snap1.chunks[0]!.id;
    const firstCommittedAt = snap1.chunks[0]!.committedAtMs;

    // Frame 2 commits remaining 2 words
    manual.flushNextFrame();
    const snap2 = chunker.getSnapshot();
    expect(snap2.revealedText).toBe("Hello world from Parley");
    expect(snap2.chunks.length).toBe(2);
    // Pool rule: chunk 0 keeps identical id and committedAtMs
    expect(snap2.chunks[0]!.id).toBe(firstChunkId);
    expect(snap2.chunks[0]!.committedAtMs).toBe(firstCommittedAt);

    chunker.complete();
    expect(chunker.getSnapshot().isComplete).toBe(true);
    expect(commits).toEqual([1, 2]);
  });

  it("supports reducedMotion immediate commit and monotonic setTargetText", () => {
    const manual = createManualScheduler();
    const chunker = new StreamingTextChunker({
      reducedMotion: true,
      scheduler: manual.scheduler,
    });

    chunker.setTargetText("One two three four");
    manual.flushNextFrame();
    const snap = chunker.getSnapshot();
    expect(snap.revealedText).toBe("One two three four");
    expect(snap.chunks[0]!.animate).toBe(false);

    chunker.reset();
    expect(chunker.getSnapshot().revealedText).toBe("");
    expect(chunker.getSnapshot().chunks).toEqual([]);
  });
});
