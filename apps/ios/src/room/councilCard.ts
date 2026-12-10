// Ownership: The room card for a council (TM3/TW3), drawn from `tasks.card` alone: the round, what it is for, and how many are in, e.g.
// "Round 2 of 3 · critiques · 1 of 2 in". The three segments of its meter are the rounds. Nothing here reads the log, the thread or the page.
// The card's own `line` is not used while a council runs (the server writes "No steps yet." for a task with no board). A filed verdict and an
// ended council keep the existing result thumbnail and file row.
import { TASK_COPY } from "@parley/core";
import type { TaskCardView } from "../data/tasks/types";
import { formatClock } from "../lib/format";
import { councilBlock, councilCardLine } from "./councilWords";
import { cardPlan, leadSentence, nameOf, type CardPlan } from "./taskWords";

/**
 * A council's three-part meter, from the card's counts: the rounds before the current one are over (ink); the current one is open
 * (ink 3) while it runs, over once it closed for the owner's tap or everyone expected is in, and otherwise not done (a pause with nobody, or
 * a council stopped or expired mid-round). A filed or accepted verdict is all three.
 */
export function roundMeter(c: Pick<TaskCardView, "status">, k: NonNullable<TaskCardView["council"]>): ("done" | "doing" | "todo")[] {
  const current: "done" | "doing" | "todo" =
    c.status === "running" ? "doing" : k.waitingForRound || (k.expected > 0 && k.answered >= k.expected) ? "done" : "todo";
  return ([1, 2, 3] as const).map((p) => (p < k.phase ? "done" : p === k.phase ? current : "todo"));
}

export function councilCardPlan(c: TaskCardView, now: number, roomName?: string): CardPlan {
  const k = c.council;
  if (!k) return cardPlan(c, now, roomName);
  const turns = `${c.budget.turnsUsed} of ${c.budget.turnsMax} turns`;
  const members = (c.members ?? []).map((handle) => ({ handle }));
  const base = { title: c.title, members };
  if (c.status === "running") {
    const stalled = c.stalled ? nameOf(c.stalled.participant) : null;
    const line = councilCardLine(k);
    const [head, ...rest] = line.split(" · ");
    return {
      model: {
        ...base,
        state: stalled ? "stalled" : "running",
        meta: "Council",
        now: [{ b: head! }, ` · ${rest.join(" · ")}`],
        steps: roundMeter(c, k),
        footer: k.phaseEndsAt > now ? `${turns}, round ends ${formatClock(k.phaseEndsAt)}` : turns,
      },
      ...(stalled ? { links: [{ label: TASK_COPY.actions.pingName.replace("{name}", stalled), action: "ping" as const }] } : {}),
    };
  }
  if (c.status === "waiting_owner") {
    const block = councilBlock({ waitReason: c.waitReason, council: { phase: k.phase } });
    const next = k.waitingForRound ? `Round ${Math.min(k.phase + 1, 3)} is ready.` : (block?.title ?? c.line);
    return {
      model: {
        ...base,
        state: "waiting",
        meta: "Paused for you",
        now: k.waitingForRound ? leadSentence(next, `Round ${k.phase} closed with ${k.answered} of ${k.expected} in.`) : [{ b: next }],
        steps: roundMeter(c, k),
        footer: turns,
      },
      secondary: "stop",
      primary: "continue",
    };
  }
  // A verdict in review, an accepted or stopped council: the existing card, with the council's own meta in place of "0 of 0 steps".
  const plan = cardPlan(c, now, roomName);
  const meta = c.status === "review" ? "Verdict" : plan.model.meta.endsWith("steps") ? "Council" : plan.model.meta;
  return { ...plan, model: { ...plan.model, meta, steps: roundMeter(c, k), ...(c.status === "expired" ? { now: ["Ended at the deadline."] } : {}) } };
}
