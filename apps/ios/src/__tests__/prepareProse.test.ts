// Ownership: Agent prose reaches the native markdown view with every `<` escaped exactly once: `\<img>` must not become `\\<img>` (a real tag).
import { prepareProse } from "../lib/prepareProse";

/** CommonMark: a `<` is literal text when an odd number of backslashes precede it. */
const rawLt = (md: string): boolean => [...md.matchAll(/(\\*)</g)].some((m) => m[1]!.length % 2 === 0);

describe("prepareProse", () => {
  it.each([
    ["an already escaped tag", "see \\<img src=x onerror=alert(1)> here"],
    ["a literal backslash before a tag", "\\\\<b>bold</b>"],
    ["a video tag", "<video src=x></video>"],
    ["several in a row", "\\<h2>a</h2> and <b>b</b> and \\\\\\<i>"],
  ])("leaves no raw HTML for %s", (_n, input) => {
    expect(rawLt(prepareProse(input))).toBe(false);
  });
  it("keeps the exact text for the three cases", () => {
    expect(prepareProse("\\<img src=x>")).toBe("\\<img src=x>");
    expect(prepareProse("\\\\<b>")).toBe("\\\\\\<b>");
    expect(prepareProse("<video>")).toBe("\\<video>");
  });
  it("leaves inline code alone", () => {
    expect(prepareProse("use `\\<b>` here")).toContain("`\\<b>`");
  });
});
