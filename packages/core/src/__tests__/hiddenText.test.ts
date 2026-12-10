/**
 * Audit #21: hidden-text flagging covers the known smuggling characters, and text sent to Host has
 * every deceptive character removed.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { DECEPTIVE_CHARS_RE } from "../connections";
import {
  hasControlOrBidiChars,
  hasIsolatedZwjByLoop,
  stripControlAndBidiChars,
  stripHiddenCharsForModel,
  stripIsolatedZwjByLoop,
} from "../text";

const SMUGGLERS = [
  "\u{E0041}\u{E0042}", // Unicode tag characters (ASCII smuggling)
  "\u{E007F}",
  "⁠", // word joiner
  "⁡", // invisible function application
  "⁤", // invisible plus
  "­", // soft hyphen
  "ㅤ", // Hangul filler
  "ᅟ",
  "ﾠ",
  "͏",
  "᠎",
  "\u{E0100}", // variation selector supplement
];

describe("audit #21 hidden text", () => {
  it("flags every known smuggling character", () => {
    for (const ch of SMUGGLERS) {
      expect(hasControlOrBidiChars(`a${ch}b`), JSON.stringify(ch)).toBe(true);
    }
  });

  it("does not flag ordinary text: emoji with variation selectors, CRLF, tabs", () => {
    expect(hasControlOrBidiChars("Love it ❤️")).toBe(false);
    expect(hasControlOrBidiChars("line one\r\nline two\tok")).toBe(false);
    expect(hasControlOrBidiChars("Café — naïve 東京")).toBe(false);
  });

  it("display stripping removes the flagged characters", () => {
    expect(stripControlAndBidiChars("pay\u{E0041}­now")).toBe("paynow");
  });

  it("text for the model loses every deceptive character but keeps newlines and tabs", () => {
    const raw = `Hi\u{E0049}\u{E0067}⁡ there­\r\nnext\tline ❤️‮`;
    const clean = stripHiddenCharsForModel(raw);
    expect(DECEPTIVE_CHARS_RE.test(clean)).toBe(false);
    expect(clean).toBe("Hi there\nnext\tline ❤");
  });
});

const FAMILY = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
const PROFESSION = "\u{1F468}\u{1F3FB}\u200D\u{1F4BB}";
const RAINBOW_FLAG = "\u{1F3F3}\uFE0F\u200D\u{1F308}";

describe("V6 core: ZWJ emoji are not hidden text", () => {
  it("family, profession and flag sequences are not flagged and survive stripping", () => {
    for (const seq of [FAMILY, PROFESSION, RAINBOW_FLAG]) {
      expect(hasControlOrBidiChars(`hi ${seq} there`), JSON.stringify(seq)).toBe(false);
      expect(stripControlAndBidiChars(`hi ${seq} there`)).toBe(`hi ${seq} there`);
    }
  });

  it("a stray joiner is still hidden text, and stripping removes only that joiner", () => {
    expect(hasControlOrBidiChars("zwj\u200Dhere")).toBe(true);
    expect(hasControlOrBidiChars("!\u200D[x]")).toBe(true);
    expect(hasControlOrBidiChars("\u{1F600}\u200D")).toBe(true);
    expect(hasControlOrBidiChars("\u200D\u{1F600}")).toBe(true);
    expect(stripControlAndBidiChars("a\u200D\u{1F468}\u200D\u{1F469}b\u200Dc")).toBe("a\u{1F468}\u200D\u{1F469}bc");
  });

  it("other smugglers next to an emoji sequence are still caught", () => {
    expect(hasControlOrBidiChars(`${FAMILY}\u2060`)).toBe(true);
    expect(stripControlAndBidiChars(`${FAMILY}\u2060\u200B`)).toBe(FAMILY);
  });
});

describe("V6 core: the lookbehind regex has a loop fallback", () => {
  // Everything the shared class removes besides a joiner, for the characters the corpus uses.
  const OTHER_HIDDEN = new Set(["\u200B", "\u200C", "\u200E", "\u200F", "\u2060"]);
  const PIECES = ["a", " ", "\u200D", "\uFE0F", "\u{1F468}", "\u{1F3FB}", "\u2764", "\u{1F308}", "\u2060", "\uD83D", "x"];
  function corpus(): string[] {
    const out: string[] = [FAMILY, PROFESSION, RAINBOW_FLAG, "", "\u200D", "a\u200D", "\u200D\u{1F600}"];
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let n = 0; n < 400; n++) {
      let t = "";
      for (let k = 0, len = 1 + Math.floor(rnd() * 7); k < len; k++) t += PIECES[Math.floor(rnd() * PIECES.length)];
      out.push(t);
    }
    return out;
  }

  it("the loop twins agree with the regex path on every case", () => {
    for (const t of corpus()) {
      // The regex path is hasControlOrBidiChars / stripControlAndBidiChars in this engine; compare the joiner part only.
      const viaRegex = stripControlAndBidiChars(t);
      const viaLoop = [...stripIsolatedZwjByLoop(t)].filter((c) => !OTHER_HIDDEN.has(c)).join("");
      expect(viaLoop, JSON.stringify(t)).toBe(viaRegex);
      expect(hasIsolatedZwjByLoop(t) || hasControlOrBidiChars(t.replace(/\u200D/g, "")), JSON.stringify(t)).toBe(hasControlOrBidiChars(t));
    }
  });

  describe("an engine that cannot parse a lookbehind", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.resetModules();
    });

    it("still loads text.ts and gives the same answers", async () => {
      const Real = RegExp;
      class NoLookbehind extends Real {
        constructor(pattern: string | RegExp, flags?: string) {
          if (typeof pattern === "string" && pattern.includes("(?<")) throw new SyntaxError("Invalid regular expression: invalid group specifier name");
          super(pattern, flags);
        }
      }
      const reference = corpus().map((t) => [hasControlOrBidiChars(t), stripControlAndBidiChars(t)] as const);
      vi.resetModules();
      vi.stubGlobal("RegExp", NoLookbehind);
      const fallback = await import("../text");
      vi.unstubAllGlobals();
      corpus().forEach((t, i) => {
        expect(fallback.hasControlOrBidiChars(t), JSON.stringify(t)).toBe(reference[i]![0]);
        expect(fallback.stripControlAndBidiChars(t), JSON.stringify(t)).toBe(reference[i]![1]);
      });
    });
  });
});
