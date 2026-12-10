/**
 * Ownership: Fixtures for the task fallback grammar (`DONE:`, `HANDOFF:`), including lines that must not parse.
 */

import { describe, expect, it } from "vitest";
import { taskFallbackTurn, taskParseFallback, taskTurnInputSchema } from "../index";

const ids = { taskId: "task1", ticketId: "t1", idempotencyKey: "m1" };

describe("tasks: fallback grammar", () => {
  it.each([
    ["DONE: 2", [2], null],
    ["DONE:2", [2], null],
    ["DONE:   12   ", [12], null],
    ["DONE:\t3", [3], null],
    ["HANDOFF: @instinct step 3", [], { to: "instinct", step: 3 }],
    ["HANDOFF: @Instinct step 3", [], { to: "instinct", step: 3 }],
    ["HANDOFF:@codex   step   1", [], { to: "codex", step: 1 }],
    ["Booked it.\r\nDONE: 2\r\nHANDOFF: @muse step 4\r\n", [2], { to: "muse", step: 4 }],
  ])("parses %j", (text, done, handoff) => {
    const p = taskParseFallback(text);
    expect(p.done).toEqual(done);
    expect(p.handoff).toEqual(handoff);
  });

  it.each([
    "done: 2",
    "Done: 2",
    "DONE 2",
    "DONE: two",
    "DONE: 2 and 3",
    "DONE: 2.",
    "DONE: 0",
    "DONE: 13",
    "DONE: 02",
    "DONE: -1",
    "DONE: \uff12",
    " DONE: 2",
    "> DONE: 2",
    "- DONE: 2",
    "**DONE: 2**",
    "`DONE: 2`",
    "I think DONE: 2",
    "DONE:\u200b2",
    "DONE:\u00a02",
    "DONE\u202e: 2",
    "DONE:\r2",
    "handoff: @instinct step 3",
    "HANDOFF: instinct step 3",
    "HANDOFF: @instinct",
    "HANDOFF: @instinct step",
    "HANDOFF: @instinct step 3 please",
    "HANDOFF: @instinct Step 3",
    "HANDOFF: @instinct steps 3",
    "HANDOFF: @instinct step 13",
    "HANDOFF: @everyone step 3",
    "HANDOFF: @owner step 3",
    "HANDOFF: @parley step 3",
    "HANDOFF: \uff20instinct step 3",
    "HANDOFF: @instinct\u200b step 3",
    "HANDOFF: @in-stinct step 3",
    "> HANDOFF: @instinct step 3",
    "Please HANDOFF: @instinct step 3",
  ])("does not parse %j", (line) => {
    const p = taskParseFallback(line);
    expect(p.done).toEqual([]);
    expect(p.handoff).toBeNull();
    expect(p.prose).toBe(line.trim());
    expect(taskFallbackTurn(p, ids)?.step_updates).toBeUndefined();
  });

  it("lines inside a code fence stay prose", () => {
    const text = "Here is what Muse wrote:\n```\nDONE: 2\nHANDOFF: @duet step 1\n```\nDONE: 3";
    const p = taskParseFallback(text);
    expect(p.done).toEqual([3]);
    expect(p.handoff).toBeNull();
    expect(p.prose).toContain("DONE: 2");
  });

  it("keeps one HANDOFF, at most four DONE lines, each step once; the rest stays prose", () => {
    const p = taskParseFallback("DONE: 1\nDONE: 1\nDONE: 2\nDONE: 3\nDONE: 4\nDONE: 5\nHANDOFF: @muse step 6\nHANDOFF: @duet step 7");
    expect(p.done).toEqual([1, 2, 3, 4]);
    expect(p.handoff).toEqual({ to: "muse", step: 6 });
    expect(p.prose).toBe("DONE: 5\nHANDOFF: @duet step 7");
  });

  it("becomes the same task_turn input an agent would send; ownership is left to the reducer", () => {
    const p = taskParseFallback("Hotel booked.\nDONE: 2\nHANDOFF: @instinct step 3");
    const input = taskFallbackTurn(p, ids);
    expect(input).toEqual({
      task_id: "task1",
      ticket_id: "t1",
      idempotency_key: "m1",
      message: "Hotel booked.",
      step_updates: [{ step_id: "s2", status: "done" }],
      handoff: { to: "instinct", step_id: "s3" },
    });
    expect(taskTurnInputSchema.safeParse(input).success).toBe(true);
    expect(taskFallbackTurn(taskParseFallback("   \n"), ids)).toBeNull();
  });
});
