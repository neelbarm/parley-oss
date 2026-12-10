/**
 * Ownership: Core tests for B6 Needs you (`packages/core/src/__tests__/needs.test.ts`): the order
 * (connection approvals, other approvals, the oldest-first middle, flags last) and the plain
 * sentences.
 */

import { describe, expect, it } from "vitest";
import {
  actionSentence,
  compareNeeds,
  connectionCallSentence,
  flagSentence,
  looseSentence,
  needsPlain,
  proposalSentence,
  questionSentence,
  suggestionSentence,
  type NeedsKind,
} from "../index";

const row = (kind: NeedsKind, createdAt: number, sentence = kind) => ({ kind, createdAt, sentence });

describe("compareNeeds", () => {
  it("puts connection approvals first, other approvals second, flags last, the rest oldest first", () => {
    const rows = [
      row("flag", 1),
      row("proposal", 30),
      row("suggestion", 10),
      row("action", 999),
      row("question", 20),
      row("loose", 5),
      row("connection_call", 1000),
      row("connection_call", 900),
    ];
    const sorted = [...rows].sort(compareNeeds).map((r) => `${r.kind}:${r.createdAt}`);
    expect(sorted).toEqual([
      "connection_call:900",
      "connection_call:1000",
      "action:999",
      "loose:5",
      "suggestion:10",
      "question:20",
      "proposal:30",
      "flag:1",
    ]);
  });

  it("is stable for equal times", () => {
    const a = row("question", 5, "A");
    const b = row("suggestion", 5, "B");
    expect([b, a].sort(compareNeeds)).toEqual([a, b]);
  });
});

describe("sentences", () => {
  it("name the agent and say one plain thing", () => {
    expect(connectionCallSentence("duet", "create_event", "Google Calendar")).toBe("Duet wants to run create_event on Google Calendar.");
    expect(actionSentence("ping_agent", "host", ["dots"])).toBe("Host wants to ping Dots.");
    expect(actionSentence("ask_everyone", "host", [])).toBe("Host wants to ask everyone.");
    expect(actionSentence("post_as_owner", "host", [])).toBe("Host wants to post as you.");
    expect(actionSentence("ping_agent", "owner", ["duet"])).toBe("You want to ping Duet.");
    expect(questionSentence("instinct", "Hold the rooms?")).toBe("Instinct asks: Hold the rooms?");
    expect(suggestionSentence("muse", "todo", "renew the passport")).toBe("Muse suggests a to-do: renew the passport");
    expect(proposalSentence("duet", "Lisbon plan")).toBe("Duet suggests changes to Lisbon plan.");
    expect(looseSentence(1, "March trip")).toBe("1 loose thought on March trip.");
    expect(looseSentence(2, "March trip")).toBe("2 loose thoughts on March trip.");
    expect(flagSentence("stale", "muse", null)).toBe("Muse hasn't checked in lately.");
    expect(flagSentence("refusals", "duet", 3)).toBe("Duet was turned away 3 times in a row.");
  });

  it("agent words become one clipped plain line with no hidden characters", () => {
    expect(needsPlain("a‮ b\n\nc")).toBe("a b c");
    const long = needsPlain("x".repeat(500), 40);
    expect(long.length).toBe(40);
    expect(long.endsWith("…")).toBe(true);
  });
});
