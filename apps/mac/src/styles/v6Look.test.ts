// Ownership: v6 look source guards — banned faces, no backdrop blur, no old token names, one font family stack.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(import.meta.dirname, "..");
function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = path.join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(css|tsx?)$/.test(f) && !/\.test\.tsx?$/.test(f)) out.push(p);
  }
  return out;
}
const files = walk(SRC);
const text = (p: string) => readFileSync(p, "utf8");

describe("v6 look source guards", () => {
  it("no banned faces or italics in source or CSS", () => {
    const bad = /Newsreader|Instrument Sans|\bDoto\b|font-style:\s*italic|font-family-read|font-family-count|(?<![-a-z])serif(?!\w)/i;
    // The one exception: Newsreader in the result reader's own stylesheet and its @font-face.
    const reader = new Set([path.join(SRC, "styles/report.css"), path.join(SRC, "styles/fonts.css")]);
    const hits = files.filter((f) => !reader.has(f) && text(f).replace(/sans-serif/gi, "").match(bad));
    expect(hits).toEqual([]);
  });
  it("Newsreader is the reader's serif only: bundled from design/fonts, never from a remote, and used in report.css alone", () => {
    const fonts = text(path.join(SRC, "styles/fonts.css"));
    expect(fonts).toMatch(/font-family: "Newsreader"[\s\S]*design\/fonts\/newsreader-latin-standard-normal\.woff2/);
    expect(fonts).not.toMatch(/https?:\/\//);
    expect(fonts).not.toMatch(/font-style:\s*italic/);
    const users = files.filter((f) => f.endsWith(".css") && /var\(--serif\)/.test(text(f)));
    expect(users.map((f) => path.basename(f))).toEqual(["report.css"]);
  });
  it("backdrop-filter appears in no stylesheet (the sidebar vibrancy is native)", () => {
    expect(files.filter((f) => f.endsWith(".css") && /backdrop-filter/.test(text(f)))).toEqual([]);
  });
  it("no v4/v5 token names remain", () => {
    const old = /var\(--(color|type|space|size|radius|motion|font-family)-/;
    expect(files.filter((f) => old.test(text(f)))).toEqual([]);
  });
  it("only Inter and JetBrains Mono are bundled", () => {
    const css = text(path.join(SRC, "styles/fonts.css"));
    expect(css).toMatch(/@fontsource\/inter\/400/);
    expect(css.match(/@fontsource[^"]*/g)!.every((m) => /inter|jetbrains-mono/.test(m))).toBe(true);
  });
  it("only the four weights 400, 500, 600 and 700 are used for text", () => {
    const weights = files.filter((f) => f.endsWith(".css")).flatMap((f) => [...text(f).matchAll(/font-weight:\s*(\d+)/g)].map((m) => m[1]));
    expect(weights.filter((w) => !["400", "500", "600", "700"].includes(w!))).toEqual([]);
  });
});
