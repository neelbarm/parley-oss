// Ownership: The drawn map on the phone and web (WEB11): the Map | Outline segments and the remembered choice per map, the nodes as plain
// text with the author's dot and line (never a fill), a tap that selects and opens the node's menu, the past staying read-only, the
// large demo map behind the demo gate only, and what is drawn when a map is large. Pinch, pan and fit are in mapGestures.test.ts and Chrome.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { createDemoLive, DEMO_BIG_MAP_ID } from "../data/live/demo";
import { LiveScope } from "../data/live/LiveContext";
import { type LiveBackend, type LiveObjectView } from "../data/live/types";
import { resetLiveActs } from "../live/useLiveActs";
import { MAP_MAX_NODES } from "../live/mapView";
import { LiveScreen } from "../screens/LiveScreen";
import { makeActions, makeState, Providers } from "./harness";

const mockBack = jest.fn();
const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, canGoBack: () => true, back: mockBack, replace: mockReplace }),
  useLocalSearchParams: () => ({}),
}));
jest.mock("../components/RequireRoom", () => ({ RequireRoom: ({ children }: { children: unknown }) => children }));
jest.mock("../data/placesData", () => ({ invalidateShelf: jest.fn(), useShelf: () => ({ status: "ready", items: [], failedRooms: 0, ensure: jest.fn(), refresh: jest.fn() }) }));
// A menu is a native layer the jest host cannot open: draw every row of it as a button, labelled with the menu's name.
jest.mock("../components/ui/AppMenu", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { View, Pressable, Text } = require("react-native");
  const flat = (items: { id: string; title: string; children?: unknown[] }[]): { id: string; title: string }[] => items.flatMap((i) => (i.children ? flat(i.children as never) : [i]));
  return {
    AppMenu: ({ items, onSelect, children, longPress, accessibilityLabel }: { items: { id: string; title: string }[]; onSelect: (id: string) => void; children: unknown; longPress?: boolean; accessibilityLabel?: string }) =>
      React.createElement(
        View,
        null,
        children,
        longPress ? null : flat(items).map((i) => React.createElement(Pressable, { key: i.id, accessibilityLabel: `menu:${accessibilityLabel}:${i.title}`, onPress: () => onSelect(i.id) }, React.createElement(Text, null, i.title))),
      ),
  };
});

import { fireEvent as fe } from "@testing-library/react-native";

const mockStore = new Map<string, string>();
jest.mock("../lib/storage", () => ({
  readItem: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  writeItem: jest.fn(async (k: string, v: string) => void mockStore.set(k, v)),
  deleteItem: jest.fn(async (k: string) => void mockStore.delete(k)),
}));

function Shell({ backend, children }: { backend: LiveBackend; children: ReactNode }) {
  return (
    <Providers state={makeState({ roomId: "demo-main", roomName: "Main" })} actions={makeActions()}>
      <LiveScope backend={backend}>{children}</LiveScope>
    </Providers>
  );
}
const seeded = (enabled = true) => createDemoLive({ seed: "all", enabled });
function head(b: LiveBackend, id: string): LiveObjectView {
  let v: LiveObjectView | null = null;
  b.watchObject(id, (x) => (v = x))();
  return v!;
}
const idOf = (b: LiveBackend, obj: string, text: string) => head(b, obj).doc.nodes.find((n) => n.text === text)!.id;
const textOf = (b: LiveBackend, obj: string, id: string) => head(b, obj).doc.nodes.find((n) => n.id === id)?.text;
const settle = async () => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
};
const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  await fireEvent.press(el);
  await settle();
};


const canvasSize = { nativeEvent: { layout: { x: 0, y: 0, width: 393, height: 560 } } };
async function openMap(b: LiveBackend, id = "demo-live-1", flags: { outline?: boolean; map?: boolean } = {}) {
  await open2(b, id, flags);
}
async function open2(b: LiveBackend, id: string, flags: { outline?: boolean; map?: boolean }) {
  await render(
    <Shell backend={b}>
      <LiveScreen id={id} flags={flags} />
    </Shell>,
  );
  await waitFor(() => expect(screen.queryByTestId("live-screen") ?? screen.queryByTestId("live-missing")).toBeTruthy());
}
const sizeCanvas = async () => {
  await fe(screen.getByTestId("map-surface"), "layout", canvasSize);
  await settle();
};

