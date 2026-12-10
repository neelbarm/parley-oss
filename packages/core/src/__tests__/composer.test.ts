/**
 * Ownership: Unit tests for composer helpers (mention query, completion, slash commands, send gating).
 */

import { describe, expect, it } from "vitest";
import {
  applyMentionCompletion,
  filterMentionCandidates,
  getActiveMentionQuery,
  getComposerSendState,
  parseSlashCommand,
  slashCommandToMessageText,
} from "../composer";

describe("getActiveMentionQuery", () => {
  it("opens at a bare @ and tracks the typed prefix", () => {
    expect(getActiveMentionQuery("@", 1)).toEqual({ start: 0, end: 1, query: "" });
    expect(getActiveMentionQuery("hi @Du", 6)).toEqual({ start: 3, end: 6, query: "du" });
  });
  it("ignores emails and closes after whitespace", () => {
    expect(getActiveMentionQuery("a@muse", 6)).toBeNull();
    expect(getActiveMentionQuery("@duet hi", 8)).toBeNull();
  });
  it("supports the fullwidth at sign", () => {
    expect(getActiveMentionQuery("＠m", 2)?.query).toBe("m");
  });
});

describe("filterMentionCandidates", () => {
  it("lists all five participants plus everyone in fixed order", () => {
    expect(filterMentionCandidates("").map((c) => c.handle)).toEqual([
      "duet",
      "muse",
      "instinct",
      "dots",
      "host",
      "everyone",
    ]);
  });
  it("filters by prefix and carries live mode and Maker hint", () => {
    const out = filterMentionCandidates("d", [{ handle: "dots", mode: "paste", paused: true }]);
    expect(out.map((c) => c.handle)).toEqual(["duet", "dots"]);
    expect(out[1]).toMatchObject({ mode: "paste", paused: true });
    expect(filterMentionCandidates("ho")[0]?.roleHint).toBe("Maker");
  });
});

describe("applyMentionCompletion", () => {
  it("replaces the query with the display handle and a trailing space", () => {
    const text = "ask @mu about it";
    const active = getActiveMentionQuery(text, 7)!;
    expect(applyMentionCompletion(text, active, "muse")).toEqual({
      text: "ask @Muse about it",
      caret: 10,
    });
  });
});

describe("slash commands", () => {
  it("parses /make recipes and /ask", () => {
    expect(parseSlashCommand("/make decision memo")).toEqual({
      kind: "make",
      recipe: "decision_memo",
      argument: "decision memo",
    });
    expect(parseSlashCommand("/make")).toEqual({ kind: "make", recipe: null, argument: "" });
    expect(parseSlashCommand("/ask keep Time Machine?")).toEqual({
      kind: "ask",
      argument: "keep Time Machine?",
    });
    expect(parseSlashCommand("hello /make")).toBeNull();
  });
  it("turns /ask into an @everyone message", () => {
    expect(slashCommandToMessageText({ kind: "ask", argument: "Which NAS?" })).toBe(
      "@everyone Which NAS?",
    );
  });
});

describe("getComposerSendState", () => {
  it("blocks blank and over-long text", () => {
    expect(getComposerSendState("   ").canSend).toBe(false);
    expect(getComposerSendState(" hi ").trimmed).toBe("hi");
    expect(getComposerSendState("x".repeat(4001)).overLimitBy).toBe(1);
  });
});
