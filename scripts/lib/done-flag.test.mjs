// Ownership: FINISH tests for `pnpm task:live --done "a|b|c"` (scripts/lib/done-flag.mjs): the finish line is split on "|",
// trimmed, blanks dropped, and the flag is taken out of the positional arguments wherever it sits.
import { describe, expect, it } from "vitest";
import { takeDoneFlag } from "./done-flag.mjs";

describe("task:live --done", () => {
  it("splits on |, trims, drops blanks, and removes the flag from the arguments", () => {
    expect(takeDoneFlag(["main", "Lisbon", "Plan it.", "muse", "--done", " Under 1,000 | Flights both ways ||", "duet"])).toEqual({
      args: ["main", "Lisbon", "Plan it.", "muse", "duet"],
      doneWhen: ["Under 1,000", "Flights both ways"],
    });
  });

  it("takes --done=… too", () => {
    expect(takeDoneFlag(["--done=a|b", "main"])).toEqual({ args: ["main"], doneWhen: ["a", "b"] });
  });

  it("sends no finish line when the flag is absent or empty", () => {
    expect(takeDoneFlag(["main", "x"])).toEqual({ args: ["main", "x"], doneWhen: undefined });
    expect(takeDoneFlag(["main", "--done", " | "])).toEqual({ args: ["main"], doneWhen: undefined });
  });

  it("refuses --done with no value, and more than 5 lines", () => {
    expect(() => takeDoneFlag(["main", "--done"])).toThrow(/--done/);
    expect(() => takeDoneFlag(["--done", "a|b|c|d|e|f"])).toThrow(/at most 5/);
  });
});