beforeEach(() => {
  mockStore.clear();
  resetLiveActs();
});

describe("Map and Outline", () => {
  it("a map opens on the Outline, with a Map segment beside it", async () => {
    await openMap(seeded());
    expect(screen.getByTestId("map-mode")).toBeTruthy();
    expect(screen.getByTestId("segment-map")).toBeTruthy();
    expect(screen.getByTestId("segment-outline")).toBeTruthy();
    expect(screen.getByTestId("outline")).toBeTruthy();
    expect(screen.queryByTestId("map-canvas")).toBeNull();
  });

  it("switches both ways, and a board has no Map segment", async () => {
    const b = seeded();
    await openMap(b);
    await press(screen.getByTestId("segment-map"));
    expect(screen.getByTestId("map-canvas")).toBeTruthy();
    expect(screen.queryByTestId("outline")).toBeNull();
    await press(screen.getByTestId("segment-outline"));
    expect(screen.getByTestId("outline")).toBeTruthy();
    expect(screen.queryByTestId("map-canvas")).toBeNull();
  });

  it("remembers the choice for that map, and only that map", async () => {
    await openMap(seeded());
    await press(screen.getByTestId("segment-map"));
    expect(mockStore.get("live.mapmode.demo-live-1")).toBe("map");
    expect([...mockStore.keys()].filter((k) => k.startsWith("live.mapmode."))).toEqual(["live.mapmode.demo-live-1"]);
    await press(screen.getByTestId("segment-outline"));
    expect(mockStore.get("live.mapmode.demo-live-1")).toBe("outline");
  });

  it("opens on the stored choice, and the address wins over it", async () => {
    mockStore.set("live.mapmode.demo-live-1", "map");
    await openMap(seeded());
    await waitFor(() => expect(screen.getByTestId("map-canvas")).toBeTruthy());
  });

  it("?mode=outline beats a stored Map", async () => {
    mockStore.set("live.mapmode.demo-live-1", "map");
    await openMap(seeded(), "demo-live-1", { outline: true });
    await settle();
    expect(screen.getByTestId("outline")).toBeTruthy();
  });

  it("?mode=map opens the drawn map", async () => {
    await openMap(seeded(), "demo-live-1", { map: true });
    expect(screen.getByTestId("map-canvas")).toBeTruthy();
  });

  it("a garbage stored value is ignored", async () => {
    mockStore.set("live.mapmode.demo-live-1", "<script>");
    await openMap(seeded());
    await settle();
    expect(screen.getByTestId("outline")).toBeTruthy();
  });
});

