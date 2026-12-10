/**
 * Ownership: Regression tests for the TB2 Opus review that need a core change (S5). Each failed
 * before its fix.
 */

import { describe, expect, it } from "vitest";
import { taskOwnerExtend } from "../index";
import { TaskSim, members } from "./taskFixtures";

describe("TB2 review S5: Give more time while a result waits in review", () => {
  it("Extend deadline works in review, and keeps the task in review; turns and writes still need an active task", () => {
    const sim = new TaskSim({ members: members("muse", "duet") }).start();
    sim.turn("muse", { message: "done", result: { content: "Plan" } });
    expect(sim.state.status).toBe("review");
    const before = sim.state.deadlineAt;
    const r = taskOwnerExtend(sim.state, "deadline", sim.open(), sim.daily, sim.flags);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.state.status).toBe("review");
      expect(r.state.deadlineAt).toBeGreaterThan(before);
      expect(r.newTickets).toHaveLength(0);
    }
    for (const kind of ["turns", "writes"] as const) {
      const other = taskOwnerExtend(sim.state, kind, sim.open(), sim.daily, sim.flags);
      expect(other.ok ? "ok" : other.code).toBe("NOT_ACTIVE");
    }
  });
});
