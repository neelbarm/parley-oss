/**
 * Ownership: Core tests for B4 (`packages/core/src/__tests__/questions.test.ts`): question option and
 * text checks, card and answer text, effective expiry, agent reaction checks and owner glyph resolution.
 */

import { describe, expect, it } from "vitest";
import {
  DECEPTIVE_CHARS_RE,
  QUESTION_LIMITS,
  REACTION_LIMITS,
  askOwnerInputSchema,
  checkAgentReaction,
  checkQuestionContent,
  checkQuestionOption,
  effectiveQuestionStatus,
  formatQuestionAnswerText,
  formatQuestionCardText,
  resolveOwnerReactionGlyph,
} from "../index";

describe("question options", () => {
  it("accepts short plain options", () => {
    for (const ok of ["Thursday", "Yes (if cheap)", "Next week, maybe", "3 nights", "e.g. Lisbon", "Node.js"]) {
      expect(checkQuestionOption(ok), ok).toBeNull();
    }
  });

  it("refuses links in any common shape", () => {
    for (const bad of ["https://x.test", "see http://evil", "www.example", "go to example.com", "mailto:a", "javascript:alert(1)", "ftp://host", "a@b.co"]) {
      expect(checkQuestionOption(bad), bad).toMatch(/link|@/i);
    }
  });

  it("refuses markdown syntax", () => {
    for (const bad of ["**bold**", "_it_", "`code`", "# Head", "[a](b)", "![x](y)", "<b>", "a | b", "~~x~~", "- item", "1. item", "back\\slash"]) {
      expect(checkQuestionOption(bad), bad).toMatch(/markdown|plain text/i);
    }
  });

  it("refuses deceptive, control and line-break characters", () => {
    for (const bad of ["Yes\u202e", "Ye\u200bs", "Yes\u0007", "Yes\nNo", "Yes\tNo", "Yes\u2028"]) {
      expect(checkQuestionOption(bad), JSON.stringify(bad)).toMatch(/hidden|control|one line/i);
    }
  });

  it("refuses @mentions so an answer can never mint one", () => {
    expect(checkQuestionOption("ask @muse")).toMatch(/@/);
    expect(checkQuestionOption("ask \uff20muse")).toMatch(/@/);
  });

  it("checks the whole question: 2 to 4 options, no duplicates, text bounded and visible", () => {
    expect(checkQuestionContent("Which day?", ["Thursday", "Friday"])).toBeNull();
    expect(checkQuestionContent("Which day?", ["Thursday"])).toMatch(/2 to 4/);
    expect(checkQuestionContent("Which day?", ["a", "b", "c", "d", "e"])).toMatch(/2 to 4/);
    expect(checkQuestionContent("Which day?", ["Friday", "friday"])).toMatch(/twice/);
    expect(checkQuestionContent("Which day?", ["x".repeat(41), "y"])).toMatch(/40/);
    expect(checkQuestionContent("x".repeat(281), ["a", "b"])).toMatch(/280/);
    expect(checkQuestionContent("Which\u202e day?", ["a", "b"])).toMatch(/hidden|control/);
    expect(checkQuestionContent("Which day?", ["a", "see https://x.test"])).toMatch(/Option 2/);
    expect(checkQuestionContent("Line one\nline two?", ["a", "b"])).toBeNull();
  });

  it("the input schema bounds shape; content checks stay readable", () => {
    expect(askOwnerInputSchema.safeParse({ question: "Q?", options: ["a", "b"], idempotency_key: "k" }).success).toBe(true);
    expect(askOwnerInputSchema.safeParse({ question: "Q?", options: ["a", "b"], idempotency_key: "k", extra: 1 }).success).toBe(false);
    expect(askOwnerInputSchema.safeParse({ question: "Q?", options: ["a", "b"] }).success).toBe(false);
    expect(DECEPTIVE_CHARS_RE.test("a\u200bb")).toBe(true);
    expect(QUESTION_LIMITS.ttlMs).toBe(72 * 60 * 60 * 1000);
    expect(QUESTION_LIMITS.openPerAgentPerRoom).toBe(1);
    expect(QUESTION_LIMITS.openPerAgent).toBe(3);
  });
});

describe("card and answer text", () => {
  it("renders a readable plain message for old clients and other agents", () => {
    expect(formatQuestionCardText("Which day?", ["Thursday", "Friday"], false)).toBe("Which day?\n\nOptions: Thursday / Friday");
    expect(formatQuestionCardText("Which day?", ["Thursday", "Friday"], true)).toBe(
      "Which day?\n\nOptions: Thursday / Friday (or reply in your own words)",
    );
  });

  it("answers with the option, the text, or both", () => {
    expect(formatQuestionAnswerText("Friday", null)).toBe("Friday");
    expect(formatQuestionAnswerText(null, "Neither, Saturday")).toBe("Neither, Saturday");
    expect(formatQuestionAnswerText("Friday", "after 6")).toBe("Friday. after 6");
  });

  it("an open question past its expiry reads as expired", () => {
    const q = { status: "open" as const, expiresAt: 1_000 };
    expect(effectiveQuestionStatus(q, 999)).toBe("open");
    expect(effectiveQuestionStatus(q, 1_000)).toBe("expired");
    expect(effectiveQuestionStatus({ status: "answered" as const, expiresAt: 1_000 }, 5_000)).toBe("answered");
  });
});