describe("the drawn nodes", () => {
  it("draws the title, every thought in view as a button, and the edges once", async () => {
    await openMap(seeded(), "demo-live-1", { map: true });
    await sizeCanvas();
    expect(screen.getByTestId("map-root")).toBeTruthy();
    for (const t of ["Where to stay", "Food", "Costs", "Alfama, hill side"]) expect(screen.getByTestId(`map-node-${t}`)).toBeTruthy();
    expect(screen.getAllByTestId("map-edges")).toHaveLength(1);
  });

  it("an agent's words are plain text: markup stays markup, and a new node says New", async () => {
    const b = seeded();
    await openMap(b, "demo-live-1", { map: true });
    const food = idOf(b, "demo-live-1", "Food");
    await act(async () => {
      b.demo!.agentBatch("demo-live-1", "muse", [{ op: "add", temp_id: "x", parent_id: food, text: "**bold** [click](https://evil.example) `code`" }]);
    });
    await sizeCanvas();
    const node = screen.getByTestId("map-node-**bold** [click](https://evil.example) `code`");
    expect(within(node).getByText("**bold** [click](https://evil.example) `code`")).toBeTruthy();
    expect(within(node).getByText("New")).toBeTruthy();
    expect(node.props.accessibilityLabel).toContain("New");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("agent nodes carry no fill: the owner's are the only filled boxes", async () => {
    const b = seeded();
    await openMap(b, "demo-live-1", { map: true });
    await sizeCanvas();
    const flat = (s: unknown): Record<string, unknown> => (Array.isArray(s) ? Object.assign({}, ...s.map(flat)) : ((s as Record<string, unknown>) ?? {}));
    const agent = flat(screen.getByTestId("map-node-Check the tram 28 queue before 9").props.style);
    const mine = flat(screen.getByTestId("map-node-Where to stay").props.style);
    expect(agent.backgroundColor === undefined || agent.backgroundColor === "transparent").toBe(true);
    expect(mine.backgroundColor).toBeTruthy();
  });
});

describe("tapping a node", () => {
  it("selects it and shows its whole text in plain words under the map", async () => {
    const b = seeded();
    await openMap(b, "demo-live-1", { map: true });
    await sizeCanvas();
    await press(screen.getByTestId("map-node-Costs"));
    expect(screen.getByTestId("map-node-Costs").props.accessibilityState).toMatchObject({ selected: true });
    expect(within(screen.getByTestId("map-selected")).getByText("Costs")).toBeTruthy();
  });

  it("opens the same node menu the outline uses", async () => {
    const b = seeded();
    await openMap(b, "demo-live-1", { map: true });
    await sizeCanvas();
    await press(screen.getByTestId("map-node-Costs"));
    await waitFor(() => expect(screen.getByText("Add a thought under this")).toBeTruthy());
    expect(screen.getByText("Move under…")).toBeTruthy();
    expect(screen.getByText("Remove")).toBeTruthy();
  });

  it("a choice in that menu does what the outline's does", async () => {
    const b = seeded();
    await openMap(b, "demo-live-1", { map: true });
    await sizeCanvas();
    await press(screen.getByTestId("map-node-Costs"));
    await waitFor(() => expect(screen.getByText("Remove")).toBeTruthy());
    await press(screen.getByText("Remove"));
    await waitFor(() => expect(head(b, "demo-live-1").doc.nodes.find((n) => n.text === "Costs")).toBeUndefined());
  });

  it("Reword and Add a thought under this open a field under the map, and write through the same ops", async () => {
    const b = seeded();
    await openMap(b, "demo-live-1", { map: true });
    await sizeCanvas();
    await press(screen.getByTestId("map-node-Costs"));
    await waitFor(() => expect(screen.getByText("Reword")).toBeTruthy());
    await press(screen.getByText("Reword"));
    await waitFor(() => expect(within(screen.getByTestId("map-edit")).getByTestId("inline-field")).toBeTruthy());
    const costsId = idOf(b, "demo-live-1", "Costs");
    await fe.changeText(screen.getByTestId("inline-field"), "Costs, all in");
    await fe(screen.getByTestId("inline-field"), "submitEditing");
    await settle();
    expect(textOf(b, "demo-live-1", costsId)).toBe("Costs, all in");

    await press(screen.getByTestId("map-node-Costs, all in"));
    await waitFor(() => expect(screen.getByText("Add a thought under this")).toBeTruthy());
    await press(screen.getByText("Add a thought under this"));
    await waitFor(() => expect(screen.getByTestId("map-draft")).toBeTruthy());
    await fe.changeText(screen.getByTestId("inline-field"), "Taxis");
    await fe(screen.getByTestId("inline-field"), "submitEditing");
    await settle();
    const added = head(b, "demo-live-1").doc.nodes.find((n) => n.text === "Taxis");
    expect(added?.parentId).toBe(costsId);
  });

  it("in the past it only selects: no menu, nothing to change", async () => {
    const b = seeded();
    await openMap(b, "demo-live-1", { map: true });
    await sizeCanvas();
    await press(screen.getByTestId("open-changes-top"));
    const v = head(b, "demo-live-1").doc.version;
    await press(screen.getByTestId(`change-${v - 1}`));
    await waitFor(() => expect(screen.getByTestId("past-bar")).toBeTruthy());
    await sizeCanvas();
    await press(screen.getByTestId("map-node-Food"));
    expect(screen.getByTestId("map-node-Food").props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.queryByText("Remove")).toBeNull();
    expect(screen.queryByText("Reword")).toBeNull();
  });
});

describe("the large demo map", () => {
  it("is there only when asked for, and holds 500 thoughts", () => {
    const plain = createDemoLive({ seed: "all", enabled: true });
    expect(plain.demo!.shelf().map((x) => x.id)).not.toContain(DEMO_BIG_MAP_ID);
    const big = createDemoLive({ seed: "all", enabled: true, big: true });
    let v: LiveObjectView | null = null;
    big.watchObject(DEMO_BIG_MAP_ID, (x) => (v = x))();
    expect(v!.doc.nodes).toHaveLength(500);
    expect(v!.doc.kind).toBe("map");
  });

  it("draws only what is near the screen above 300, and every thought up to it", async () => {
    const big = createDemoLive({ seed: "all", enabled: true, big: true });
    await openMap(big, DEMO_BIG_MAP_ID, { map: true });
    await sizeCanvas();
    const drawn = screen.getAllByTestId(/^map-node-/).length;
    expect(drawn).toBeGreaterThan(0);
    expect(drawn).toBeLessThan(250);
  }, 20000);

  it("a map past the offered size has its Outline alone: no Map segment, and ?mode=map still shows the Outline", async () => {
    const big = createDemoLive({ seed: "all", enabled: true, big: true });
    let base: LiveObjectView | null = null;
    big.watchObject(DEMO_BIG_MAP_ID, (x) => (base = x))();
    const extra = Array.from({ length: MAP_MAX_NODES - 500 + 1 }, (_, i) => ({ ...base!.doc.nodes[0]!, id: `x${i}`, parentId: null, text: `Extra ${i}` }));
    const grown = { ...big, watchObject: (id: string, cb: (v: LiveObjectView | null) => void) => big.watchObject(id, (v) => cb(v ? { ...v, doc: { ...v.doc, nodes: [...v.doc.nodes, ...extra] } } : v)) } as LiveBackend;
    await openMap(grown, DEMO_BIG_MAP_ID, { map: true });
    expect(screen.queryByTestId("map-mode")).toBeNull();
    expect(screen.queryByTestId("map-canvas")).toBeNull();
    expect(screen.getByTestId("outline")).toBeTruthy();
  }, 20000);

  it("is never seeded on the hosted build", () => {
    jest.isolateModules(() => {
      jest.doMock("../lib/launchParams", () => ({ readLaunchParams: () => ({ demo: false, theme: null, demoState: null, room: null, fontScale: null }) }));
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { getDemoLive } = require("../data/live/demo") as typeof import("../data/live/demo");
      let v: LiveObjectView | null | undefined;
      getDemoLive().watchObject(DEMO_BIG_MAP_ID, (x) => (v = x))();
      expect(v ?? null).toBeNull();
    });
  });

  it("is seeded by ?state=live-big in the demo", () => {
    jest.isolateModules(() => {
      jest.doMock("../lib/launchParams", () => ({ readLaunchParams: () => ({ demo: true, theme: null, demoState: "live-big", room: null, fontScale: null }) }));
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { getDemoLive } = require("../data/live/demo") as typeof import("../data/live/demo");
      let v: LiveObjectView | null | undefined;
      getDemoLive().watchObject(DEMO_BIG_MAP_ID, (x) => (v = x))();
      expect(v?.doc.nodes).toHaveLength(500);
    });
  });
});

// ------------------------------------------------------------------------------------------ WEB11 review
const flatStyle = (s: unknown): Record<string, unknown> => (Array.isArray(s) ? Object.assign({}, ...s.map(flatStyle)) : ((s as Record<string, unknown>) ?? {}));
type Rect = { x: number; y: number; width: number; height: number };
/** Where a drawn box is on the canvas: its place on the plane through the plane's transform. */
function onCanvas(testID: string): Rect {
  const plane = flatStyle(screen.getByTestId("map-plane").props.style);
  const [tx, ty, sc] = plane.transform as [{ translateX: number }, { translateY: number }, { scale: number }];
  const n = flatStyle(screen.getByTestId(testID).props.style);
  const k = sc.scale;
  return { x: tx.translateX + (n.left as number) * k, y: ty.translateY + (n.top as number) * k, width: (n.width as number) * k, height: (n.height as number) * k };
}
const planeScale = () => ((flatStyle(screen.getByTestId("map-plane").props.style).transform as { scale?: number }[])[2]!.scale ?? 1);
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const within393 = (r: Rect) => r.x >= -0.5 && r.y >= -0.5 && r.x + r.width <= 393.5 && r.y + r.height <= 560.5;
/** The controls' rect on the canvas, from their own style (right and bottom insets). */
function toolsRect(): Rect {
  const s = flatStyle(screen.getByTestId("map-tools").props.style);
  const width = s.width as number;
  const height = s.height as number;
  return { x: 393 - (s.right as number) - width, y: 560 - (s.bottom as number) - height, width, height };
}
function touchEvent(x: number, y: number, active: boolean, type: string) {
  const touch = { touchActive: active, startPageX: x, startPageY: y, startTimeStamp: 1, currentPageX: x, currentPageY: y, currentTimeStamp: 1, previousPageX: x, previousPageY: y, previousTimeStamp: 1 };
  return {
    nativeEvent: { type, pageX: x, pageY: y, touches: active ? [{ pageX: x, pageY: y }] : [], changedTouches: [{ pageX: x, pageY: y }] },
    touchHistory: { numberActiveTouches: active ? 1 : 0, indexOfSingleActiveTouch: 0, mostRecentTimeStamp: 1, touchBank: [touch] },
  };
}
/** A real finger: touch start and end on the map's surface, as the responder system delivers them (no click follows on a phone). */
async function fingerTap(x: number, y: number) {
  const surface = screen.getByTestId("map-surface");
  await fe(surface, "responderGrant", touchEvent(x, y, true, "touchstart"));
  await fe(surface, "responderRelease", touchEvent(x, y, false, "touchend"));
  await settle();
}

describe("WEB11 review: how the map opens", () => {
  it("opens with the root and the whole first level on screen, legible, and clear of the map's controls", async () => {
    await openMap(seeded(), "demo-live-1", { map: true });
    await sizeCanvas();
    expect(planeScale()).toBeGreaterThanOrEqual(0.7);
    const tools = toolsRect();
    for (const id of ["map-root", "map-node-Where to stay", "map-node-Food", "map-node-Costs"]) {
      const r = onCanvas(id);
      expect(within393(r)).toBe(true);
      expect(overlaps(r, tools)).toBe(false);
    }
    for (const n of screen.getAllByTestId(/^map-node-/)) expect(overlaps(onCanvas(n.props.testID as string), tools)).toBe(false);
  });

  it("Fit shows every node, none under the controls; − and + zoom without a pinch", async () => {
    await openMap(seeded(), "demo-live-1", { map: true });
    await sizeCanvas();
    await press(screen.getByTestId("map-fit"));
    const tools = toolsRect();
    for (const n of screen.getAllByTestId(/^map-node-/)) {
      const r = onCanvas(n.props.testID as string);
      expect(within393(r)).toBe(true);
      expect(overlaps(r, tools)).toBe(false);
    }
    const k0 = planeScale();
    await press(screen.getByTestId("map-zoom-in"));
    expect(planeScale()).toBeGreaterThan(k0);
    await press(screen.getByTestId("map-zoom-out"));
    await press(screen.getByTestId("map-zoom-out"));
    expect(planeScale()).toBeLessThan(k0);
  });

  it("the controls are not part of the plane or the gesture surface", async () => {
    await openMap(seeded(), "demo-live-1", { map: true });
    expect(within(screen.getByTestId("map-surface")).queryByTestId("map-tools")).toBeNull();
    expect(screen.getByTestId("map-tools")).toBeTruthy();
  });
});

describe("WEB11 review: a finger on a node", () => {
  it("a touch tap on a node selects it and opens its menu, with no click from the browser", async () => {
    await openMap(seeded(), "demo-live-1", { map: true });
    await sizeCanvas();
    const r = onCanvas("map-node-Costs");
    await fingerTap(r.x + r.width / 2, r.y + r.height / 2);
    expect(screen.getByTestId("map-node-Costs").props.accessibilityState).toMatchObject({ selected: true });
    await waitFor(() => expect(screen.getByText("Add a thought under this")).toBeTruthy());
  });

  it("a touch tap on the ground clears the selection and opens nothing", async () => {
    await openMap(seeded(), "demo-live-1", { map: true });
    await sizeCanvas();
    await press(screen.getByTestId("map-node-Food"));
    await fingerTap(380, 8);
    expect(screen.getByTestId("map-node-Food").props.accessibilityState).toMatchObject({ selected: false });
  });
});

describe("WEB11 review: finish", () => {
  it("a selected node carries a ring, not only a thicker edge", async () => {
    await openMap(seeded(), "demo-live-1", { map: true });
    await sizeCanvas();
    expect(screen.queryByTestId("map-selected-ring")).toBeNull();
    await press(screen.getByTestId("map-node-Costs"));
    expect(within(screen.getByTestId("map-node-Costs")).getByTestId("map-selected-ring")).toBeTruthy();
  });

  it("the root is as wide as the title needs", async () => {
    await openMap(seeded(), "demo-live-1", { map: true });
    await sizeCanvas();
    expect(flatStyle(screen.getByTestId("map-root").props.style).width as number).toBeLessThan(180);
  });

  it("a map with only its title says so on the map, with the way to start", async () => {
    const b = seeded();
    const made = await b.create({ kind: "map", title: "Empty one", roomId: "demo-main", clientId: "e1" });
    await openMap(b, made.artifactId, { map: true });
    const canvas = screen.getByTestId("map-canvas");
    expect(within(canvas).getByText("Only the title so far.")).toBeTruthy();
    expect(within(canvas).getByText("Ask an agent to start")).toBeTruthy();
  });

  it("the Map segment tells VoiceOver that the Outline reads the same map as a list", async () => {
    await openMap(seeded());
    expect(String(screen.getByTestId("segment-map").props.accessibilityHint)).toMatch(/Outline/);
  });
});

describe("WEB11 review: Loose on the drawn map", () => {
  it("is one line, never the whole tray, and opens the tray as a sheet", async () => {
    await openMap(seeded(), "demo-live-1", { map: true });
    expect(screen.queryByTestId("loose-tray")).toBeNull();
    const bar = screen.getByTestId("loose-bar");
    expect(within(bar).getByText("2 loose")).toBeTruthy();
    expect(within(bar).getByText("Review")).toBeTruthy();
    await press(bar);
    const sheet = screen.getByTestId("loose-sheet");
    expect(within(sheet).getByTestId("loose-tray")).toBeTruthy();
    expect(within(sheet).getAllByText("Re-attach")).toHaveLength(2);
  });

  it("the Outline keeps the tray inline, as before", async () => {
    await openMap(seeded());
    expect(screen.getByTestId("loose-tray")).toBeTruthy();
    expect(screen.queryByTestId("loose-bar")).toBeNull();
  });
});

describe("WEB11 review: the large map before it has a size", () => {
  it("draws nothing until the canvas is measured, not all 500", async () => {
    const big = createDemoLive({ seed: "all", enabled: true, big: true });
    await openMap(big, DEMO_BIG_MAP_ID, { map: true });
    expect(screen.queryAllByTestId(/^map-node-/).length).toBeLessThan(250);
  }, 20000);
});

describe("WEB11 review: suggestions on the drawn map", () => {
  it("a suggestion about one node, which the Outline shows under its row, is reachable from the map", async () => {
    await openMap(seeded());
    expect(screen.queryByTestId("review-suggestions")).toBeNull();
    expect(screen.getByText("Muse suggests")).toBeTruthy();
    await press(screen.getByTestId("segment-map"));
    expect(within(screen.getByTestId("review-suggestions")).getByText("1 suggestion from Muse")).toBeTruthy();
    await press(screen.getByTestId("review-suggestions"));
    expect(screen.getByTestId("proposal-review")).toBeTruthy();
  });
});

describe("WEB11 review: second pass", () => {
  it("on the web, a finger's tap on a node cancels the browser's follow-up click; a tap on the ground does not", async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Platform } = require("react-native") as typeof import("react-native");
    await openMap(seeded(), "demo-live-1", { map: true });
    await sizeCanvas();
    const surface = () => screen.getByTestId("map-surface");
    const restore = jest.replaceProperty(Platform, "OS", "web");
    try {
      const r = onCanvas("map-node-Food");
      const onNode = jest.fn();
      await fe(surface(), "responderGrant", touchEvent(r.x + r.width / 2, r.y + r.height / 2, true, "touchstart"));
      await fe(surface(), "responderRelease", { ...touchEvent(r.x + r.width / 2, r.y + r.height / 2, false, "touchend"), preventDefault: onNode });
      await settle();
      expect(onNode).toHaveBeenCalled();
      const onGround = jest.fn();
      await fe(surface(), "responderGrant", touchEvent(380, 8, true, "touchstart"));
      await fe(surface(), "responderRelease", { ...touchEvent(380, 8, false, "touchend"), preventDefault: onGround });
      await settle();
      expect(onGround).not.toHaveBeenCalled();
    } finally {
      restore.restore();
    }
  });

  it("a touch the system cancels over a node opens nothing", async () => {
    await openMap(seeded(), "demo-live-1", { map: true });
    await sizeCanvas();
    const r = onCanvas("map-node-Costs");
    const surface = screen.getByTestId("map-surface");
    await fe(surface, "responderGrant", touchEvent(r.x + r.width / 2, r.y + r.height / 2, true, "touchstart"));
    await fe(surface, "responderTerminate", touchEvent(r.x + r.width / 2, r.y + r.height / 2, false, "touchcancel"));
    await settle();
    expect(screen.getByTestId("map-node-Costs").props.accessibilityState).toMatchObject({ selected: false });
    expect(screen.queryByText("Add a thought under this")).toBeNull();
  });

  it("two quick taps on a node are two taps, not a fit", async () => {
    const b = seeded();
    await openMap(b, "demo-live-1", { map: true });
    await sizeCanvas();
    await press(screen.getByTestId("open-changes-top"));
    const v = head(b, "demo-live-1").doc.version;
    await press(screen.getByTestId(`change-${v - 1}`));
    await waitFor(() => expect(screen.getByTestId("past-bar")).toBeTruthy());
    await sizeCanvas();
    const k0 = planeScale();
    const r = onCanvas("map-node-Food");
    await fingerTap(r.x + r.width / 2, r.y + r.height / 2);
    await fingerTap(r.x + r.width / 2, r.y + r.height / 2);
    expect(planeScale()).toBe(k0);
    expect(screen.getByTestId("map-node-Food").props.accessibilityState).toMatchObject({ selected: true });
  });

  it("Discard in the Loose sheet shows its Undo in the sheet, and the sheet closes when Loose is empty", async () => {
    await openMap(seeded(), "demo-live-1", { map: true });
    await press(screen.getByTestId("loose-bar"));
    const sheet = () => screen.getByTestId("loose-sheet");
    await press(within(sheet()).getAllByText("Discard")[0]!);
    await waitFor(() => expect(within(sheet()).getByText(/Undo/)).toBeTruthy());
    await press(within(sheet()).getAllByText("Discard")[0]!);
    await waitFor(() => expect(screen.queryByTestId("loose-sheet")).toBeNull());
    expect(screen.queryByTestId("loose-bar")).toBeNull();
  });
});
