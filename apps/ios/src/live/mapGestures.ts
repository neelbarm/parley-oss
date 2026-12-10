// Ownership: The drawn map's touch rules (WEB11), free of React and of any native event type: one finger pans, two pinch and pan, a still
// touch is a tap, two taps close together are a double-tap (fit). The screen feeds it points in the map's own box and applies the views
// it sets. A change in the number of fingers starts a fresh baseline, so lifting one finger never makes the map jump.
import { isDoubleTap, panView, pinchView, type Pinch, type TapAt, type View } from "./mapView";

export type Touch = { x: number; y: number };
export type Gestures = {
  start(ts: readonly Touch[]): void;
  move(ts: readonly Touch[]): void;
  end(): void;
  /** The system took the touch away (a call, a system gesture): end without a tap, and forget the last tap. */
  cancel(): void;
  /** True while a drag or pinch is going and for a moment after: the click a browser sends when it ends is not a tap. */
  recentlyDragged(): boolean;
};
/** How long after a drag ends a click on a node is still taken as part of the drag. */
export const DRAG_CLICK_MS = 300;

/** A finger must travel this far before a touch is a drag and not a tap. */
export const TAP_SLOP_PX = 6;
/** A touch held longer than this is not a tap. */
export const TAP_MAX_MS = 450;

function metric(ts: readonly Touch[]): Pinch {
  const a = ts[0]!;
  const b = ts[1];
  if (!b) return { x: a.x, y: a.y, dist: 0 };
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, dist: Math.hypot(a.x - b.x, a.y - b.y) };
}

export function createGestures(opts: {
  getView: () => View;
  /** `final` is true on release: the moment to redraw what the view now shows. */
  setView: (v: View, final: boolean) => void;
  onTap: (p: Touch) => void;
  onDoubleTap: (p: Touch) => void;
  now?: () => number;
}): Gestures {
  const now = opts.now ?? (() => Date.now());
  let base: View = { x: 0, y: 0, k: 1 };
  let from: Pinch = { x: 0, y: 0, dist: 0 };
  let count = 0;
  let down: Touch = { x: 0, y: 0 };
  let t0 = 0;
  let moved = false;
  let multi = false;
  let last: TapAt | null = null;
  let dragging = false;
  let dragEnd = -Infinity;

  const rebase = (ts: readonly Touch[]) => {
    base = opts.getView();
    from = metric(ts);
    count = ts.length;
  };

  return {
    start(ts) {
      if (ts.length === 0) return;
      t0 = now();
      moved = false;
      dragging = false;
      multi = ts.length > 1;
      down = { x: ts[0]!.x, y: ts[0]!.y };
      rebase(ts);
    },
    move(ts) {
      if (ts.length === 0) return;
      if (ts.length !== count) {
        if (ts.length > 1) multi = true;
        rebase(ts);
        return;
      }
      const m = metric(ts);
      if (ts.length >= 2) {
        moved = true;
        dragging = true;
        opts.setView(pinchView(base, from, m), false);
        return;
      }
      const dx = m.x - from.x;
      const dy = m.y - from.y;
      if (!moved && Math.hypot(m.x - down.x, m.y - down.y) <= TAP_SLOP_PX) return;
      moved = true;
      dragging = true;
      opts.setView(panView(base, dx, dy), false);
    },
    end() {
      const at = now();
      if (dragging) dragEnd = at;
      dragging = false;
      const isTap = !moved && !multi && at - t0 <= TAP_MAX_MS;
      opts.setView(opts.getView(), true);
      if (!isTap) return;
      const tap = { at, x: down.x, y: down.y };
      if (isDoubleTap(last, tap)) {
        last = null;
        opts.onDoubleTap(down);
      } else {
        last = tap;
        opts.onTap(down);
      }
    },
    cancel() {
      if (dragging) dragEnd = now();
      dragging = false;
      moved = true;
      last = null;
      opts.setView(opts.getView(), true);
    },
    recentlyDragged: () => dragging || now() - dragEnd < DRAG_CLICK_MS,
  };
}
