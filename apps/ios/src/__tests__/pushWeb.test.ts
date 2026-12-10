// Ownership: WEB12 — the browser side of web push (`push.web.ts`). Permission is asked only inside `subscribe`, which only the owner's tap
// calls; the worker is registered only by the hosted web build; unsubscribing never asks for anything.
type G = Record<string, unknown>;
const g = globalThis as unknown as G;

type Sub = { endpoint: string; toJSON: () => unknown; unsubscribe: jest.Mock };

function fakeBrowser(opts: { permission?: "default" | "granted" | "denied"; standalone?: boolean; mq?: boolean; grant?: "granted" | "denied" | "default"; existing?: Sub | null } = {}) {
  let permission = opts.permission ?? "default";
  const requestPermission = jest.fn(() => {
    permission = opts.grant ?? "granted";
    return Promise.resolve(permission);
  });
  const sub: Sub = { endpoint: "https://web.push.apple.com/abc", toJSON: () => ({ endpoint: "https://web.push.apple.com/abc", keys: { p256dh: "P", auth: "A" } }), unsubscribe: jest.fn(() => Promise.resolve(true)) };
  let current: Sub | null = opts.existing ?? null;
  const subscribe = jest.fn(() => Promise.resolve((current = sub)));
  const pushManager = { subscribe, getSubscription: jest.fn(() => Promise.resolve(current)) };
  const registration = { pushManager, update: jest.fn(() => Promise.resolve()) };
  const register = jest.fn(() => Promise.resolve(registration));
  const listeners: ((e: { data: unknown }) => void)[] = [];
  const serviceWorker = {
    register,
    getRegistration: jest.fn(() => Promise.resolve(registration)),
    ready: Promise.resolve(registration),
    addEventListener: (_t: string, fn: (e: { data: unknown }) => void) => listeners.push(fn),
    removeEventListener: (_t: string, fn: (e: { data: unknown }) => void) => void listeners.splice(listeners.indexOf(fn), 1),
  };
  const setAppBadge = jest.fn(() => Promise.resolve());
  const clearAppBadge = jest.fn(() => Promise.resolve());
  g.navigator = { standalone: opts.standalone, serviceWorker, setAppBadge, clearAppBadge };
  g.window = { matchMedia: () => ({ matches: opts.mq ?? false }), PushManager: function () {}, Notification: undefined };
  const Notif = Object.assign(function () {}, { requestPermission });
  Object.defineProperty(Notif, "permission", { get: () => permission });
  g.Notification = Notif;
  (g.window as G).Notification = Notif;
  return { requestPermission, register, subscribe, sub, listeners, setAppBadge, clearAppBadge, registration };
}

function load(hosted: boolean) {
  if (hosted) process.env.EXPO_PUBLIC_PARLEY_HOSTED = "1";
  else delete process.env.EXPO_PUBLIC_PARLEY_HOSTED;
  let mod!: typeof import("../lib/push.web");
  /* eslint-disable @typescript-eslint/no-require-imports -- isolateModules needs a sync require to re-read the build flag */
  jest.isolateModules(() => {
    mod = require("../lib/push.web");
  });
  /* eslint-enable @typescript-eslint/no-require-imports */
  return mod.push;
}

afterEach(() => {
  for (const k of ["navigator", "window", "Notification"]) delete g[k];
  delete process.env.EXPO_PUBLIC_PARLEY_HOSTED;
});

describe("environment", () => {
  it("reads the Home Screen state from navigator.standalone or display-mode", () => {
    fakeBrowser({ standalone: true });
    expect(load(true).env()).toEqual({ supported: true, standalone: true, permission: "default" });
    fakeBrowser({ standalone: false, mq: true });
    expect(load(true).env().standalone).toBe(true);
    fakeBrowser({ standalone: false, mq: false });
    expect(load(true).env().standalone).toBe(false);
  });

  it("reports the permission without asking for it", () => {
    const b = fakeBrowser({ permission: "denied", standalone: true });
    expect(load(true).env().permission).toBe("denied");
    expect(b.requestPermission).not.toHaveBeenCalled();
  });

  it("is unsupported with no PushManager (an iPhone before 16.4, a plain Safari tab)", () => {
    fakeBrowser();
    delete (g.window as G).PushManager;
    expect(load(true).env().supported).toBe(false);
  });
});

describe("the worker is registered only by the hosted web build", () => {
  it("hosted: registers /sw.js at the root, never cached, and asks for an update on each open", async () => {
    const b = fakeBrowser();
    expect(await load(true).registerWorker()).toBe(true);
    expect(b.register).toHaveBeenCalledWith("/sw.js", { scope: "/", updateViaCache: "none" });
    expect(b.registration.update).toHaveBeenCalled();
  });

  it("dev preview and demo (not hosted): registers nothing", async () => {
    const b = fakeBrowser();
    expect(await load(false).registerWorker()).toBe(false);
    expect(b.register).not.toHaveBeenCalled();
  });

  it("registering never asks for permission", async () => {
    const b = fakeBrowser();
    await load(true).registerWorker();
    expect(b.requestPermission).not.toHaveBeenCalled();
  });
});

