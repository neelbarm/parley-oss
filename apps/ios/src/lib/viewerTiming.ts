// Ownership: Dev-only timing for the card → viewer open (the 350 ms Link.AppleZoom gate, measured on device).
let startedAt: number | null = null;

export function markViewerOpenStart(): void {
  startedAt = Date.now();
}

/** Call from the viewer's first layout; logs once per open in development builds. */
export function markViewerOpenEnd(): void {
  if (startedAt === null) return;
  const ms = Date.now() - startedAt;
  startedAt = null;
  if (__DEV__) console.log(`[parley] viewer open ${ms} ms (gate: < 350 ms)`);
}
