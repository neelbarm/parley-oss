/**
 * Ownership: Frame-coalesced streaming text chunker (`packages/core/src/streaming.ts`).
 * Commits word chunks at most once per animation frame with stable IDs for already-rendered chunks.
 */

export type StreamRevealChunk = {
  readonly id: number;
  readonly text: string;
  readonly committedAtMs: number;
  readonly animate: boolean;
};

export type StreamChunkerSnapshot = {
  readonly chunks: readonly StreamRevealChunk[];
  readonly revealedText: string;
  readonly pendingText: string;
  readonly isStreaming: boolean;
  readonly isComplete: boolean;
};

export type FrameScheduler = {
  requestFrame: (cb: () => void) => number;
  cancelFrame: (handle: number) => void;
  now: () => number;
};

export type StreamingChunkerOptions = {
  wordsPerFrame?: number;
  reducedMotion?: boolean;
  scheduler?: FrameScheduler;
  onCommit?: (snapshot: StreamChunkerSnapshot) => void;
};

const defaultScheduler: FrameScheduler = {
  requestFrame: (cb) => Number(setTimeout(cb, 16)),
  cancelFrame: (handle) => clearTimeout(handle),
  now: () => Date.now(),
};

/**
 * Splits text into word-and-whitespace tokens whose concatenation equals `input`.
 */
export function tokenizeWordChunks(input: string): string[] {
  if (!input) return [];
  const raw = input.match(/\S+\s*|\s+/g);
  return raw ?? [input];
}

/**
 * Pure streaming text chunker controller with one commit per animation frame
 * and immutable reveal-chunk bookkeeping.
 */
export class StreamingTextChunker {
  private readonly wordsPerFrame: number;
  private readonly reducedMotion: boolean;
  private readonly scheduler: FrameScheduler;
  private readonly onCommit: ((snapshot: StreamChunkerSnapshot) => void) | undefined;

  private chunks: StreamRevealChunk[] = [];
  private revealedText = "";
  private targetText = "";
  private pendingTokens: string[] = [];
  private nextChunkId = 1;
  private scheduledFrameHandle: number | null = null;
  private completed = false;

  constructor(options?: StreamingChunkerOptions) {
    this.wordsPerFrame = Math.max(1, options?.wordsPerFrame ?? 2);
    this.reducedMotion = options?.reducedMotion ?? false;
    this.scheduler = options?.scheduler ?? defaultScheduler;
    this.onCommit = options?.onCommit;
  }

  /** Appends an incoming text delta without mutating already-committed chunks. */
  pushDelta(delta: string): void {
    if (!delta) return;
    this.targetText += delta;
    this.rebuildPendingTokens();
    this.ensureFrameScheduled();
  }

  /** Replaces target text monotonically from a full streaming snapshot. */
  setTargetText(fullText: string): void {
    if (fullText === this.targetText) return;
    if (!fullText.startsWith(this.revealedText)) {
      // Snapshot diverged from revealed prefix: reset cleanly.
      this.chunks = [];
      this.revealedText = "";
      this.nextChunkId = 1;
    }
    this.targetText = fullText;
    this.rebuildPendingTokens();
    this.ensureFrameScheduled();
  }

  /** Marks stream finished; optionally flushes remaining tokens immediately. */
  complete(flushImmediately = false): void {
    this.completed = true;
    if (flushImmediately || this.reducedMotion) {
      this.flushAll();
      return;
    }
    this.ensureFrameScheduled();
  }

  /** Cancels pending frame callbacks and clears all state. */
  reset(): void {
    if (this.scheduledFrameHandle !== null) {
      this.scheduler.cancelFrame(this.scheduledFrameHandle);
      this.scheduledFrameHandle = null;
    }
    this.chunks = [];
    this.revealedText = "";
    this.targetText = "";
    this.pendingTokens = [];
    this.nextChunkId = 1;
    this.completed = false;
  }

  /** Commits at most `wordsPerFrame` tokens for the current frame. */
  stepFrame(): StreamChunkerSnapshot {
    this.scheduledFrameHandle = null;
    if (this.pendingTokens.length === 0) {
      return this.getSnapshot();
    }

    const count = this.reducedMotion
      ? this.pendingTokens.length
      : Math.min(this.wordsPerFrame, this.pendingTokens.length);

    const committedSlice = this.pendingTokens.splice(0, count);
    const joined = committedSlice.join("");
    const nowMs = this.scheduler.now();

    if (joined.length > 0) {
      const chunk: StreamRevealChunk = {
        id: this.nextChunkId++,
        text: joined,
        committedAtMs: nowMs,
        animate: !this.reducedMotion,
      };
      this.chunks = [...this.chunks, chunk];
      this.revealedText += joined;
    }

    const snapshot = this.getSnapshot();
    this.onCommit?.(snapshot);

    if (this.pendingTokens.length > 0) {
      this.ensureFrameScheduled();
    }
    return snapshot;
  }

  /** Immediately commits all remaining pending text in a single commit. */
  flushAll(): StreamChunkerSnapshot {
    if (this.scheduledFrameHandle !== null) {
      this.scheduler.cancelFrame(this.scheduledFrameHandle);
      this.scheduledFrameHandle = null;
    }
    if (this.pendingTokens.length > 0) {
      const joined = this.pendingTokens.join("");
      this.pendingTokens = [];
      const chunk: StreamRevealChunk = {
        id: this.nextChunkId++,
        text: joined,
        committedAtMs: this.scheduler.now(),
        animate: false,
      };
      this.chunks = [...this.chunks, chunk];
      this.revealedText += joined;
      const snapshot = this.getSnapshot();
      this.onCommit?.(snapshot);
      return snapshot;
    }
    return this.getSnapshot();
  }

  getSnapshot(): StreamChunkerSnapshot {
    const pendingText = this.pendingTokens.join("");
    const hasPending = pendingText.length > 0;
    return {
      chunks: this.chunks,
      revealedText: this.revealedText,
      pendingText,
      isStreaming: !this.completed || hasPending,
      isComplete: this.completed && !hasPending,
    };
  }

  private rebuildPendingTokens(): void {
    const remaining = this.targetText.slice(this.revealedText.length);
    this.pendingTokens = tokenizeWordChunks(remaining);
  }

  private ensureFrameScheduled(): void {
    if (this.pendingTokens.length === 0) return;
    if (this.scheduledFrameHandle !== null) return;
    this.scheduledFrameHandle = this.scheduler.requestFrame(() => {
      this.stepFrame();
    });
  }
}
