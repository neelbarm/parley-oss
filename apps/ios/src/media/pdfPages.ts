// Ownership: Which PDF pages the web reader keeps drawn (review web wave 1 #4). iPhone Safari caps live canvas memory at
// about 384 MB, and 60 pages at 3x is about 330 MB, so pages draw only near the screen (one at a time, nearest first) and
// a page far from every visible page gives its canvas back. DOM-free: the reader supplies draw and free.

/** Never draw above 2x: sharp on every iPhone, and a 3x page costs 2.25 times the memory. */
export const PDF_MAX_PIXEL_RATIO = 2;

export function pdfPixelRatio(dpr: number | null | undefined): number {
  return Math.min(PDF_MAX_PIXEL_RATIO, dpr && dpr > 0 ? dpr : 1);
}

/** A running draw: `cancel()` stops it (its promise then rejects, which is ignored). */
export type PageJob<T = unknown> = { promise: Promise<T>; cancel: () => void };

export type PageWindowDeps = {
  draw: (n: number) => PageJob;
  /** Give the page's canvas memory back (`canvas.width = canvas.height = 0`); its placeholder keeps its height. */
  free: (n: number) => void;
  onError?: (n: number, err: unknown) => void;
};

/** Pages within `near` of a visible page are drawn; pages more than `keep` away from every visible page are freed. */
export class PdfPageWindow {
  private shown = new Set<number>();
  private drawn = new Set<number>();
  private running: { n: number; job: PageJob } | null = null;
  private closed = false;

  constructor(
    private readonly pages: number,
    private readonly deps: PageWindowDeps,
    private readonly near = 1,
    private readonly keep = 3,
  ) {}

  setVisible(n: number, visible: boolean): void {
    if (this.closed || n < 1 || n > this.pages) return;
    if (visible) this.shown.add(n);
    else this.shown.delete(n);
    this.evict();
    this.pump();
  }

  /** Pages drawn now (for tests and the reader's own checks). */
  drawnPages(): number[] {
    return [...this.drawn].sort((a, b) => a - b);
  }

  close(): void {
    this.closed = true;
    this.running?.job.cancel();
    this.running = null;
    for (const n of this.drawn) this.deps.free(n);
    this.drawn.clear();
    this.shown.clear();
  }

  private distance(n: number): number {
    let best = Infinity;
    for (const v of this.shown) best = Math.min(best, Math.abs(v - n));
    return best;
  }

  private evict() {
    // Nothing on screen (between layouts, or scrolled past the reader): keep what is drawn.
    if (!this.shown.size) return;
    for (const n of [...this.drawn]) {
      if (this.distance(n) > this.keep) {
        this.drawn.delete(n);
        this.deps.free(n);
      }
    }
    if (this.running && this.distance(this.running.n) > this.keep) {
      this.running.job.cancel();
      this.running = null;
    }
  }

  private pump() {
    if (this.closed || this.running) return;
    let next: number | null = null;
    let nextDist = Infinity;
    for (let n = 1; n <= this.pages; n += 1) {
      if (this.drawn.has(n)) continue;
      const d = this.distance(n);
      if (d <= this.near && d < nextDist) {
        next = n;
        nextDist = d;
      }
    }
    if (next === null) return;
    const n = next;
    const job = this.deps.draw(n);
    this.running = { n, job };
    job.promise.then(
      () => {
        if (this.running?.job !== job) return;
        this.running = null;
        this.drawn.add(n);
        this.evict();
        this.pump();
      },
      (err: unknown) => {
        // A cancelled draw was already let go; any other failure is the reader's to show.
        if (this.running?.job !== job) return;
        this.running = null;
        this.deps.onError?.(n, err);
      },
    );
  }
}
