// Ownership: The map's touch rules (src/live/mapGestures.ts): one finger pans, two pinch, a still touch is a tap, two taps close together
// are a double-tap (fit). Driven with plain touch points and a fake clock; the React glue is checked in mapScreen.test.tsx and in Chrome.
import { createGestures } from "../live/mapGestures";
import type { View } from "../live/mapView";

function rig(start: View = { x: 0, y: 0, k: 1 }) {
  let view = start;
  let t = 1000;
  const set = jest.fn((v: View, _final: boolean) => {
    view = v;
  });
  const onTap = jest.fn();
  const onDoubleTap = jest.fn();
  const g = createGestures({ getView: () => view, setView: set, onTap, onDoubleTap, now: () => t });
  return { g, set, onTap, onDoubleTap, view: () => view, tick: (ms: number) => (t += ms) };
}

describe("one finger", () => {
  it("pans by how far the finger has moved", () => {
    const r = rig({ x: 10, y: 10, k: 1 });
    r.g.start([{ x: 100, y: 100 }]);
    r.g.move([{ x: 130, y: 90 }]);
    expect(r.view()).toEqual({ x: 40, y: 0, k: 1 });
    r.g.move([{ x: 150, y: 90 }]);
    expect(r.view()).toEqual({ x: 60, y: 0, k: 1 });
  });
  it("does not move on a small wobble, and that is a tap", () => {
    const r = rig();
    r.g.start([{ x: 50, y: 50 }]);
    r.g.move([{ x: 52, y: 51 }]);
    expect(r.set).not.toHaveBeenCalled();
    r.tick(80);
    r.g.end();
    expect(r.onTap).toHaveBeenCalledWith({ x: 50, y: 50 });
  });
  it("is not a tap after a drag, nor after a long press", () => {
    const r = rig();
    r.g.start([{ x: 50, y: 50 }]);
    r.g.move([{ x: 90, y: 50 }]);
    r.g.end();
    expect(r.onTap).not.toHaveBeenCalled();
    r.g.start([{ x: 50, y: 50 }]);
    r.tick(900);
    r.g.end();
    expect(r.onTap).not.toHaveBeenCalled();
  });
  it("settles on release so the culled set can be redrawn", () => {
    const r = rig();
    r.g.start([{ x: 0, y: 0 }]);
    r.g.move([{ x: 40, y: 0 }]);
    r.g.end();
    expect(r.set).toHaveBeenLastCalledWith({ x: 40, y: 0, k: 1 }, true);
  });
});

describe("two fingers", () => {
  it("pinch zooms about the midpoint", () => {
    const r = rig();
    r.g.start([{ x: 100, y: 200 }, { x: 200, y: 200 }]);
    r.g.move([{ x: 50, y: 200 }, { x: 250, y: 200 }]);
    const v = r.view();
    expect(v.k).toBeCloseTo(2);
    // The content point that was under the midpoint (150,200) is still under it.
    expect(v.x + 150 * v.k).toBeCloseTo(150);
    expect(v.y + 200 * v.k).toBeCloseTo(200);
  });
  it("moving both fingers together pans", () => {
    const r = rig();
    r.g.start([{ x: 100, y: 100 }, { x: 200, y: 100 }]);
    r.g.move([{ x: 120, y: 140 }, { x: 220, y: 140 }]);
    expect(r.view()).toEqual({ x: 20, y: 40, k: 1 });
  });
  it("lifting one finger carries on as a pan from where it is, without a jump", () => {
    const r = rig();
    r.g.start([{ x: 100, y: 100 }, { x: 200, y: 100 }]);
    r.g.move([{ x: 50, y: 100 }, { x: 250, y: 100 }]);
    const before = r.view();
    r.g.move([{ x: 250, y: 100 }]);
    expect(r.view()).toEqual(before);
    r.g.move([{ x: 260, y: 110 }]);
    expect(r.view()).toEqual({ x: before.x + 10, y: before.y + 10, k: before.k });
  });
  it("is never a tap", () => {
    const r = rig();
    r.g.start([{ x: 100, y: 100 }, { x: 200, y: 100 }]);
    r.g.end();
    expect(r.onTap).not.toHaveBeenCalled();
  });
});

describe("a click that ends a drag", () => {
  it("is told apart from a tap: a node under the finger at the end of a pan must not open", () => {
    const r = rig();
    r.g.start([{ x: 50, y: 50 }]);
    r.g.move([{ x: 120, y: 50 }]);
    expect(r.g.recentlyDragged()).toBe(true);
    r.tick(40);
    r.g.end();
    expect(r.g.recentlyDragged()).toBe(true);
    r.tick(400);
    expect(r.g.recentlyDragged()).toBe(false);
  });
  it("a plain tap is not a drag", () => {
    const r = rig();
    r.g.start([{ x: 50, y: 50 }]);
    r.tick(30);
    r.g.end();
    expect(r.g.recentlyDragged()).toBe(false);
  });
});

describe("double-tap", () => {
  it("two quick taps fit; a slow second one is just another tap", () => {
    const r = rig();
    const tap = () => {
      r.g.start([{ x: 50, y: 50 }]);
      r.tick(40);
      r.g.end();
    };
    tap();
    r.tick(120);
    tap();
    expect(r.onDoubleTap).toHaveBeenCalledTimes(1);
    expect(r.onTap).toHaveBeenCalledTimes(1);
    r.tick(600);
    tap();
    r.tick(600);
    tap();
    expect(r.onDoubleTap).toHaveBeenCalledTimes(1);
    expect(r.onTap).toHaveBeenCalledTimes(3);
  });
});

describe("a touch the system takes away (WEB11 review)", () => {
  it("cancel ends the gesture and is never a tap", () => {
    const r = rig();
    r.g.start([{ x: 50, y: 50 }]);
    r.tick(40);
    r.g.cancel();
    expect(r.onTap).not.toHaveBeenCalled();
    expect(r.onDoubleTap).not.toHaveBeenCalled();
    // The next tap is a first tap, not the second half of a double-tap.
    r.g.start([{ x: 50, y: 50 }]);
    r.g.end();
    expect(r.onTap).toHaveBeenCalledTimes(1);
  });
});