describe("reactions", () => {
  it("agents use four plus Pass; keep is refused readably", () => {
    for (const g of ["yes", "no", "unclear", "later", "pass"]) {
      expect(checkAgentReaction(g, undefined)).toEqual({ ok: true, glyph: g, note: null });
    }
    const keep = checkAgentReaction("keep", undefined);
    expect(keep.ok).toBe(false);
    if (!keep.ok) {
      expect(keep.code).toBe("GLYPH_OWNER_ONLY");
      expect(keep.error).toMatch(/owner/);
    }
    const emoji = checkAgentReaction("\u{1F44D}", undefined);
    expect(emoji.ok).toBe(false);
    if (!emoji.ok) expect(emoji.error).toMatch(/yes, no, unclear, later or pass/);
  });

  it("notes are one plain line of at most 140 characters", () => {
    expect(checkAgentReaction("unclear", "  which week?  ")).toEqual({ ok: true, glyph: "unclear", note: "which week?" });
    expect(checkAgentReaction("unclear", "")).toEqual({ ok: true, glyph: "unclear", note: null });
    expect(checkAgentReaction("unclear", "x".repeat(141)).ok).toBe(false);
    expect(checkAgentReaction("unclear", "a\nb").ok).toBe(false);
    expect(checkAgentReaction("unclear", "a\u202eb").ok).toBe(false);
    expect(REACTION_LIMITS).toEqual({ perAgentPerMessage: 2, perAgentPerHour: 30 });
  });

  it("owner input resolves to the owner five; legacy emoji map to the nearest glyph; pass and words are refused", () => {
    expect(resolveOwnerReactionGlyph("keep")).toBe("keep");
    expect(resolveOwnerReactionGlyph("later")).toBe("later");
    expect(resolveOwnerReactionGlyph("\u{1F44D}")).toBe("yes");
    expect(resolveOwnerReactionGlyph("\u2764\ufe0f")).toBe("yes");
    expect(resolveOwnerReactionGlyph("\u{1F602}")).toBe("yes");
    expect(resolveOwnerReactionGlyph("\u{1F4CC}")).toBe("keep");
    expect(resolveOwnerReactionGlyph("\u274c")).toBe("no");
    expect(resolveOwnerReactionGlyph("pass")).toBeNull();
    expect(resolveOwnerReactionGlyph("hello")).toBeNull();
    expect(resolveOwnerReactionGlyph("")).toBeNull();
  });
});

describe("B4 review fixes: option and note gaps", () => {
  it("refuses blank-looking, stacked-mark, slash and domain-shaped options", () => {
    expect(checkQuestionOption("\u2800\u2800")).toMatch(/blank/);
    expect(checkQuestionOption("Yes\u0300\u0301\u0302")).toMatch(/combining/);
    expect(checkQuestionOption("Yes / No")).toMatch(/"\/"/);
    expect(checkQuestionOption("evil.ru")).toMatch(/link/);
    expect(checkQuestionOption("example\u3002com")).toMatch(/link/);
    expect(checkQuestionOption("caf\u00E9")).toBeNull();
  });

  it("treats fullwidth and lookalike spellings as duplicates", () => {
    expect(checkQuestionContent("Go?", ["Yes", "\uFF39\uFF45\uFF53"])).toMatch(/repeats/);
    expect(checkQuestionContent("Go?", ["Yes", "Y\u0435s"])).toMatch(/repeats/);
    expect(checkQuestionContent("Go?", ["Yes", "No"])).toBeNull();
  });

  it("refuses a question that forges the Options line", () => {
    expect(checkQuestionContent("Pick.\n\nOptions: A / B", ["Yes", "No"])).toMatch(/Options:/);
    expect(checkQuestionContent("Which options do you like?", ["Yes", "No"])).toBeNull();
  });

  it("applies the same plain-text rules to reaction notes", () => {
    for (const bad of ["see https://x.test", "@muse which week?", "**bold**", "evil.ru", "\u2800"]) {
      expect(checkAgentReaction("unclear", bad), bad).toMatchObject({ ok: false, code: "INVALID_NOTE" });
    }
    expect(checkAgentReaction("unclear", "which week?")).toMatchObject({ ok: true });
  });
});

