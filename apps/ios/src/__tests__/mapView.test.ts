// Ownership: The drawn map's pure parts (src/live/mapView.ts): fit, zoom about a point, pinch, pan, culling, hit-testing, the stored
// per-map choice and the size of a node. Gestures themselves are driven in mapGestures.test.tsx and in Chrome.
import {
  MAP_CULL_ABOVE,
  MAP_MAX_K,
  MAP_LEGIBLE_K,
  MAP_MIN_K,
  clampView,
  cullBoxes,
  fitView,
  hitBox,
  isDoubleTap,
  mapModeKey,
  mapNodeSize,
  mapRootSize,
  openView,
  panView,
  parseMapMode,
  pinchView,
  planeTransition,
  zoomView,
  type Box,
} from "../live/mapView";

const vp = { width: 393, height: 600 };

describe("fitView", () => {
  it("centres a small tree and never enlarges it past 1", () => {
    const v = fitView({ width: 200, height: 100 }, vp);
    expect(v.k).toBe(1);
    expect(v.x).toBeCloseTo((393 - 200) / 2);
    expect(v.y).toBeCloseTo((600 - 100) / 2);
  });
  it("shrinks a wide tree to fit with a margin, down to the floor", () => {
    const v = fitView({ width: 1200, height: 300 }, vp);
    expect(v.k).toBeCloseTo((393 - 32) / 1200, 3);
    expect(1200 * v.k + 2 * 16).toBeLessThanOrEqual(393 + 0.001);
    const huge = fitView({ width: 40000, height: 40000 }, vp);
    expect(huge.k).toBe(MAP_MIN_K);
    expect(huge.x).toBe(16);
  });
});

describe("zoomView", () => {
  it("keeps the point under the finger still", () => {
    const v0 = { x: 40, y: 30, k: 1 };
    const v1 = zoomView(v0, 2, 100, 100);
    expect(v1.k).toBe(2);
    // The content point under (100,100) was (60,70); it must still be under (100,100).
    expect(v1.x + 60 * v1.k).toBeCloseTo(100);
    expect(v1.y + 70 * v1.k).toBeCloseTo(100);
  });
  it("clamps to the limits", () => {
    expect(zoomView({ x: 0, y: 0, k: 1 }, 100, 0, 0).k).toBe(MAP_MAX_K);
    expect(zoomView({ x: 0, y: 0, k: 1 }, 0.0001, 0, 0).k).toBe(MAP_MIN_K);
  });
});

describe("pinchView", () => {
  it("zooms by the change in finger distance and follows the midpoint", () => {
    const start = { x: 10, y: 20, k: 1 };
    const v = pinchView(start, { x: 100, y: 100, dist: 100 }, { x: 130, y: 90, dist: 200 });
    expect(v.k).toBe(2);
    // The content point first under (100,100) is now under (130,90).
    const cx = (100 - start.x) / start.k;
    const cy = (100 - start.y) / start.k;
    expect(v.x + cx * v.k).toBeCloseTo(130);
    expect(v.y + cy * v.k).toBeCloseTo(90);
  });
  it("ignores two fingers on the same spot", () => {
    const start = { x: 10, y: 20, k: 1.3 };
    expect(pinchView(start, { x: 5, y: 5, dist: 0 }, { x: 9, y: 9, dist: 50 })).toEqual({ x: 14, y: 24, k: 1.3 });
  });
});

describe("panView and clampView", () => {
  it("moves by the drag", () => {
    expect(panView({ x: 10, y: 10, k: 1 }, 5, -7)).toEqual({ x: 15, y: 3, k: 1 });
  });
  it("never lets the tree leave the screen altogether", () => {
    const c = { width: 1000, height: 500 };
    const gone = clampView({ x: -5000, y: 9000, k: 1 }, c, vp);
    expect(gone.x).toBeLessThan(0);
    expect(gone.x + 1000 * gone.k).toBeGreaterThanOrEqual(40);
    expect(gone.y).toBeLessThan(600);
  });
});

describe("cullBoxes", () => {
  const boxes: Box[] = Array.from({ length: 400 }, (_, i) => ({ id: `n${i}`, x: i * 100, y: 0, width: 80, height: 30, depth: 1, hiddenCount: 0 }));
  it("keeps everything at or below the threshold", () => {
    expect(cullBoxes(boxes.slice(0, MAP_CULL_ABOVE), { x: 0, y: 0, k: 1 }, vp)).toHaveLength(MAP_CULL_ABOVE);
  });
  it("above it, keeps what is in view plus one screen each side", () => {
    const shown = cullBoxes(boxes, { x: 0, y: 0, k: 1 }, vp);
    expect(shown.length).toBeLessThan(40);
    expect(shown.some((b) => b.id === "n0")).toBe(true);
    expect(shown.some((b) => b.id === "n399")).toBe(false);
  });
  it("follows the view when it is panned and zoomed", () => {
    const shown = cullBoxes(boxes, { x: -20000, y: 0, k: 1 }, vp);
    expect(shown.some((b) => b.id === "n200")).toBe(true);
    expect(shown.some((b) => b.id === "n0")).toBe(false);
    const small = cullBoxes(boxes, { x: 0, y: 0, k: 0.3 }, vp);
    expect(small.length).toBeGreaterThan(shown.length);
  });
});

