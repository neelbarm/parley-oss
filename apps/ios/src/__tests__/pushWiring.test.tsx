// Ownership: WEB12 wiring — the Vercel headers the worker needs, the export carrying it, the bridge that registers it (hosted live
// room only) and syncs the badge, and sign-out dropping the device's subscription.
import fs from "node:fs";
import path from "node:path";
import { act, render, waitFor } from "@testing-library/react-native";
import { buildVercelConfig } from "../lib/webHeaders";

const root = path.resolve(__dirname, "../..");

describe("Vercel headers for the worker", () => {
  const cfg = buildVercelConfig({ cloudHost: "a.convex.cloud", siteHost: "a.convex.site" }, []);
  const rule = cfg.headers.find((h) => h.source === "/sw.js");
  const val = (k: string) => rule?.headers.find((h) => h.key === k)?.value;
  it("sw.js is never cached and is served as JavaScript", () => {
    expect(val("Cache-Control")).toBe("no-cache, no-store, must-revalidate");
    expect(val("Content-Type")).toBe("text/javascript; charset=utf-8");
  });
  it("the page CSP still lets the worker load from its own origin", () => {
    const csp = cfg.headers[0]!.headers.find((h) => h.key === "Content-Security-Policy")!.value;
    expect(csp).toContain("worker-src 'self'");
    expect(csp).toContain("script-src 'self'");
  });
  it("the rewrite never swallows /sw.js", () => {
    const re = new RegExp(`^${cfg.rewrites[0]!.source}$`);
    expect(re.test("/sw.js".slice(1)) || re.test("sw.js")).toBe(false);
  });
  it("the export requires sw.js in dist-web", () => {
    expect(fs.readFileSync(path.join(root, "scripts/export-web.mjs"), "utf8")).toMatch(/"sw\.js"/);
    expect(fs.existsSync(path.join(root, "public/sw.js"))).toBe(true);
  });
});

jest.mock("../lib/push", () => ({
  push: {
    env: jest.fn(() => ({ supported: true, standalone: true, permission: "granted" })),
    registerWorker: jest.fn(async () => true),
    subscribe: jest.fn(),
    currentSubscription: jest.fn(async () => null),
    unsubscribe: jest.fn(async () => undefined),
    setBadge: jest.fn(async () => undefined),
    onMessage: jest.fn(() => () => undefined),
  },
}));
const mockPlatform = jest.requireMock("../lib/push").push as Record<string, jest.Mock>;

let mockMode: { kind: string; session?: { sessionToken: string; deviceId: string; name: string } } = { kind: "live", session: { sessionToken: "t", deviceId: "d", name: "n" } };
jest.mock("../data/AppMode", () => ({ useAppMode: () => ({ mode: mockMode }) }));
const mockCanOpen = jest.fn(() => true);
jest.mock("../data/RoomsContext", () => ({ useRooms: () => ({ actions: { canOpen: mockCanOpen, open: jest.fn() } }) }));
const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }) }));
let mockSummary: unknown = { needs: { count: 2 }, due: { open: 1 } };
jest.mock("convex/react", () => ({ useQuery: () => mockSummary }));
const mockStore = new Map<string, string>();
jest.mock("../data/pushData", () => ({
  realStore: { read: async (k: string) => mockStore.get(k) ?? null, write: async () => undefined, remove: async () => undefined },
}));
jest.mock("../data/convexApi", () => ({ api: { today: { summary: "summary" } } }));

import { PushBridge } from "../components/alerts/PushBridge";

beforeEach(() => {
  jest.clearAllMocks();
  mockPlatform.env!.mockReturnValue({ supported: true, standalone: true, permission: "granted" });
  mockMode = { kind: "live", session: { sessionToken: "t", deviceId: "d", name: "n" } };
  mockSummary = { needs: { count: 2 }, due: { open: 1 } };
  mockStore.clear();
});

