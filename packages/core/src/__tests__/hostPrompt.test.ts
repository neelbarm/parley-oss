/**
 * Audit #10 and #11: Host prompts fit a character budget (each message clipped, oldest recent
 * messages dropped first) and carry the current New York date, weekday and time.
 */
import { describe, expect, it } from "vitest";
import {
  HOST_PROMPT_BUDGET_CHARS,
  HOST_PROMPT_MESSAGE_CHARS,
  clipForHostPrompt,
  describeNewYorkNow,
  fitToPromptBudget,
  formatNewYorkLocal,
} from "../index";

describe("audit #11 New York time in Host prompts", () => {
  it("describes now on the New York calendar", () => {
    expect(describeNewYorkNow(Date.parse("2026-12-08T15:00:00.000Z"))).toEqual({
      date: "2026-12-08",
      weekday: "Tuesday",
      time: "10:00",
      timezone: "America/New_York",
    });
    // 03:30 UTC on Dec 9 is still the evening of Tuesday Dec 8 in New York.
    expect(describeNewYorkNow(Date.parse("2026-12-09T03:30:00.000Z"))).toMatchObject({
      date: "2026-12-08",
      weekday: "Tuesday",
      time: "22:30",
    });
  });

  it("renders local times across both 2026 clock changes", () => {
    // Spring forward: 02:00 EST jumps to 03:00 EDT on Sunday 8 March.
    expect(formatNewYorkLocal(Date.parse("2026-03-08T06:59:00.000Z"))).toBe("2026-03-08 01:59");
    expect(formatNewYorkLocal(Date.parse("2026-03-08T07:00:00.000Z"))).toBe("2026-03-08 03:00");
    expect(describeNewYorkNow(Date.parse("2026-03-08T07:00:00.000Z")).weekday).toBe("Sunday");
    // Fall back: 01:30 happens twice on Sunday 1 November.
    expect(formatNewYorkLocal(Date.parse("2026-11-01T05:30:00.000Z"))).toBe("2026-11-01 01:30");
    expect(formatNewYorkLocal(Date.parse("2026-11-01T06:30:00.000Z"))).toBe("2026-11-01 01:30");
    expect(formatNewYorkLocal(Date.parse("2026-11-01T07:30:00.000Z"))).toBe("2026-11-01 02:30");
  });
});

describe("audit #10 Host prompt budget", () => {
  it("clips one message to the per-message cap and says so", () => {
    const long = "x".repeat(HOST_PROMPT_MESSAGE_CHARS + 500);
    const clipped = clipForHostPrompt(long, HOST_PROMPT_MESSAGE_CHARS);
    expect(clipped.truncated).toBe(true);
    expect(clipped.text.length).toBeLessThanOrEqual(HOST_PROMPT_MESSAGE_CHARS);
    expect(clipForHostPrompt("short", HOST_PROMPT_MESSAGE_CHARS)).toEqual({ text: "short", truncated: false });
  });

  it("drops the oldest items until the rendered prompt fits, keeping the newest", () => {
    const items = Array.from({ length: 120 }, (_, i) => ({ seq: i + 1, text: "y".repeat(1400) }));
    const render = (kept: readonly { seq: number; text: string }[], omitted: number) =>
      JSON.stringify({ omitted, recent: kept });
    const fit = fitToPromptBudget(items, render, HOST_PROMPT_BUDGET_CHARS);
    expect(fit.text.length).toBeLessThanOrEqual(HOST_PROMPT_BUDGET_CHARS);
    expect(fit.omitted).toBeGreaterThan(0);
    expect(fit.kept + fit.omitted).toBe(120);
    const parsed = JSON.parse(fit.text) as { omitted: number; recent: Array<{ seq: number }> };
    expect(parsed.recent.at(-1)!.seq).toBe(120);
    expect(parsed.recent[0]!.seq).toBe(fit.omitted + 1);
    // Dropping one fewer would not fit.
    expect(render(items.slice(fit.omitted - 1), fit.omitted - 1).length).toBeGreaterThan(HOST_PROMPT_BUDGET_CHARS);
  });

  it("keeps everything when it already fits", () => {
    const items = [{ text: "a" }, { text: "b" }];
    const fit = fitToPromptBudget(items, (kept) => JSON.stringify(kept), 1000);
    expect(fit).toMatchObject({ kept: 2, omitted: 0 });
  });
});
