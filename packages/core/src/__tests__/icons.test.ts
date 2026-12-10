/**
 * Ownership: Tests for the v6 Lucide names in `packages/core/src/icons.ts`: they mirror the mocks' icon list.
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ICON_MAP, ICON_NAMES, V6_ICON_LUCIDE, V6_ICON_NAMES, lucideComponentName, v6LucideName } from "../icons";

describe("V6 core: Lucide names", () => {
  const mjs = fs.readFileSync(path.resolve(__dirname, "../../../../design/directions/v6/icons.mjs"), "utf8");
  const block = mjs.slice(mjs.indexOf("export const ICONS = {") + 22, mjs.indexOf("\n};"));
  const mock = [...block.matchAll(/(?:'([\w-]+)'|(\w+)):\s*'([\w-]+)'/g)].map((m) => [m[1] ?? m[2]!, m[3]!] as const);

  it("has exactly the icons in design/directions/v6/icons.mjs, each with its Lucide name", () => {
    expect(mock.length).toBeGreaterThan(70);
    expect(V6_ICON_NAMES.length).toBe(mock.length);
    for (const [id, lucide] of mock) expect(V6_ICON_LUCIDE[id as keyof typeof V6_ICON_LUCIDE], id).toBe(lucide);
    expect(v6LucideName("more")).toBe("ellipsis");
    expect(v6LucideName("page")).toBe("app-window");
    expect(v6LucideName("unclear")).toBe("circle-help");
  });

  it("turns kebab names into component names", () => {
    expect(lucideComponentName("circle-help")).toBe("CircleHelp");
    expect(lucideComponentName("arrow-up-right")).toBe("ArrowUpRight");
    expect(lucideComponentName("x")).toBe("X");
    expect(lucideComponentName("trash-2")).toBe("Trash2");
  });

  it("leaves the existing sf mapping in place", () => {
    expect(ICON_NAMES.length).toBe(Object.keys(ICON_MAP).length);
    expect(ICON_MAP.send.sf).toBe("paperplane");
  });
});
