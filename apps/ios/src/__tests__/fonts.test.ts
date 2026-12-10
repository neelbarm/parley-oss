// Ownership: font resolver — Inter at 400, 500, 600 and 700 for everything, JetBrains Mono at 400 and 500 for code only.
import { FONT_ASSETS, fontFamily } from "../theme/fonts";
import { type } from "../theme/theme";

describe("fonts", () => {
  it("resolves every text role to a bundled Inter cut, and code to JetBrains Mono", () => {
    for (const [name, style] of Object.entries(type)) {
      const family = String(style.fontFamily);
      expect(family).toMatch(name === "code" || name === "codeInline" ? /^JetBrainsMono_/ : /^Inter_/);
      expect(Object.keys(FONT_ASSETS)).toContain(family);
    }
  });

  it("maps weights to the four static cuts", () => {
    expect(fontFamily("sans", 400)).toBe("Inter_400Regular");
    expect(fontFamily("sans", 500)).toBe("Inter_500Medium");
    expect(fontFamily("sans", 600)).toBe("Inter_600SemiBold");
    expect(fontFamily("sans", 700)).toBe("Inter_700Bold");
    expect(fontFamily("mono", 500)).toBe("JetBrainsMono_500Medium");
  });
});
