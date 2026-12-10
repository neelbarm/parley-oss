/**
 * Ownership: Purity pin for `packages/core/src/tasks/`: only `zod` and core imports; no clock, no
 * randomness, no DOM, React Native, Node or network (the server passes `now` and seeds).
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("tasks: purity", () => {
  it("imports only zod and core modules, and reads no clock or randomness", () => {
    const dir = path.resolve(__dirname, "..", "tasks");
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".ts"));
    expect(files.length).toBeGreaterThanOrEqual(10);
    for (const f of files) {
      const text = fs.readFileSync(path.join(dir, f), "utf8");
      expect(text.split("\n")[1], `${f} ownership line`).toMatch(/^ \* Ownership: /);
      // Every module specifier: `from "x"`, a bare `import "x"`, and no dynamic `import(...)` at all.
      expect(text, `${f} dynamic import`).not.toMatch(/\bimport\s*\(/);
      for (const m of text.matchAll(/(?:from|^import)\s+["']([^"']+)["']/gm)) {
        expect(m[1] === "zod" || m[1]!.startsWith("./") || m[1]!.startsWith("../"), `${f} imports ${m[1]}`).toBe(true);
      }
      expect(text, f).not.toMatch(/\bDate\.now\b|\bMath\.random\b|\bnew Date\(|\bfetch\(|\bprocess\.|\brequire\(|setTimeout/);
      expect(text, f).not.toMatch(/:\s*any\b|as any\b/);
    }
  });
});
