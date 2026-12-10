// Ownership: The hosted web build — pairing lives in localStorage (dev preview: sessionStorage), keys are namespaced `parley:`,
// sign-out clears them, and the web manifest agrees with app.json and ships its icons.
import fs from "node:fs";
import path from "node:path";

class Mem implements Pick<Storage, "getItem" | "setItem" | "removeItem" | "key"> {
  data = new Map<string, string>();
  get length() {
    return this.data.size;
  }
  getItem = (k: string) => this.data.get(k) ?? null;
  setItem = (k: string, v: string) => void this.data.set(k, v);
  removeItem = (k: string) => void this.data.delete(k);
  key = (i: number) => [...this.data.keys()][i] ?? null;
}

function load(hosted: boolean) {
  const local = new Mem();
  const session = new Mem();
  (globalThis as { window?: unknown }).window = { localStorage: local, sessionStorage: session };
  if (hosted) process.env.EXPO_PUBLIC_PARLEY_HOSTED = "1";
  else delete process.env.EXPO_PUBLIC_PARLEY_HOSTED;
  let storage!: typeof import("../lib/storage.web");
  let cache!: typeof import("../lib/roomCache.web");
  /* eslint-disable @typescript-eslint/no-require-imports -- isolateModules needs a sync require to re-read the build flag */
  jest.isolateModules(() => {
    storage = require("../lib/storage.web");
    cache = require("../lib/roomCache.web");
  });
  /* eslint-enable @typescript-eslint/no-require-imports */
  return { local, session, storage, cache };
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
  delete process.env.EXPO_PUBLIC_PARLEY_HOSTED;
});

describe("web storage", () => {
  it("hosted: the session goes to localStorage under a parley: key, and deleting it clears it", async () => {
    const { local, session, storage } = load(true);
    await storage.writeItem("parley.session.v1", "x");
    expect([...local.data.keys()]).toEqual(["parley:session.v1"]);
    expect(session.data.size).toBe(0);
    expect(await storage.readItem("parley.session.v1")).toBe("x");
    await storage.deleteItem("parley.session.v1");
    expect(local.data.size).toBe(0);
  });

  it("dev preview: sessionStorage only", async () => {
    const { local, session, storage } = load(false);
    await storage.writeItem("parley.session.v1", "x");
    expect([...session.data.keys()]).toEqual(["parley:session.v1"]);
    expect(local.data.size).toBe(0);
  });

  it("hosted: the sign-out wipe removes the room cache, the session and the demo flag, and keeps the appearance choice", async () => {
    const { local, storage, cache } = load(true);
    await storage.writeItem("parley.session.v1", "x");
    await storage.writeItem("parley.demo", "1");
    await storage.writeItem("parley.appearance", "dark");
    cache.writeRoomCacheRaw("rows");
    expect(cache.readRoomCacheRaw()).toBe("rows");
    cache.clearRoomCache();
    expect([...local.data.keys()]).toEqual(["parley:appearance"]);
  });

  it("storage that throws never crashes", async () => {
    const { storage } = load(true);
    (globalThis as { window?: unknown }).window = {
      get localStorage(): never {
        throw new Error("blocked");
      },
    };
    await expect(storage.writeItem("k", "v")).resolves.toBeUndefined();
    await expect(storage.readItem("k")).resolves.toBeNull();
  });
});

describe("web manifest", () => {
  const root = path.resolve(__dirname, "../..");
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "public/manifest.webmanifest"), "utf8"));
  const web = JSON.parse(fs.readFileSync(path.join(root, "app.json"), "utf8")).expo.web;

  it("agrees with app.json", () => {
    expect(manifest).toMatchObject({
      name: web.name,
      short_name: web.shortName,
      display: "standalone",
      start_url: web.startUrl,
      theme_color: web.themeColor,
      background_color: web.backgroundColor,
    });
  });

  it("ships its icons and the Home Screen tags", () => {
    for (const icon of manifest.icons as { src: string }[]) expect(fs.existsSync(path.join(root, "public", icon.src))).toBe(true);
    expect(fs.existsSync(path.join(root, "public/apple-touch-icon.png"))).toBe(true);
    const html = fs.readFileSync(path.join(root, "public/index.html"), "utf8");
    expect(html).toContain("viewport-fit=cover");
    expect(html).toContain('name="apple-mobile-web-app-capable"');
    expect(html).toContain('rel="apple-touch-icon"');
  });
});
