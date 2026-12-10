// Ownership: The drawn map's guards for a browser (src/live/mapWebGuards.ts, WEB11 review): iOS Safari must not zoom the page on a
// pinch (`gesturestart`), must not rubber-band or scroll the page under a drag, and a wheel moves the map, not the page. Every listener
// is non-passive (or preventDefault is ignored) and every one is removed when the map goes away.
import { attachMapGuards } from "../live/mapWebGuards";

class FakeEl extends EventTarget {
  style: Record<string, string> = {};
  added: { type: string; passive: unknown }[] = [];
  removed: string[] = [];
  override addEventListener(type: string, fn: EventListenerOrEventListenerObject | null, opts?: AddEventListenerOptions | boolean) {
    this.added.push({ type, passive: typeof opts === "object" ? opts.passive : undefined });
    super.addEventListener(type, fn, opts);
  }
  override removeEventListener(type: string, fn: EventListenerOrEventListenerObject | null, opts?: EventListenerOptions | boolean) {
    this.removed.push(type);
    super.removeEventListener(type, fn, opts);
  }
}
const fire = (el: EventTarget, type: string) => {
  const e = new Event(type, { cancelable: true });
  el.dispatchEvent(e);
  return e.defaultPrevented;
};

describe("attachMapGuards", () => {
  it("stops the page zooming on a pinch, scrolling or bouncing on a drag, and hands the wheel to the map", () => {
    const el = new FakeEl();
    const wheel = jest.fn();
    attachMapGuards(el, wheel);
    for (const type of ["gesturestart", "gesturechange", "gestureend", "touchmove", "wheel"]) expect(fire(el, type)).toBe(true);
    expect(wheel).toHaveBeenCalledTimes(1);
    for (const a of el.added) expect(a.passive).toBe(false);
  });

  it("marks the element so the browser leaves touches to the map", () => {
    const el = new FakeEl();
    attachMapGuards(el, () => undefined);
    expect(el.style.touchAction).toBe("none");
    expect(el.style.overscrollBehavior).toBe("none");
    expect(el.style.webkitTouchCallout).toBe("none");
    expect(el.style.webkitUserSelect).toBe("none");
  });

  it("removes every listener it added when the map goes away", () => {
    const el = new FakeEl();
    const wheel = jest.fn();
    const dispose = attachMapGuards(el, wheel);
    dispose();
    expect([...el.removed].sort()).toEqual(el.added.map((a) => a.type).sort());
    for (const type of ["gesturestart", "touchmove", "wheel"]) expect(fire(el, type)).toBe(false);
    expect(wheel).not.toHaveBeenCalled();
  });
});
