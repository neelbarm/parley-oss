// Ownership: WEB13 — every refusal of an ask's close, basis and verdict calls (and an aside) in plain words, from the code alone.
import { ASK_FALLBACK, askRefusalWords, refusalCodeOf } from "../room/blindWords";

describe("askRefusalWords", () => {
  const codes = ["ASK_SEALED", "NOT_ENOUGH_ANSWERS", "NOT_A_MEMBER", "NOT_CONNECTED", "CANNOT_POST", "NOT_FOUND", "BAD_BASIS", "ASIDE_REFUSED"] as const;
  it.each(codes)("%s has its own plain sentence", (code) => {
    const words = askRefusalWords(code, "Muse");
    expect(words).not.toBe(ASK_FALLBACK);
    expect(words).not.toMatch(/[A-Z_]{6,}/); // never the code itself
    expect(words).not.toMatch(/chat:post|artifacts:write|@|\bparticipant\b/);
  });
  it("names the agent where it matters, and nothing else changes", () => {
    expect(askRefusalWords("NOT_A_MEMBER", "Dots")).toContain("Dots");
    expect(askRefusalWords("NOT_CONNECTED", "Dots")).toContain("Dots");
    expect(askRefusalWords("CANNOT_POST", "Dots")).toContain("Dots");
  });
  it("an unknown code is the calm fallback", () => {
    expect(askRefusalWords("SOMETHING_NEW")).toBe(ASK_FALLBACK);
    expect(askRefusalWords(null)).toBe(ASK_FALLBACK);
  });
  it("reads only the code of a refusal, never its message", () => {
    expect(refusalCodeOf({ data: { code: "ASK_SEALED", message: "leaks chat:post" } })).toBe("ASK_SEALED");
    expect(refusalCodeOf(new Error("x"))).toBeNull();
    expect(refusalCodeOf({ data: "plain" })).toBeNull();
  });
});