describe("PushBridge", () => {
  it("live room: registers the worker (the platform itself refuses outside the hosted build)", async () => {
    await render(<PushBridge />);
    await waitFor(() => expect(mockPlatform.registerWorker).toHaveBeenCalledTimes(1));
  });
  it("demo room and pairing: registers nothing, touches nothing", async () => {
    mockMode = { kind: "demo" };
    await render(<PushBridge />);
    mockMode = { kind: "pair" };
    await render(<PushBridge />);
    expect(mockPlatform.registerWorker).not.toHaveBeenCalled();
    expect(mockPlatform.setBadge).not.toHaveBeenCalled();
  });
  it("badge = needs.count + due today, once alerts are allowed", async () => {
    await render(<PushBridge />);
    await waitFor(() => expect(mockPlatform.setBadge).toHaveBeenLastCalledWith(3));
  });
  it("the owner's switch off, or alerts not allowed: the badge is cleared, never set", async () => {
    mockStore.set("parley.badge.off", "1");
    await render(<PushBridge />);
    await waitFor(() => expect(mockPlatform.setBadge).toHaveBeenCalledWith(0));
    expect(mockPlatform.setBadge).not.toHaveBeenCalledWith(3);
  });
  it("no summary yet: sets nothing", async () => {
    mockSummary = undefined;
    await render(<PushBridge />);
    await act(async () => undefined);
    expect(mockPlatform.setBadge).not.toHaveBeenCalled();
  });
  it("a tap on an alert while the app is open goes to that room; an unknown room goes nowhere", async () => {
    let cb: (m: unknown) => void = () => undefined;
    mockPlatform.onMessage!.mockImplementation(((f: (m: unknown) => void) => ((cb = f), () => undefined)) as never);
    await render(<PushBridge />);
    await act(async () => cb({ type: "parley:open", roomId: "r1" }));
    expect(mockPush).toHaveBeenCalledWith("/room/r1");
    mockPush.mockClear();
    mockCanOpen.mockReturnValue(false);
    jest.useFakeTimers();
    await act(async () => cb({ type: "parley:open", roomId: "nope" }));
    await act(async () => void jest.advanceTimersByTime(7000));
    jest.useRealTimers();
    expect(mockPush).not.toHaveBeenCalled();
    mockCanOpen.mockReturnValue(true);
  });

  // WEB12 review: `#open=` is part of a URL anyone can send the owner, so it is read defensively.
  describe("the #open= link from a tapped alert", () => {
    const g = globalThis as unknown as { location?: unknown; history?: unknown };
    const saved = { location: g.location, history: g.history };
    let replaceState: jest.Mock;
    const at = (hash: string) => {
      replaceState = jest.fn();
      g.location = { hash, pathname: "/", search: "" };
      g.history = { replaceState };
    };
    afterEach(() => {
      g.location = saved.location;
      g.history = saved.history;
    });

    it("opens the room it names, and clears the hash", async () => {
      at("#open=jd7abc123");
      await render(<PushBridge />);
      await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/room/jd7abc123"));
      expect(replaceState).toHaveBeenCalled();
    });

    it("a malformed escape does not crash the app; the hash is still cleared and nothing opens", async () => {
      at("#open=%E0%A4%A");
      await expect(render(<PushBridge />)).resolves.toBeTruthy();
      expect(replaceState).toHaveBeenCalled();
      expect(mockPush).not.toHaveBeenCalled();
    });

    it("an id that is not id-shaped opens nothing, even if the room list would say yes", async () => {
      at("#open=" + encodeURIComponent("../settings"));
      await render(<PushBridge />);
      await act(async () => undefined);
      expect(mockCanOpen).not.toHaveBeenCalledWith("../settings");
      expect(mockPush).not.toHaveBeenCalled();
    });

    it("a worker message with a bad id opens nothing", async () => {
      let cb: (m: unknown) => void = () => undefined;
      mockPlatform.onMessage!.mockImplementation(((f: (m: unknown) => void) => ((cb = f), () => undefined)) as never);
      await render(<PushBridge />);
      await act(async () => cb({ type: "parley:open", roomId: "a/b" }));
      expect(mockPush).not.toHaveBeenCalled();
    });
  });
});