describe("hitBox", () => {
  const boxes: Box[] = [
    { id: "a", x: 0, y: 0, width: 100, height: 40, depth: 1, hiddenCount: 0 },
    { id: "b", x: 200, y: 0, width: 100, height: 40, depth: 1, hiddenCount: 0 },
  ];
  it("maps a screen point back through the view", () => {
    const v = { x: 50, y: 10, k: 2 };
    expect(hitBox(boxes, v, 50 + 20 * 2, 10 + 10 * 2)?.id).toBe("a");
    expect(hitBox(boxes, v, 50 + 250 * 2, 10 + 20 * 2)?.id).toBe("b");
    expect(hitBox(boxes, v, 50 + 150 * 2, 10 + 20 * 2)).toBeNull();
  });
});

describe("isDoubleTap", () => {
  it("is two taps close in time and place", () => {
    expect(isDoubleTap({ at: 1000, x: 10, y: 10 }, { at: 1250, x: 14, y: 12 })).toBe(true);
    expect(isDoubleTap({ at: 1000, x: 10, y: 10 }, { at: 1400, x: 10, y: 10 })).toBe(false);
    expect(isDoubleTap({ at: 1000, x: 10, y: 10 }, { at: 1100, x: 80, y: 10 })).toBe(false);
    expect(isDoubleTap(null, { at: 1, x: 0, y: 0 })).toBe(false);
  });
});

describe("the stored choice", () => {
  it("is keyed by the map and read back safely", () => {
    expect(mapModeKey("demo-live-1")).not.toBe(mapModeKey("demo-live-2"));
    expect(parseMapMode("map")).toBe("map");
    expect(parseMapMode("outline")).toBe("outline");
    expect(parseMapMode("<script>")).toBeNull();
    expect(parseMapMode(null)).toBeNull();
  });
});

describe("mapNodeSize", () => {
  it("is one line when short and two when long, never more", () => {
    const short = mapNodeSize("Food", "owner");
    const long = mapNodeSize("x".repeat(70), "muse");
    const huge = mapNodeSize("x".repeat(500), "muse");
    expect(long.height).toBeGreaterThan(short.height);
    expect(huge.height).toBe(long.height);
    expect(huge.width).toBeLessThanOrEqual(240);
    expect(short.width).toBeLessThan(long.width);
    // The word New and a "+3" each take room beside the words.
    expect(mapNodeSize("Food", "muse", false, true).width).toBeGreaterThan(mapNodeSize("Food", "muse").width);
    expect(mapNodeSize("Food", "muse", true).width).toBeGreaterThan(mapNodeSize("Food", "muse").width);
  });
});

// ------------------------------------------------------------------------------------------ WEB11 review
const inside = (b: { x: number; y: number; width: number; height: number }, v: { x: number; y: number; k: number }, area: { width: number; height: number }) =>
  v.x + b.x * v.k >= -0.001 && v.y + b.y * v.k >= -0.001 && v.x + (b.x + b.width) * v.k <= area.width + 0.001 && v.y + (b.y + b.height) * v.k <= area.height + 0.001;

describe("fitView when the tree cannot fit at the floor", () => {
  it("centres on the root, never on the blank top-left corner", () => {
    const v = fitView({ width: 1000, height: 22000 }, vp, { focusY: 11000 });
    expect(v.k).toBe(MAP_MIN_K);
    expect(v.y + 11000 * v.k).toBeCloseTo(vp.height / 2);
    expect(v.x).toBeCloseTo((393 - 300) / 2);
  });
  it("keeps a reserved band at the bottom clear (the map's controls sit there)", () => {
    const v = fitView({ width: 300, height: 1000 }, vp, { bottom: 60 });
    expect(v.y + 1000 * v.k).toBeLessThanOrEqual(vp.height - 60 - 16 + 0.001);
  });
});