describe("permission is asked only from the owner's tap", () => {
  it("nothing but subscribe() ever calls requestPermission", async () => {
    const b = fakeBrowser({ standalone: true });
    const p = load(true);
    p.env();
    await p.registerWorker();
    await p.currentSubscription();
    await p.setBadge(3);
    await p.unsubscribe();
    p.onMessage(() => undefined)();
    expect(b.requestPermission).not.toHaveBeenCalled();
    expect(b.subscribe).not.toHaveBeenCalled();
  });

  it("subscribe asks once, then subscribes with the server key as bytes and returns what the server stores", async () => {
    const b = fakeBrowser({ standalone: true });
    const res = await load(true).subscribe("BAUG");
    expect(b.requestPermission).toHaveBeenCalledTimes(1);
    expect(res).toEqual({ ok: true, subscription: { endpoint: "https://web.push.apple.com/abc", keys: { p256dh: "P", auth: "A" } } });
    const arg = (b.subscribe.mock.calls[0] as unknown[])[0] as { userVisibleOnly: boolean; applicationServerKey: Uint8Array };
    expect(arg.userVisibleOnly).toBe(true);
    expect([...arg.applicationServerKey]).toEqual([4, 5, 6]);
  });

  it("asks before it awaits anything, so iOS still sees the owner's tap", async () => {
    const b = fakeBrowser({ standalone: true });
    const pending = load(true).subscribe("BAUG");
    expect(b.requestPermission).toHaveBeenCalledTimes(1); // called synchronously, before the first await resolves
    await pending;
  });

  it("already allowed: does not ask again", async () => {
    const b = fakeBrowser({ standalone: true, permission: "granted" });
    expect((await load(true).subscribe("BAUG")).ok).toBe(true);
    expect(b.requestPermission).not.toHaveBeenCalled();
  });

  it("denied before: never asks (iOS cannot ask twice) and says so", async () => {
    const b = fakeBrowser({ standalone: true, permission: "denied" });
    expect(await load(true).subscribe("BAUG")).toEqual({ ok: false, reason: "denied" });
    expect(b.requestPermission).not.toHaveBeenCalled();
    expect(b.subscribe).not.toHaveBeenCalled();
  });

  it("the owner says Don't Allow: denied. The owner dismisses the prompt: dismissed, still asks next time", async () => {
    fakeBrowser({ standalone: true, grant: "denied" });
    expect(await load(true).subscribe("BAUG")).toEqual({ ok: false, reason: "denied" });
    const b = fakeBrowser({ standalone: true, grant: "default" });
    expect(await load(true).subscribe("BAUG")).toEqual({ ok: false, reason: "dismissed" });
    expect(b.subscribe).not.toHaveBeenCalled();
  });

  it("outside the hosted build it subscribes nothing", async () => {
    const b = fakeBrowser({ standalone: true });
    expect(await load(false).subscribe("BAUG")).toEqual({ ok: false, reason: "unsupported" });
    expect(b.requestPermission).not.toHaveBeenCalled();
  });
});

describe("unsubscribe", () => {
  it("drops this browser's subscription and asks for nothing", async () => {
    const probe = fakeBrowser();
    const b = fakeBrowser({ standalone: true, existing: probe.sub });
    await load(true).unsubscribe();
    expect(probe.sub.unsubscribe).toHaveBeenCalledTimes(1);
    expect(b.requestPermission).not.toHaveBeenCalled();
  });

  it("is quiet when there is nothing to drop", async () => {
    fakeBrowser({ standalone: true });
    await expect(load(true).unsubscribe()).resolves.toBeUndefined();
  });
});

describe("badge and messages", () => {
  it("sets and clears the badge when the browser can", async () => {
    const b = fakeBrowser();
    const p = load(true);
    await p.setBadge(3);
    await p.setBadge(0);
    expect(b.setAppBadge).toHaveBeenCalledWith(3);
    expect(b.clearAppBadge).toHaveBeenCalled();
    delete (g.navigator as G).setAppBadge;
    await expect(p.setBadge(2)).resolves.toBeUndefined();
  });

  it("passes the worker's two messages on and ignores anything else", () => {
    const b = fakeBrowser();
    const seen: unknown[] = [];
    const off = load(true).onMessage((m) => seen.push(m));
    b.listeners[0]!({ data: { type: "parley:push", reason: "test" } });
    b.listeners[0]!({ data: { type: "parley:open", roomId: "r1" } });
    b.listeners[0]!({ data: { type: "other" } });
    b.listeners[0]!({ data: "x" });
    expect(seen).toEqual([{ type: "parley:push", reason: "test" }, { type: "parley:open", roomId: "r1" }]);
    off();
    expect(b.listeners).toHaveLength(0);
  });
});
