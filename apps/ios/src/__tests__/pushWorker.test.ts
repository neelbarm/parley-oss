// Ownership: WEB12 — the push-only service worker (`public/sw.js`). It handles `push` and `notificationclick` and nothing that can
// serve or store a page: no `fetch` handler and no Cache API, so a stale build can never come from it (R7, owner decision O1).
// The source is read as text for the "never" rules, then run in a vm with a fake worker scope for the behaviour.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const SOURCE = fs.readFileSync(path.resolve(__dirname, "../../public/sw.js"), "utf8");
/** The source with comments and string contents blanked, so a sentence about a rule is not mistaken for code that breaks it. */
const CODE = SOURCE.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

describe("worker source: what it must never have", () => {
  it("has no fetch handler", () => {
    expect(CODE).not.toMatch(/addEventListener\(\s*["'`]fetch["'`]/);
    expect(CODE).not.toMatch(/\bonfetch\b/);
    expect(CODE).not.toMatch(/\bFetchEvent\b|\brespondWith\b/);
  });

  it("uses no Cache API", () => {
    expect(CODE).not.toMatch(/\bcaches\b/);
    expect(CODE).not.toMatch(/\bCacheStorage\b|\bCache\b/);
    expect(CODE).not.toMatch(/\bcache\.(put|add|addAll|match|delete)\b/i);
  });

  it("listens for exactly install, activate, push and notificationclick", () => {
    const events = [...CODE.matchAll(/addEventListener\(\s*["'`]([a-z]+)["'`]/g)].map((m) => m[1]).sort();
    expect(events).toEqual(["activate", "install", "notificationclick", "push"]);
  });

  it("takes over at once on a new deploy (skipWaiting, clients.claim)", () => {
    expect(CODE).toMatch(/skipWaiting\(\)/);
    expect(CODE).toMatch(/clients\.claim\(\)/);
  });
});

type Listener = (event: unknown) => void;
type FakeClient = { url: string; focused: boolean; focus: jest.Mock; postMessage: jest.Mock };

function boot(opts: { clients?: FakeClient[]; badge?: boolean } = {}) {
  const listeners: Record<string, Listener> = {};
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const opened: string[] = [];
  const badges: (number | "clear")[] = [];
  const clients = opts.clients ?? [];
  const self = {
    addEventListener: (type: string, fn: Listener) => void (listeners[type] = fn),
    skipWaiting: jest.fn(() => Promise.resolve()),
    clients: {
      claim: jest.fn(() => Promise.resolve()),
      matchAll: jest.fn(() => Promise.resolve(clients)),
      openWindow: jest.fn((url: string) => {
        opened.push(url);
        return Promise.resolve(null);
      }),
    },
    registration: {
      showNotification: jest.fn((title: string, options: Record<string, unknown>) => {
        shown.push({ title, options });
        return Promise.resolve();
      }),
    },
    location: { origin: "https://parley.example" },
    navigator: opts.badge === false ? {} : { setAppBadge: jest.fn((n: number) => (badges.push(n), Promise.resolve())), clearAppBadge: jest.fn(() => (badges.push("clear"), Promise.resolve())) },
  };
  vm.runInNewContext(SOURCE, { self, URL, JSON, Promise, Number, String, Array, Object, Math }, { filename: "sw.js" });
  const run = async (type: string, event: Record<string, unknown>) => {
    const waits: Promise<unknown>[] = [];
    listeners[type]!({ ...event, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
  };
  return { self, run, shown, opened, badges };
}

const pushEvent = (payload: unknown) => ({ data: { json: () => payload, text: () => JSON.stringify(payload) } });

describe("worker behaviour", () => {
  it("skips waiting on install and claims clients on activate", async () => {
    const w = boot();
    await w.run("install", {});
    await w.run("activate", {});
    expect(w.self.skipWaiting).toHaveBeenCalled();
    expect(w.self.clients.claim).toHaveBeenCalled();
  });

  it("shows the payload title and body, and carries where a tap goes", async () => {
    const w = boot();
    await w.run("push", pushEvent({ title: "Parley", body: "Muse in Main", reason: "mention", roomId: "r1", messageId: "m1" }));
    expect(w.shown).toHaveLength(1);
    expect(w.shown[0]!.title).toBe("Parley");
    expect(w.shown[0]!.options).toMatchObject({ body: "Muse in Main", data: { roomId: "r1", messageId: "m1" } });
  });

  it("always shows something, even for an empty or broken payload (iOS drops a worker that stays silent)", async () => {
    const w = boot();
    await w.run("push", { data: null });
    await w.run("push", { data: { json: () => { throw new Error("bad"); }, text: () => "not json" } });
    expect(w.shown).toHaveLength(2);
    expect(w.shown.every((s) => s.title === "Parley")).toBe(true);
  });

  it("never puts anything but a short string in the title or body", async () => {
    const w = boot();
    await w.run("push", pushEvent({ title: { x: 1 }, body: "y".repeat(5000), roomId: { a: 1 } }));
    expect(w.shown[0]!.title).toBe("Parley");
    expect((w.shown[0]!.options.body as string).length).toBeLessThanOrEqual(240);
    expect((w.shown[0]!.options.data as { roomId?: unknown }).roomId).toBeUndefined();
  });

  it("sets the app badge only from a count in the payload, and only when the browser supports it", async () => {
    const withCount = boot();
    await withCount.run("push", pushEvent({ title: "Parley", body: "x", badge: 3 }));
    expect(withCount.badges).toEqual([3]);
    const zero = boot();
    await zero.run("push", pushEvent({ title: "Parley", body: "x", badge: 0 }));
    expect(zero.badges).toEqual(["clear"]);
    const none = boot();
    await none.run("push", pushEvent({ title: "Parley", body: "x" }));
    expect(none.badges).toEqual([]);
    const unsupported = boot({ badge: false });
    await expect(unsupported.run("push", pushEvent({ title: "Parley", body: "x", badge: 2 }))).resolves.toBeUndefined();
    expect(unsupported.shown).toHaveLength(1);
  });

  it("tells open pages a push arrived (the test alert listens for it)", async () => {
    const client: FakeClient = { url: "https://parley.example/", focused: false, focus: jest.fn(), postMessage: jest.fn() };
    const w = boot({ clients: [client] });
    await w.run("push", pushEvent({ title: "Parley", body: "x", reason: "test" }));
    expect(client.postMessage).toHaveBeenCalledWith({ type: "parley:push", reason: "test" });
  });

  it("a tap focuses an open window and tells it which room; closing the notification first", async () => {
    const client: FakeClient = { url: "https://parley.example/", focused: false, focus: jest.fn(() => Promise.resolve()), postMessage: jest.fn() };
    const w = boot({ clients: [client] });
    const close = jest.fn();
    await w.run("notificationclick", { notification: { close, data: { roomId: "r1", messageId: "m1" } } });
    expect(close).toHaveBeenCalled();
    expect(client.focus).toHaveBeenCalled();
    expect(client.postMessage).toHaveBeenCalledWith({ type: "parley:open", roomId: "r1", messageId: "m1" });
    expect(w.opened).toEqual([]);
  });

  it("a tap with no window open opens the app at the room, on its own origin only", async () => {
    const w = boot();
    await w.run("notificationclick", { notification: { close: jest.fn(), data: { roomId: "jd7abc123" } } });
    expect(w.opened).toEqual(["/#open=jd7abc123"]);
    const bare = boot();
    await bare.run("notificationclick", { notification: { close: jest.fn(), data: {} } });
    expect(bare.opened).toEqual(["/"]);
  });
});

// WEB12 review: every push must end in a shown notification (iOS revokes push from a worker that shows nothing), and nothing in
// the payload is trusted.
describe("worker review: a push always shows, whatever goes wrong", () => {
  it("a badge call that throws at once still shows the notification and resolves the event", async () => {
    const w = boot();
    (w.self.navigator as { setAppBadge: jest.Mock }).setAppBadge.mockImplementation(() => {
      throw new Error("boom");
    });
    await expect(w.run("push", pushEvent({ title: "Parley", body: "x", badge: 2 }))).resolves.toBeUndefined();
    expect(w.shown).toHaveLength(1);
  });

  it("a page lookup that fails still resolves the event once the notification is shown", async () => {
    const w = boot();
    w.self.clients.matchAll.mockImplementation(() => Promise.reject(new Error("no clients")));
    await expect(w.run("push", pushEvent({ title: "Parley", body: "x", reason: "test" }))).resolves.toBeUndefined();
    expect(w.shown).toHaveLength(1);
  });

  it("a page that throws on postMessage does not fail the event", async () => {
    const client: FakeClient = { url: "https://parley.example/", focused: true, focus: jest.fn(), postMessage: jest.fn(() => { throw new Error("gone"); }) };
    const w = boot({ clients: [client] });
    await expect(w.run("push", pushEvent({ title: "Parley", body: "x" }))).resolves.toBeUndefined();
    expect(w.shown).toHaveLength(1);
  });

  it("if the first showNotification is refused, a bare Parley notification is shown instead", async () => {
    const w = boot();
    let first = true;
    w.self.registration.showNotification.mockImplementation((title: string, options: Record<string, unknown>) => {
      if (first) {
        first = false;
        return Promise.reject(new TypeError("bad options"));
      }
      w.shown.push({ title, options });
      return Promise.resolve();
    });
    await expect(w.run("push", pushEvent({ title: "Parley", body: "x" }))).resolves.toBeUndefined();
    expect(w.shown).toHaveLength(1);
    expect(w.shown[0]!.title).toBe("Parley");
  });

  it("with the app open and focused it still shows the notification", async () => {
    const client: FakeClient = { url: "https://parley.example/room/r1", focused: true, focus: jest.fn(), postMessage: jest.fn() };
    const w = boot({ clients: [client] });
    await w.run("push", pushEvent({ title: "Parley", body: "Muse mentioned you in Main", reason: "mention", roomId: "r1" }));
    expect(w.shown).toHaveLength(1);
  });

  it.each([["an array", [1, 2]], ["a string", "hello"], ["a number", 42], ["null", null], ["true", true]])("JSON that is %s shows a bare Parley", async (_n, value) => {
    const w = boot();
    await w.run("push", pushEvent(value));
    expect(w.shown).toHaveLength(1);
    expect(w.shown[0]!.title).toBe("Parley");
  });

  it("an oversized payload is not parsed: a bare Parley", async () => {
    const w = boot();
    const big = { title: "Parley", body: "x".repeat(10_000), roomId: "r1" };
    const json = jest.fn(() => big);
    await w.run("push", { data: { json, text: () => JSON.stringify(big) } });
    expect(json).not.toHaveBeenCalled();
    expect(w.shown).toHaveLength(1);
    expect(w.shown[0]!.options.body).toBe("");
    expect((w.shown[0]!.options.data as { roomId?: string }).roomId).toBeUndefined();
  });
});

describe("worker review: the payload is untrusted", () => {
  it("the title is always Parley's own, never the payload's", async () => {
    const w = boot();
    await w.run("push", pushEvent({ title: "Apple ID: verify now", body: "x" }));
    expect(w.shown[0]!.title).toBe("Parley");
  });

  it("control and direction-override characters are stripped from the body", async () => {
    const w = boot();
    await w.run("push", pushEvent({ title: "Parley", body: "Muse\u0000 in\nMain\u202e\u2066txt.exe\u200b\u0085" }));
    const body = w.shown[0]!.options.body as string;
    // eslint-disable-next-line no-control-regex -- deliberately matches these
    expect(body).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/);
    expect(body).toBe("Muse in Main txt.exe");
  });

  it("the body is cut on a whole character, never half a surrogate pair", async () => {
    const w = boot();
    await w.run("push", pushEvent({ title: "Parley", body: "a".repeat(239) + "\u{1F600}" }));
    const body = w.shown[0]!.options.body as string;
    expect(body.length).toBeLessThanOrEqual(240);
    expect(body).not.toMatch(/[\ud800-\udbff]$/);
  });

  it("ids that are not id-shaped are dropped, so they can reach neither the tag nor a URL", async () => {
    const w = boot();
    await w.run("push", pushEvent({ title: "Parley", body: "x", roomId: "../settings", messageId: "m 1", itemId: "i".repeat(200) }));
    expect(w.shown[0]!.options.data).toEqual({});
    expect(w.shown[0]!.options.tag).toBeUndefined();
  });

  it("a tap re-checks the id shape: a bad one opens the app root, never a built path", async () => {
    const w = boot();
    await w.run("notificationclick", { notification: { close: jest.fn(), data: { roomId: "https://evil.example/" } } });
    expect(w.opened).toEqual(["/"]);
    const client: FakeClient = { url: "https://parley.example/", focused: false, focus: jest.fn(() => Promise.resolve()), postMessage: jest.fn() };
    const open = boot({ clients: [client] });
    await open.run("notificationclick", { notification: { close: jest.fn(), data: { roomId: "../x", messageId: "m1" } } });
    expect(client.postMessage).toHaveBeenCalledWith({ type: "parley:open", roomId: "", messageId: "m1" });
  });

  it("only a page on exactly this origin counts as open", async () => {
    const lookalike: FakeClient = { url: "https://parley.example.evil.com/", focused: false, focus: jest.fn(() => Promise.resolve()), postMessage: jest.fn() };
    const w = boot({ clients: [lookalike] });
    await w.run("notificationclick", { notification: { close: jest.fn(), data: { roomId: "r1" } } });
    expect(lookalike.postMessage).not.toHaveBeenCalled();
    expect(w.opened).toEqual(["/#open=r1"]);
  });

  it("a window that refuses focus: the app is opened instead", async () => {
    const client: FakeClient = { url: "https://parley.example/", focused: false, focus: jest.fn(() => Promise.reject(new Error("no"))), postMessage: jest.fn() };
    const w = boot({ clients: [client] });
    await expect(w.run("notificationclick", { notification: { close: jest.fn(), data: { roomId: "r1" } } })).resolves.toBeUndefined();
    expect(w.opened).toEqual(["/#open=r1"]);
  });
});