describe("openView", () => {
  // A root, three branches and their leaves: wider than a phone.
  const root: Box = { id: null, x: 0, y: 130, width: 150, height: 44, depth: 0, hiddenCount: 0 };
  const branches: Box[] = [0, 1, 2].map((i) => ({ id: `b${i}`, x: 182, y: 60 + i * 80, width: 120, height: 36, depth: 1, hiddenCount: 0 }));
  const leaves: Box[] = [0, 1, 2, 3].map((i) => ({ id: `l${i}`, x: 334, y: 40 + i * 60, width: 260, height: 36, depth: 2, hiddenCount: 0 }));
  const content = { width: 594, height: 300 };
  const area = { width: vp.width, height: vp.height - 60 };

  it("fits the whole tree when it stays legible", () => {
    const small = { width: 300, height: 200 };
    expect(openView([{ ...root, x: 0, y: 78 }], small, vp, { bottom: 60 })).toEqual(fitView(small, vp, { bottom: 60, focusY: 100 }));
  });
  it("otherwise shows the root and the whole first level, legibly, clear of the controls", () => {
    const v = openView([root, ...branches, ...leaves], content, vp, { bottom: 60 });
    expect(v.k).toBeGreaterThanOrEqual(MAP_LEGIBLE_K);
    for (const b of [root, ...branches]) expect(inside(b, v, area)).toBe(true);
  });
  it("a first level too tall for the screen opens on the root and its nearest branch, at a legible size", () => {
    const many: Box[] = Array.from({ length: 40 }, (_, i) => ({ id: `m${i}`, x: 182, y: i * 46, width: 120, height: 36, depth: 1, hiddenCount: 0 }));
    const r = { ...root, y: 900 };
    const v = openView([r, ...many], { width: 302, height: 1840 }, vp, { bottom: 60 });
    expect(v.k).toBeGreaterThanOrEqual(MAP_LEGIBLE_K);
    expect(inside(r, v, area)).toBe(true);
    expect(many.some((b) => inside(b, v, area))).toBe(true);
  });
});

describe("mapRootSize", () => {
  it("is as wide as the title needs, within bounds, and two lines when long", () => {
    expect(mapRootSize("Lisbon in March").width).toBeLessThan(180);
    expect(mapRootSize("Lisbon in March").width).toBeGreaterThan(15 * 7);
    expect(mapRootSize("x").width).toBeGreaterThanOrEqual(96);
    const long = mapRootSize("A very long title for a map that goes on and on and on");
    expect(long.width).toBeLessThanOrEqual(240);
    expect(long.height).toBeGreaterThan(mapRootSize("Food").height);
  });
});

describe("planeTransition", () => {
  it("eases a fit, and never moves under Reduce Motion or when not asked to", () => {
    expect(planeTransition(true, false)).toMatch(/^transform \d+ms/);
    expect(planeTransition(true, true)).toBe("none");
    expect(planeTransition(false, false)).toBe("none");
  });
});

describe("culling after a zoom", () => {
  it("at the floor on a tall map, every box on screen is drawn", () => {
    const tall: Box[] = Array.from({ length: 500 }, (_, i) => ({ id: `t${i}`, x: (i % 4) * 260, y: i * 44, width: 220, height: 36, depth: 1 + (i % 4), hiddenCount: 0 }));
    let v = { x: 16, y: -5000, k: 1 };
    v = zoomView(v, 0.3, 196, 300);
    const shown = new Set(cullBoxes(tall, v, vp).map((b) => b.id));
    const onScreen = tall.filter((b) => v.x + (b.x + b.width) * v.k > 0 && v.x + b.x * v.k < vp.width && v.y + (b.y + b.height) * v.k > 0 && v.y + b.y * v.k < vp.height);
    expect(onScreen.length).toBeGreaterThan(20);
    for (const b of onScreen) expect(shown.has(b.id)).toBe(true);
  });
});

describe("a tree too tall for any legible view", () => {
  // 50 branches, each with a tall subtree: the branches near the root's height are thousands of pixels away from it.
  const root: Box = { id: null, x: 0, y: 11000, width: 200, height: 44, depth: 0, hiddenCount: 0 };
  const branches: Box[] = Array.from({ length: 50 }, (_, i) => ({ id: `b${i}`, x: 232, y: i < 25 ? 200 + i * 320 : 14000 + (i - 25) * 320, width: 150, height: 36, depth: 1, hiddenCount: 0 }));
  const boxes = [root, ...branches];
  const content = { width: 1000, height: 22600 };
  const area = { width: vp.width, height: vp.height - 60 };
  const anyOnScreen = (v: { x: number; y: number; k: number }) => branches.some((b) => inside(b, v, area));

  it("opens with a first-level node on screen, not the root alone on an empty ground", () => {
    const v = openView(boxes, content, vp, { bottom: 60 });
    expect(v.k).toBeGreaterThanOrEqual(MAP_LEGIBLE_K);
    expect(anyOnScreen(v)).toBe(true);
  });
  it("Fit at the floor does the same", () => {
    const v = fitView(content, vp, { bottom: 60, boxes });
    expect(v.k).toBe(MAP_MIN_K);
    expect(anyOnScreen(v)).toBe(true);
  });
});
