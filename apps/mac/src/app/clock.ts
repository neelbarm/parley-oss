// Ownership: the client's one clock. Presence sentences, lights and the read line are facts plus this clock, so they change
// with no query. One interval serves every subscriber; it runs only while something reads it. Demo shots may freeze it.

type Listener = () => void;

let source: () => number = () => Date.now();
let current = source();
let timer: ReturnType<typeof setInterval> | null = null;
let frozen = false;
const listeners = new Set<Listener>();

/** How often the clock ticks while someone is looking. A cooldown counts seconds; everything else changes more slowly. */
export const CLOCK_TICK_MS = 1000;

function tick(): void {
  const next = source();
  if (next === current) return;
  current = next;
  for (const l of listeners) l();
}

/** The clock's last reading (stable between ticks, so it is a valid external-store snapshot). */
export function clockNow(): number {
  return current;
}

export function subscribeClock(listener: Listener): () => void {
  listeners.add(listener);
  if (!frozen && timer === null) {
    // Catch up at once: a subscriber that mounts after a long quiet stretch must not read an old time.
    tick();
    timer = setInterval(tick, CLOCK_TICK_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
}

/** Demo and screenshots only: the clock stops where it is (or at `at`), so a "Reading now." light does not lapse mid-shot. */
export function freezeClock(at: number = Date.now()): void {
  frozen = true;
  source = () => at;
  current = at;
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
  for (const l of listeners) l();
}

/** Tests: back to the real clock. */
export function resetClock(): void {
  frozen = false;
  source = () => Date.now();
  current = source();
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
  if (listeners.size > 0) timer = setInterval(tick, CLOCK_TICK_MS);
  for (const l of listeners) l();
}
