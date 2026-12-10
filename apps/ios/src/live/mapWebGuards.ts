// Ownership: The drawn map's browser guards (WEB11 review). On the web the map's surface is a plain element, and the browser would
// otherwise act on the same touches as the map: iOS Safari zooms the page on a pinch (`gesturestart`, which ignores the viewport), a
// drag scrolls or rubber-bands the page, a long press shows the callout, and a wheel scrolls the page. Every listener is non-passive so
// preventDefault holds, and the returned function removes each one (called when the map unmounts).

type GuardEl = {
  addEventListener(type: string, fn: (e: Event) => void, opts?: AddEventListenerOptions): void;
  removeEventListener(type: string, fn: (e: Event) => void, opts?: EventListenerOptions): void;
  style?: unknown;
};

const STOP = ["gesturestart", "gesturechange", "gestureend", "touchmove"] as const;

export function attachMapGuards(el: GuardEl, onWheel: (e: WheelEvent) => void): () => void {
  const style = el.style as Record<string, string> | undefined;
  if (style) {
    style.touchAction = "none";
    style.overscrollBehavior = "none";
    style.webkitTouchCallout = "none";
    style.webkitUserSelect = "none";
    style.userSelect = "none";
  }
  const stop = (e: Event) => {
    if (e.cancelable) e.preventDefault();
  };
  const wheel = (e: Event) => {
    if (e.cancelable) e.preventDefault();
    onWheel(e as WheelEvent);
  };
  for (const type of STOP) el.addEventListener(type, stop, { passive: false });
  el.addEventListener("wheel", wheel, { passive: false });
  return () => {
    for (const type of STOP) el.removeEventListener(type, stop);
    el.removeEventListener("wheel", wheel);
  };
}
