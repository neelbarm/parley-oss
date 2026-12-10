/**
 * Ownership: Tests for `describeArguments` (`packages/core/src/argumentLines.ts`):
 * plain label/value lines for approvals, bounded and safe on hostile input.
 */

import { describe, expect, it } from "vitest";
import { ARGUMENT_LINE_LIMITS as L, MAX_TOOL_ARG_DEPTH, MAX_TOOL_ARG_KEYS, describeArguments, validateToolArgs, type ArgumentLine } from "../index";

const byLabel = (lines: ArgumentLine[], label: string) => lines.find((l) => l.label === label);
const totalCodePoints = (lines: ArgumentLine[]) => lines.reduce((n, l) => n + Array.from(l.label).length + Array.from(l.value).length, 0);

describe("describeArguments: the plain case", () => {
  it("gives one line per leaf with humanised labels, nested labels joined by commas and arrays numbered", () => {
    const lines = describeArguments({
      title: "Standup",
      start_time: "2026-12-10T09:00:00Z",
      all_day: false,
      event: { location: { city: "Berlin" }, reminders: 2 },
      attendees: ["ana@example.com", "bo@example.com"],
      notes: null,
    });
    expect(lines.map((l) => [l.label, l.value])).toEqual([
      ["Title", "Standup"],
      ["Starts", "2026-12-10T09:00:00Z"],
      ["All day", "No"],
      ["Event, Location, City", "Berlin"],
      ["Event, Reminders", "2"],
      ["Attendees, 1", "ana@example.com"],
      ["Attendees, 2", "bo@example.com"],
      ["Notes", "none"],
    ]);
    expect(byLabel(lines, "Starts")?.mono).toBe(true);
    expect(byLabel(lines, "Attendees, 1")?.mono).toBe(true);
    expect(byLabel(lines, "Title")?.mono).toBe(false);
  });

  it("never shows JSON: no braces, brackets or quotes are added", () => {
    const lines = describeArguments({ a: { b: [1, { c: "x" }] }, text: "hello world" });
    for (const l of lines) expect(l.label + l.value).not.toMatch(/[{}[\]"]/);
  });

  it("every leaf of a nested fixture appears (this is what makes 'exactly what it will send' true)", () => {
    const fixture = { a: { b: { c: "leaf-1", d: [ "leaf-2", { e: "leaf-3" } ] } }, f: "leaf-4", g: true };
    const text = describeArguments(fixture).map((l) => l.value).join("\n");
    for (const leaf of ["leaf-1", "leaf-2", "leaf-3", "leaf-4", "Yes"]) expect(text).toContain(leaf);
  });

  it("no arguments give no lines; scalars and arrays at the top still read", () => {
    expect(describeArguments(undefined)).toEqual([]);
    expect(describeArguments(null)).toEqual([]);
    expect(describeArguments({})).toEqual([]);
    expect(describeArguments("hi").map((l) => [l.label, l.value])).toEqual([["Value", "hi"]]);
    expect(describeArguments(["a", "b"]).map((l) => l.label)).toEqual(["Items, 1", "Items, 2"]);
    expect(byLabel(describeArguments({ list: [] }), "List")?.value).toBe("none");
    expect(byLabel(describeArguments({ s: "" }), "S")?.value).toBe("empty");
  });

  it("agent-authored strings stay plain text: Markdown and HTML are left alone", () => {
    const lines = describeArguments({ body: "**bold** [x](http://evil) <b>hi</b> `code`" });
    expect(lines[0]!.value).toBe("**bold** [x](http://evil) <b>hi</b> `code`");
  });
});

describe("describeArguments: a call that validateToolArgs accepts keeps every key", () => {
  it("32 keys and the deepest allowed nesting each get their line, none summarised", () => {
    const wide = Object.fromEntries(Array.from({ length: MAX_TOOL_ARG_KEYS }, (_, i) => [`key_${i}`, `value ${i}`]));
    const lines = describeArguments(wide);
    expect(lines).toHaveLength(MAX_TOOL_ARG_KEYS);
    expect(lines.some((l) => l.truncated)).toBe(false);
    let deep: unknown = "bottom";
    for (let i = 0; i < MAX_TOOL_ARG_DEPTH - 1; i += 1) deep = { next: deep };
    expect(validateToolArgs(deep)).toBeNull();
    const out = describeArguments(deep);
    expect(out.at(-1)!.value).toBe("bottom");
    expect(out.some((l) => l.truncated)).toBe(false);
  });
});

describe("describeArguments: hostile input stays bounded and safe", () => {
  it("deep nesting is summarised, not walked", () => {
    let deep: unknown = "bottom";
    for (let i = 0; i < 10_000; i += 1) deep = { next: deep };
    const lines = describeArguments(deep);
    expect(lines.length).toBeLessThanOrEqual(L.maxLines + 1);
    expect(lines.map((l) => l.value).join(" ")).not.toContain("bottom");
    expect(lines.some((l) => l.truncated)).toBe(true);
  });

  it("a huge array shows a few items and one closing summary", () => {
    const big = new Array(5_000_000).fill("x");
    const lines = describeArguments({ ids: big });
    expect(lines).toHaveLength(L.maxArrayItems + 1);
    expect(lines.at(-1)).toMatchObject({ label: "Ids", value: `and ${5_000_000 - L.maxArrayItems} more not shown`, truncated: true });
  });

  it("a sparse array with a gigantic length is not iterated", () => {
    const sparse: unknown[] = [];
    sparse.length = 4_294_967_295;
    const t = Date.now();
    expect(describeArguments({ s: sparse }).length).toBeLessThanOrEqual(L.maxArrayItems + 1);
    expect(Date.now() - t).toBeLessThan(500);
  });

  it("lots of keys and lots of lines are capped, and the last line says more was not shown", () => {
    const wide: Record<string, string> = {};
    for (let i = 0; i < 100_000; i += 1) wide[`k${i}`] = "v";
    const lines = describeArguments(wide);
    expect(lines.length).toBeLessThanOrEqual(L.maxLines + 1);
    expect(lines.at(-1)!.truncated).toBe(true);
    const nested = describeArguments(Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`a${i}`, Array.from({ length: 5 }, () => "z")])));
    expect(nested.length).toBeLessThanOrEqual(L.maxLines + 1);
    expect(nested.at(-1)!.value).toMatch(/more arguments not shown/i);
  });

  it("a 1 MB string is cut on a code-point boundary and ends in an ellipsis", () => {
    const long = "\u{1F600}".repeat(500_000); // 1 MB of UTF-16, every unit half of a pair
    const t = Date.now();
    const [line] = describeArguments({ body: long });
    expect(Date.now() - t).toBeLessThan(500);
    expect(line!.truncated).toBe(true);
    expect(line!.value.endsWith("…")).toBe(true);
    const body = line!.value.slice(0, -1);
    expect(Array.from(body)).toHaveLength(L.maxValueCodePoints);
    // no lone surrogate anywhere: re-encoding is lossless
    expect(new TextDecoder().decode(new TextEncoder().encode(line!.value))).toBe(line!.value);
    expect(line!.value).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
  });

  it("total output is bounded however many long values there are", () => {
    const args = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`k${i}`, "y".repeat(10_000)]));
    const lines = describeArguments(args);
    expect(totalCodePoints(lines)).toBeLessThan(L.maxTotalCodePoints + 24 * 80 + 400);
  });

  it("bidi and zero-width characters are removed from what is shown, and the line says so", () => {
    const [bidi] = describeArguments({ to: "ana‮moc.elpmaxe@‬" });
    expect(bidi!.value).toBe("anamoc.elpmaxe@");
    expect(bidi!.hidden).toBe(true);
    const [zw] = describeArguments({ to: "a​b‌c⁠d﻿e" });
    expect(zw!.value).toBe("abcde");
    expect(zw!.hidden).toBe(true);
    const [lbl] = describeArguments({ ["na‮me"]: "v" });
    expect(lbl!.label).toBe("Name");
    expect(lbl!.hidden).toBe(true);
    const clean = describeArguments({ to: "plain" });
    expect(clean[0]!.hidden).toBe(false);
  });

  it("emoji joined by ZWJ are not hidden text; a stray joiner is removed", () => {
    const family = "\u{1F468}‍\u{1F469}‍\u{1F467}";
    expect(describeArguments({ icon: family })[0]).toMatchObject({ value: family, hidden: false });
    expect(describeArguments({ icon: "a‍b" })[0]).toMatchObject({ value: "ab", hidden: true });
  });

  it("prototype keys are ordinary labels and never touch Object.prototype", () => {
    const parsed = JSON.parse('{"__proto__": {"polluted": "yes"}, "constructor": {"prototype": {"x": 1}}, "toString": "t", "hasOwnProperty": "h"}') as unknown;
    const lines = describeArguments(parsed);
    expect(lines.map((l) => l.label)).toEqual(["Proto, Polluted", "Constructor, Prototype, X", "To string", "Has own property"]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).x).toBeUndefined();
    expect(describeArguments(Object.create(null) as unknown)).toEqual([]);
  });

  it("cycles are cut, not followed", () => {
    const a: Record<string, unknown> = { name: "a" };
    a.self = a;
    a.list = [a, "end"];
    const lines = describeArguments(a);
    expect(lines.length).toBeLessThanOrEqual(L.maxLines + 1);
    expect(lines.some((l) => l.value === "repeats an earlier value")).toBe(true);
    expect(byLabel(lines, "List, 2")?.value).toBe("end");
  });

  it("throwing getters, Proxies and exotic values do not throw", () => {
    const evil = {
      get boom(): string {
        throw new Error("no");
      },
      fn: () => 1,
      sym: Symbol("s"),
      big: 12n,
      nan: Number.NaN,
      when: new Date(0),
      bad: new Date(Number.NaN),
    };
    const lines = describeArguments(evil);
    expect(byLabel(lines, "Boom")?.value).toBe("not shown");
    expect(byLabel(lines, "Big")?.value).toBe("12");
    expect(byLabel(lines, "When")?.value).toBe("1970-01-01T00:00:00.000Z");
    expect(byLabel(lines, "Bad")?.value).toBe("invalid date");
    const proxy = new Proxy({}, { ownKeys: () => { throw new Error("trap"); }, get: () => { throw new Error("trap"); } });
    expect(() => describeArguments(proxy)).not.toThrow();
    expect(() => describeArguments({ p: proxy })).not.toThrow();
  });

  it("a very long key is cut in the label", () => {
    const [line] = describeArguments({ ["k".repeat(100_000)]: 1 });
    expect(Array.from(line!.label).length).toBeLessThanOrEqual(L.maxLabelCodePoints + 1);
  });
});
