/**
 * Ownership: Unit tests ensuring generated tokens in `packages/core` stay synced with `design/tokens.json`.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DESIGN_TOKENS,
  NUMERIC_TOKENS,
  V51_SHAPE_COLLISIONS,
  V6,
  getAgentAccent,
  getThemeColors,
  iconStroke,
  toV6Theme,
  tokens,
  v6AgentColor,
  v6Colors,
  v6Type,
} from "../tokens";

describe("design tokens", () => {
  it("matches the legacy design/tokens.json dark and light palettes verbatim", () => {
    const raw = JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, "../../../../design/tokens.json"),
        "utf8",
      ),
    ) as {
      color: {
        dark: { bg: { room: { $value: string } }; accent: { room: { $value: string } } };
        light: { bg: { room: { $value: string } }; accent: { room: { $value: string } } };
      };
      spacing: Record<string, { $value: string }>;
      radius: Record<string, { $value: string }>;
    };

    expect(DESIGN_TOKENS.color.dark.bg.room).toBe(raw.color.dark.bg.room.$value);
    expect(DESIGN_TOKENS.color.light.bg.room).toBe(raw.color.light.bg.room.$value);
    expect(DESIGN_TOKENS.color.dark.accent.room).toBe(raw.color.dark.accent.room.$value);
    expect(DESIGN_TOKENS.color.light.accent.room).toBe(raw.color.light.accent.room.$value);
    expect(DESIGN_TOKENS.spacing["4"]).toBe(raw.spacing["4"]!.$value);
    expect(DESIGN_TOKENS.radius.lg).toBe(raw.radius.lg!.$value);
  });

  it("provides numeric equivalents and theme helpers for RN and DOM", () => {
    expect(NUMERIC_TOKENS.spacingPx["4"]).toBe(16);
    expect(NUMERIC_TOKENS.radiusPx.lg).toBe(16);
    expect(NUMERIC_TOKENS.fontSizePx.md).toBe(16);
    // v4 supersedes the legacy 180 ms with 200 ms.
    expect(NUMERIC_TOKENS.motionDurationMs.ui).toBe(200);

    expect(getThemeColors("dark").ink.primary).toBe("#F2EEE8");
    expect(getThemeColors("light").ink.primary).toBe("#181715");
    expect(getAgentAccent("dark", "duet").ink).toBe("#DF8264");
    expect(getAgentAccent("light", "muse").ink).toBe("#1C6848");
    expect(tokens.zIndex.palette).toBe(50);
  });

  describe("v4 then v5 layering", () => {
    type Leaf = { $value: unknown };
    const readJson = (name: string): unknown =>
      JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../../design", name), "utf8"));

    function flatten(node: unknown, prefix = "", out: Record<string, unknown> = {}): Record<string, unknown> {
      if (node && typeof node === "object" && "$value" in (node as Leaf)) {
        out[prefix] = (node as Leaf).$value;
      } else if (node && typeof node === "object") {
        for (const [k, v] of Object.entries(node)) {
          if (k.startsWith("$")) continue;
          flatten(v, prefix ? `${prefix}.${k}` : k, out);
        }
      }
      return out;
    }

    function pick(obj: unknown, dotted: string): unknown {
      return dotted.split(".").reduce<unknown>((acc, key) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[key] : undefined), obj);
    }

    const v4 = flatten(readJson("tokens-v4.json"));
    const v5 = flatten(readJson("tokens-v5.json"));

    it("v5 has 170 names (132 plus the 38 D1 leaves) and every one is generated with its exact value", () => {
      const names = Object.keys(v5);
      expect(names.length).toBe(170);
      for (const name of names) {
        expect(pick(DESIGN_TOKENS, name), name).toEqual(v5[name]);
      }
    });

    it("v4 has 156 names; every one is generated, and only v5 (and the six v5.1 overrides) may change a value", () => {
      const v51Overrides = new Set([
        "color.day.glass.edge",
        "color.day.shadow.glass",
        "color.day.shadow.sheet",
        "color.night.glass.regular",
        "color.night.shadow.glass",
        "color.night.shadow.sheet",
      ]);
      const names = Object.keys(v4);
      expect(names.length).toBe(156);
      const changedByV5: string[] = [];
      for (const name of names) {
        const generated = pick(DESIGN_TOKENS, name);
        expect(generated, name).toBeDefined();
        if (name in v5) {
          expect(generated, name).toEqual(v5[name]);
          if (v5[name] !== v4[name]) changedByV5.push(name);
        } else if (v51Overrides.has(name)) {
          expect(generated, name).not.toEqual(v4[name]);
        } else {
          expect(generated, name).toEqual(v4[name]);
        }
      }
      expect(changedByV5.sort()).toEqual([
        "space.betweenSpeakers.iphone",
        "space.betweenSpeakers.mac",
        "space.inTurn",
      ]);
    });

    it("D1 names are generated; the halo opacity is a ratio, not pixels", () => {
      expect(NUMERIC_TOKENS.sizePx.pickerCell).toEqual({ width: 52, height: 46, menuWidth: 48, menuHeight: 52 });
      expect(NUMERIC_TOKENS.sizePx.readLineMax).toEqual({ mac: 440, iphone: 296 });
      expect(NUMERIC_TOKENS.radiusPx.picker).toBe(18);
      expect(NUMERIC_TOKENS.motionDurationMs.rowOut).toBe(140);
      expect(NUMERIC_TOKENS.sizePx.light).toEqual({ halo: 2 });
      expect(DESIGN_TOKENS.size.light.haloOpacity).toBe(0.24);
      expect(DESIGN_TOKENS.type.question.iphone.size).toBe("17.5px");
    });

    it("v5 overrides v4 where both define a name", () => {
      expect(DESIGN_TOKENS.space.inTurn).toBe("4px");
      expect(DESIGN_TOKENS.space.betweenSpeakers.mac).toBe("18px");
      expect(DESIGN_TOKENS.color.day.slip.muse).toBe("#F5E8F6");
    });

    it("exposes numeric slip tokens used by slips.ts", () => {
      expect(NUMERIC_TOKENS.radiusPx.slip).toBe(18);
      expect(NUMERIC_TOKENS.radiusPx.slipJoin).toBe(8);
      expect(NUMERIC_TOKENS.radiusPx.slipSpeaker).toBe(5);
      expect(NUMERIC_TOKENS.spacePx.inGroup).toBe(3);
      expect(NUMERIC_TOKENS.spacePx.slipMax.mac).toBe(592);
    });
  });

  describe("legacy layer guard", () => {
    const repo = path.resolve(__dirname, "../../../..");
    type Json = { [k: string]: Json } & { $value?: unknown };
    const read = (name: string): Json => JSON.parse(fs.readFileSync(path.join(repo, "design", name), "utf8"));
    function flat(node: Json, prefix = "", out: Record<string, unknown> = {}): Record<string, unknown> {
      if (node && typeof node === "object" && "$value" in node) out[prefix] = node.$value;
      else if (node && typeof node === "object")
        for (const [k, v] of Object.entries(node)) if (!k.startsWith("$")) flat(v, prefix ? `${prefix}.${k}` : k, out);
      return out;
    }
    const pick = (obj: unknown, dotted: string): unknown =>
      dotted.split(".").reduce<unknown>((a, k) => (a && typeof a === "object" ? (a as Record<string, unknown>)[k] : undefined), obj);

    it("every legacy name survives; only three durations differ from design/tokens.json", () => {
      const changed: string[] = [];
      for (const [name, value] of Object.entries(flat(read("tokens.json")))) {
        const got = pick(DESIGN_TOKENS, name);
        expect(got, name).toBeDefined();
        if (JSON.stringify(got) !== JSON.stringify(value)) changed.push(name);
      }
      expect(changed.sort()).toEqual(["motion.duration.exit", "motion.duration.press", "motion.duration.ui"]);
    });

    it("the generator refuses a later layer that changes a legacy value", () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tokens-guard-"));
      try {
        fs.mkdirSync(path.join(dir, "design"));
        for (const f of ["tokens.json", "tokens-v4.json", "tokens-v5.json", "tokens-v5.1.json", "tokens-v6.json"]) fs.copyFileSync(path.join(repo, "design", f), path.join(dir, "design", f));
        const v5 = read("tokens-v5.json");
        v5.color = { ...(v5.color ?? {}), dark: { ...(v5.color?.dark ?? {}), bg: { room: { $value: "#010203", $type: "color" } } } };
        fs.writeFileSync(path.join(dir, "design", "tokens-v5.json"), JSON.stringify(v5));
        expect(() =>
          execFileSync("node", [path.join(repo, "scripts/generate-tokens.mjs")], { cwd: dir, stdio: "pipe" }),
        ).toThrow(/Legacy token color\.dark\.bg\.room changed/);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });

    it("the generator refuses a v5.1 override outside the six the spec lists", () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tokens-v51-guard-"));
      try {
        fs.mkdirSync(path.join(dir, "design"));
        for (const f of ["tokens.json", "tokens-v4.json", "tokens-v5.json", "tokens-v5.1.json", "tokens-v6.json"]) fs.copyFileSync(path.join(repo, "design", f), path.join(dir, "design", f));
        const v51 = read("tokens-v5.1.json");
        // an extra name that also exists in v4 would be a seventh override (and the count would be 83)
        (v51.color as Json).day = { ...((v51.color as Json).day as Json), ink: { ...(((v51.color as Json).day as Json).ink as Json), "1": { $value: "#000000", $type: "color" } } };
        fs.writeFileSync(path.join(dir, "design", "tokens-v5.1.json"), JSON.stringify(v51));
        expect(() =>
          execFileSync("node", [path.join(repo, "scripts/generate-tokens.mjs")], { cwd: dir, stdio: "pipe" }),
        ).toThrow(/tokens-v5\.1\.json has|v5\.1 overrides are/);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });

    it("ratios are not emitted as pixel values", () => {
      expect((NUMERIC_TOKENS.radiusPx as Record<string, number>).keyRatio).toBeUndefined();
      expect((NUMERIC_TOKENS.sizePx as Record<string, number>).markOnKey).toBeUndefined();
      expect(NUMERIC_TOKENS.sizePx.iconStroke).toBe(1.6);
    });
  });

  describe("v5.1 glass layer", () => {
    type Leaf = { $value: unknown };
    const readJson = (name: string): unknown =>
      JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../../design", name), "utf8"));
    function flatten(node: unknown, prefix = "", out: Record<string, unknown> = {}): Record<string, unknown> {
      if (node && typeof node === "object" && "$value" in (node as Leaf)) out[prefix] = (node as Leaf).$value;
      else if (node && typeof node === "object")
        for (const [k, v] of Object.entries(node)) if (!k.startsWith("$")) flatten(v, prefix ? `${prefix}.${k}` : k, out);
      return out;
    }
    const pick = (obj: unknown, dotted: string): unknown =>
      dotted.split(".").reduce<unknown>((a, k) => (a && typeof a === "object" ? (a as Record<string, unknown>)[k] : undefined), obj);

    const v4 = flatten(readJson("tokens-v4.json"));
    const v5 = flatten(readJson("tokens-v5.json"));
    const v51 = flatten(readJson("tokens-v5.1.json"));
    const OVERRIDES = [
      "color.day.glass.edge",
      "color.day.shadow.glass",
      "color.day.shadow.sheet",
      "color.night.glass.regular",
      "color.night.shadow.glass",
      "color.night.shadow.sheet",
    ];

    it("v5.1 has 82 names: 76 new, exactly the six listed overrides, and v4 (156) and v5 (170) are intact", () => {
      expect(Object.keys(v51).length).toBe(82);
      expect(Object.keys(v4).length).toBe(156);
      expect(Object.keys(v5).length).toBe(170);
      const earlier = { ...v4, ...v5 };
      const overridden = Object.keys(v51).filter((n) => n in earlier && n !== "motion.spring.sheet");
      expect(overridden.sort()).toEqual([...OVERRIDES].sort());
      for (const n of OVERRIDES) expect(v51[n], n).not.toEqual(earlier[n]);
      expect(Object.keys(v51).length - OVERRIDES.length).toBe(76);
    });

    it("every v5.1 name is generated with its exact value; the leaf motion.spring.sheet never replaces the legacy group", () => {
      for (const [name, value] of Object.entries(v51)) {
        if (name === "motion.spring.sheet") continue;
        expect(pick(DESIGN_TOKENS, name), name).toEqual(value);
      }
      expect(V51_SHAPE_COLLISIONS["motion.spring.sheet"]).toBe(v51["motion.spring.sheet"]);
      expect(typeof pick(DESIGN_TOKENS, "motion.spring.sheet")).toBe("object");
      expect(pick(DESIGN_TOKENS, "motion.spring.sheet.stiffness")).toBe(158);
    });

    it("passes percentages, unitless numbers, em tracking and strings through without mis-parsing", () => {
      expect(DESIGN_TOKENS.glass.brightness).toEqual({ day: "100%", night: "72%" });
      expect(DESIGN_TOKENS.glass.sheenStop).toBe("46%");
      expect(DESIGN_TOKENS.glass.aura).toEqual({ day: 0.14, night: 0.18 });
      expect(DESIGN_TOKENS.glass.budget).toEqual({ layers: 8, wide: 3 });
      expect(DESIGN_TOKENS.motion.scale.press).toBe(0.97);
      expect(DESIGN_TOKENS.type.tabLabel.tracking).toBe("0.012em");
      expect(DESIGN_TOKENS.type.sectionLabel.tracking).toBe("-0.004em");
      expect(DESIGN_TOKENS.type.numerals.data).toBe("lining tabular");
      expect(DESIGN_TOKENS.motion.spring.lens).toBe("stiffness 500, damping 40, mass 1");
    });

    it("ratios and counts are never pixels; px names and ms names are numbers", () => {
      const px = NUMERIC_TOKENS.glassPx as Record<string, unknown>;
      expect(px.aura).toBeUndefined();
      expect(px.budget).toBeUndefined();
      expect(px.brightness).toBeUndefined();
      expect(px.sheenStop).toBeUndefined();
      expect(NUMERIC_TOKENS.glassPx.blurClear).toBe(16);
      expect(NUMERIC_TOKENS.glassPx.scrollEdgeTop).toEqual({ iphone: 34, mac: 24 });
      expect(NUMERIC_TOKENS.glassPercent.sheenStop).toBe(46);
      expect(NUMERIC_TOKENS.glassPercent.brightness).toEqual({ day: 100, night: 72 });
      expect((NUMERIC_TOKENS.motionDurationMs as Record<string, unknown>).scale).toBeUndefined();
      expect(NUMERIC_TOKENS.motionDurationMs.glassIn).toBe(180);
      expect(NUMERIC_TOKENS.radiusPx.sheetRimMac).toBe(24);
      expect(NUMERIC_TOKENS.sizePx.sheetRim).toEqual({ mac: 6, iphone: 8 });
      expect(NUMERIC_TOKENS.sizePx.iconStrokeChrome).toBe(1.5);
      expect(NUMERIC_TOKENS.scalars["glass.aura"]).toEqual({ day: 0.14, night: 0.18 });
      expect(NUMERIC_TOKENS.scalars["motion.scale"].pressSmall).toBe(0.94);
    });
  });

  describe("v6 Command layer", () => {
    type Leaf = { $value: unknown };
    type Json = { [k: string]: Json } & { $value?: unknown };
    const repo = path.resolve(__dirname, "../../../..");
    const readV6 = (): Json => JSON.parse(fs.readFileSync(path.join(repo, "design", "tokens-v6.json"), "utf8")) as Json;
    function flat(node: unknown, prefix = "", out: Record<string, unknown> = {}): Record<string, unknown> {
      if (node && typeof node === "object" && "$value" in (node as Leaf)) out[prefix] = (node as Leaf).$value;
      else if (node && typeof node === "object")
        for (const [k, v] of Object.entries(node)) if (!k.startsWith("$")) flat(v, prefix ? `${prefix}.${k}` : k, out);
      return out;
    }
    const pick = (obj: unknown, dotted: string): unknown =>
      dotted.split(".").reduce<unknown>((a, k) => (a && typeof a === "object" ? (a as Record<string, unknown>)[k] : undefined), obj);

    it("v6 is generated with every value, under DESIGN_TOKENS.v6", () => {
      const v6 = flat(readV6());
      expect(Object.keys(v6).length).toBeGreaterThan(300);
      for (const [name, value] of Object.entries(v6)) expect(pick(DESIGN_TOKENS, name), name).toEqual(value);
      expect(tokens.v6).toBe(DESIGN_TOKENS.v6);
      expect(V6).toBe(DESIGN_TOKENS.v6);
    });

    it("v6 defines only the v6 group, and nothing in v6 reaches the numeric or older groups", () => {
      expect(Object.keys(readV6()).filter((k) => !k.startsWith("$"))).toEqual(["v6"]);
      expect(Object.keys(NUMERIC_TOKENS)).not.toContain("v6");
      for (const old of ["tokens.json", "tokens-v4.json", "tokens-v5.json", "tokens-v5.1.json"]) expect("v6" in (JSON.parse(fs.readFileSync(path.join(repo, "design", old), "utf8")) as object)).toBe(false);
    });

    it("the generator refuses a v6 file with a second top-level group", () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tokens-v6-guard-"));
      try {
        fs.mkdirSync(path.join(dir, "design"));
        for (const f of ["tokens.json", "tokens-v4.json", "tokens-v5.json", "tokens-v5.1.json"]) fs.copyFileSync(path.join(repo, "design", f), path.join(dir, "design", f));
        const v6 = { ...readV6(), color: { dark: { ground: { $value: "#000000", $type: "color" } } } };
        fs.writeFileSync(path.join(dir, "design", "tokens-v6.json"), JSON.stringify(v6));
        expect(() => execFileSync("node", [path.join(repo, "scripts/generate-tokens.mjs")], { cwd: dir, stdio: "pipe" })).toThrow(/tokens-v6\.json top-level groups/);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });

    it("accessors: theme mapping, type roles, agent colours, icon strokes", () => {
      expect(toV6Theme("night")).toBe("dark");
      expect(toV6Theme("day")).toBe("light");
      expect(v6Colors("night")).toBe(V6.color.dark);
      expect(v6Colors("light")).toBe(V6.color.light);
      for (const role of Object.keys(V6.type) as (keyof typeof V6.type)[])
        for (const platform of ["iphone", "mac"] as const) {
          const t = v6Type(role, platform);
          expect(t.fontSize, `${role} ${platform}`).toBeGreaterThan(0);
          expect(t.lineHeight).toBeGreaterThanOrEqual(t.fontSize);
          expect([400, 500, 600, 700]).toContain(t.fontWeight);
        }
      expect(v6Type("display", "iphone")).toMatchObject({ face: "sans", fontSize: 28, lineHeight: 34, fontWeight: 700, letterSpacing: -0.7 });
      expect(v6Type("code", "mac").face).toBe("mono");
      expect(v6Type("body", "mac").fontFamily).toMatch(/^Inter, /);
      expect(v6AgentColor("dark", "muse")).toBe("#F472B6");
      expect(v6AgentColor("light", "gemini")).toBe("#7A55E0");
      expect(v6AgentColor("night", "somebody-else")).toBe(V6.color.dark.agent.host);
      expect(v6AgentColor("dark", "constructor")).toBe(V6.color.dark.agent.host);
      expect(iconStroke(12)).toBe(1.3);
      expect(iconStroke(17)).toBe(1.4);
      expect(iconStroke(24)).toBe(V6.icon.stroke["24"]);
      expect(iconStroke(40)).toBe(V6.icon.stroke["24"]);
      expect(iconStroke(8)).toBe(1.3);
    });

    // Port of contrast() in design/directions/v6/tokens.py: the floors the spec promises, checked on the generated values.
    describe("contrast floors", () => {
      type Rgb = [number, number, number];
      const hex = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
      const parse = (c: string, under: Rgb = [0, 0, 0]): Rgb => {
        if (c.startsWith("#")) return hex(c);
        const [r, g, b, a] = (c.match(/[\d.]+/g) ?? []).map(Number) as [number, number, number, number];
        return [r, g, b].map((x, i) => Math.round(x * a + under[i]! * (1 - a))) as Rgb;
      };
      const lum = (c: Rgb): number => {
        const f = (x: number) => (x / 255 <= 0.03928 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4);
        return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
      };
      const ratio = (a: Rgb, b: Rgb) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
      const floors = V6.contrast;

      for (const theme of ["dark", "light"] as const) {
        it(`${theme}: ink, status and agent colours meet the v6 floors on the surfaces they sit on`, () => {
          const C = V6.color[theme];
          const ground = parse(C.ground);
          const surf: Record<string, Rgb> = {
            ground,
            "surface 1": parse(C.surface["1"]),
            "surface 2": parse(C.surface["2"]),
            "surface 3": parse(C.surface["3"]),
            overlay: parse(C.surface.overlay),
            "bar, worst case": parse(C.chrome.bar, parse(C.ink["1"])),
          };
          const all = ["ground", "surface 1", "surface 2", "surface 3", "overlay"];
          const fails: string[] = [];
          const check = (label: string, colour: string, on: string[], floor: number) => {
            for (const s of on) {
              const r = ratio(parse(colour), surf[s]!);
              if (r < floor) fails.push(`${label} on ${s}: ${r.toFixed(2)} < ${floor}`);
            }
          };
          check("ink 1", C.ink["1"], [...all, "bar, worst case"], floors.body);
          check("ink body", C.ink.body, ["ground", "surface 1", "surface 2", "overlay"], floors.body);
          check("ink 2", C.ink["2"], [...all, "bar, worst case"], floors.text);
          check("ink 3", C.ink["3"], ["ground", "surface 1", "surface 2"], floors.text);
          for (const k of ["danger", "warning", "success"] as const) check(`status ${k}`, C.status[k], ["ground", "surface 1", "surface 2", "overlay"], floors.text);
          for (const [k, colour] of Object.entries(C.agent)) check(`agent ${k}`, colour, [...all, "bar, worst case"], floors.graphic);
          if (ratio(parse(C.ink.onPrimary), parse(C.primary.fill)) < floors.body) fails.push("ink on primary");
          expect(fails).toEqual([]);
        });
      }
    });
  });
});
