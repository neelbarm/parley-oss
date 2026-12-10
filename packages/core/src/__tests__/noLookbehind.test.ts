/**
 * Ownership: Guards that `packages/core` has no regex lookbehind outside the one guarded in `text.ts`
 * (`packages/core/src/__tests__/noLookbehind.test.ts`). A lookbehind regex literal is a SyntaxError on
 * Safari before 16.4, and one bad literal in the bundle blanks the whole page.
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { sameOAuthResource } from "../connections";
import { taskTextOk } from "../tasks/text";

function sources(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== "__tests__" && e.name !== "node_modules") sources(full, out);
    } else if (/\.tsx?$/.test(e.name)) out.push(full);
  }
  return out;
}

describe("V6 core: no lookbehind in core source", () => {
  it("only text.ts builds one, inside try/catch", () => {
    const hits = sources(path.resolve(__dirname, "..")).filter((f) => /\(\?<[=!]/.test(fs.readFileSync(f, "utf8")));
    expect(hits.map((f) => path.basename(f))).toEqual(["text.ts"]);
    expect(fs.readFileSync(path.resolve(__dirname, "../text.ts"), "utf8")).toMatch(/try \{\s*return \{ test: new RegExp\(ISOLATED_ZWJ_SOURCE/);
  });

  it("the replacements keep their behaviour", () => {
    expect(sameOAuthResource("https://mcp.example.com/mcp/", "https://mcp.example.com/mcp")).toBe(true);
    expect(sameOAuthResource("https://mcp.example.com/a//", "https://mcp.example.com/a/")).toBe(false);
    expect(taskTextOk("fine \u{1F600} text")).toBe(true);
    expect(taskTextOk("lone \uD83D high")).toBe(false);
    expect(taskTextOk("lone \uDE00 low")).toBe(false);
    expect(taskTextOk("end \uD83D")).toBe(false);
    expect(taskTextOk("\uDE00\uD83D")).toBe(false);
  });
});
