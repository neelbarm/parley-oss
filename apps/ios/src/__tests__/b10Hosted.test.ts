// Ownership: B10 hosted build: no route serves demo-only content. A route file that draws fixed demo text (it imports a demo seed or a demo backend)
// must be gated by `demoPagesAllowed()`, and B10 added no new route file at all (the ledger is chosen inside `/live/[id]`, from the room list).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const APP = join(__dirname, "..", "..", "app");
const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : f.endsWith(".tsx") || f.endsWith(".ts") ? [join(dir, f)] : []));

describe("the hosted build serves no demo-only route", () => {
  const files = walk(APP);
  it("every route file that imports a demo seed or demo backend is gated by demoPagesAllowed", () => {
    const bad = files.filter((f) => {
      const src = readFileSync(f, "utf8");
      const imports = /from\s+["'][^"']*(demoSeed|\/demo["']|demoFixtures|\/demo\/)/.test(src);
      return imports && !src.includes("demoPagesAllowed");
    });
    expect(bad).toEqual([]);
  });

  it("the ledger screen has no route of its own", () => {
    expect(files.some((f) => /ledger/i.test(f))).toBe(false);
  });
});

/** The web launch parameters as the hosted build (or the dev preview) reads them from a URL. */
function paramsAt(search: string, hosted: boolean) {
  (globalThis as { window?: unknown }).window = { location: { search } };
  if (hosted) process.env.EXPO_PUBLIC_PARLEY_HOSTED = "1";
  else delete process.env.EXPO_PUBLIC_PARLEY_HOSTED;
  let mod!: typeof import("../lib/launchParams.web");
  /* eslint-disable @typescript-eslint/no-require-imports -- isolateModules needs a sync require to re-read the build flag */
  jest.isolateModules(() => {
    mod = require("../lib/launchParams.web");
  });
  /* eslint-enable @typescript-eslint/no-require-imports */
  return mod.readLaunchParams();
}

describe("the hosted build never enters the demo from its URL (B10 UI review)", () => {
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
    delete process.env.EXPO_PUBLIC_PARLEY_HOSTED;
  });

  it("hosted: ?demo=1&state=b10 is ignored, so a paired session on the live site stays live and no demo seed loads", () => {
    const p = paramsAt("?demo=1&state=b10&theme=light", true);
    expect(p.demo).toBe(false);
    expect(p.demoState).toBeNull();
    expect(p.theme).toBe("light");
  });

  it("the local preview still opens the demo and its seeds from the URL", () => {
    const p = paramsAt("?demo=1&state=b10", false);
    expect(p.demo).toBe(true);
    expect(p.demoState).toBe("b10");
  });

});
