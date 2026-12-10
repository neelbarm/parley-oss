/**
 * Ownership: Property tests for the task reducers (seeded, no fast-check): random sequences of valid,
 * invalid and hostile turns interleaved with the owner's actions keep every budget, cap and ownership rule.
 */

import { describe, expect, it } from "vitest";
import {
  TASK_LIMITS,
  taskOwnerContinue,
  taskOwnerEditBoard,
  taskOwnerExtend,
  taskOwnerHandTo,
  taskOwnerRevise,
  taskTurnInputSchema,
  taskBuildBrief,
  taskBriefCoreBytes,
  TASK_RETRY_LATER_CODES,
  taskAgentCap,
  taskExpire,
  taskOwnerStop,
  taskCouncilClose,
  type TaskCouncilText,
  type TaskState,
  type TaskStep,
  type TaskTurnInput,
} from "../index";
import { int, pick, rng } from "./liveFixtures";
import { TaskSim } from "./taskFixtures";

const POOL = ["claude", "codex", "gemini", "muse", "duet", "instinct"] as const;
const OUTSIDERS = ["dots", "host", "owner", "everyone", "stranger"] as const;
const WORDS = ["flights", "hotel", "budget", "museum", "dinner", "train", "route", "costs"];
const HOSTILE_KEYS = ["members", "lead", "goal", "budget", "deadlineAt", "deadline_at", "type", "turnsMax", "status", "owner"];

function phrase(r: () => number): string {
  const s = Array.from({ length: int(r, 1, 5) }, () => pick(r, WORDS)).join(" ");
  if (r() < 0.05) return `${s}\u200b`;
  if (r() < 0.03) return "   ";
  return s;
}

function randomBody(r: () => number, sim: TaskSim, actor: string): Record<string, unknown> {
  const handles = sim.state.members.map((m) => m.participant);
  const anyone = () => (r() < 0.8 ? pick(r, handles) : pick(r, OUTSIDERS));
  const stepIds = Array.from({ length: 14 }, (_, i) => `s${i + 1}`);
  const body: Record<string, unknown> = {};
  if (r() < 0.75) body.message = r() < 0.15 ? `${phrase(r)} @${anyone()}` : `${phrase(r)} ${int(r, 0, 9)}`;
  if (r() < 0.2) body.claim_step_id = pick(r, stepIds);
  if (r() < 0.35) {
    body.step_updates = Array.from({ length: int(r, 1, 3) }, () => {
      const u: Record<string, unknown> = { step_id: pick(r, stepIds) };
      if (r() < 0.8) u.status = pick(r, ["todo", "doing", "blocked", "done", "done", "skipped"]);
      if (r() < 0.4) u.note = phrase(r);
      return u;
    });
  }
  if (r() < 0.25) body.add_steps = Array.from({ length: int(r, 1, 7) }, () => (r() < 0.5 ? { text: phrase(r) } : { text: phrase(r), owner: anyone() }));
  if (r() < 0.45) {
    const h: Record<string, unknown> = { to: r() < 0.1 ? actor : anyone() };
    if (r() < 0.5) h.step_id = pick(r, stepIds);
    if (r() < 0.3) h.note = phrase(r);
    body.handoff = h;
  }
  if (r() < 0.12) body.artifact = { title: phrase(r), kind: "markdown", content: phrase(r) };
  if (r() < 0.06) body.edit_artifact = { artifact_id: r() < 0.5 ? "a1" : "nope", base_version: 1, ops: [{ op: "remove", id: "n1" }] };
  if (r() < 0.05) body.result = { content: phrase(r) };
  if (r() < 0.05) return { pass: true };
  if (r() < 0.08) body[pick(r, HOSTILE_KEYS)] = pick(r, [60, "codex", "new goal", { turnsMax: 60 }, "done"]);
  return body;
}

let uniq = 0;
/** A turn shaped the way a cooperative agent would send it (mostly valid), so chains run long enough to hit caps. */
function plausibleBody(r: () => number, sim: TaskSim, actor: string): Record<string, unknown> {
  const others = sim.state.members.map((m) => m.participant).filter((p) => p !== actor);
  const mine = sim.state.steps.filter((s) => s.owner === actor && s.status !== "done" && s.status !== "skipped");
  const free = sim.state.steps.filter((s) => s.owner === null && s.status !== "done" && s.status !== "skipped");
  uniq += 1;
  const body: Record<string, unknown> = { message: `note ${uniq}` };
  if (free.length > 0 && r() < 0.3) body.claim_step_id = pick(r, free).id;
  if (mine.length > 0 && r() < 0.5) body.step_updates = [{ step_id: pick(r, mine).id, status: pick(r, ["doing", "done", "done"]) }];
  if (sim.state.steps.length < 10 && r() < 0.2) body.add_steps = [{ text: `task ${uniq}` }];
  if (r() < 0.15 && sim.state.budget.writesUsed < sim.state.budget.writesMax) body.artifact = { title: `table ${uniq}`, kind: "csv", content: "a,b" };
  if (r() < 0.75) {
    const to = pick(r, others);
    body.handoff = r() < 0.5 || mine.length === 0 ? { to } : { to, step_id: pick(r, mine).id };
  } else if (r() < 0.5) {
    body.message = `note ${uniq} for @${pick(r, others)}`;
  }
  if (actor === sim.state.lead && r() < 0.03) return { message: `final ${uniq}`, result: { content: "the plan" } };
  return body;
}

/** What an agent turn may never touch. */
function protectedView(s: TaskState): unknown {
  return {
    members: s.members,
    lead: s.lead,
    goal: s.goal,
    title: s.title,
    type: s.type,
    deadlineAt: s.deadlineAt,
    turnsMax: s.budget.turnsMax,
    writesMax: s.budget.writesMax,
    perAgentMax: s.budget.perAgentMax,
    checkpointEvery: s.checkpointEvery,
  };
}

function checkStepRules(before: TaskStep[], after: TaskStep[], actor: string): void {
  expect(after.length).toBeGreaterThanOrEqual(before.length);
  for (const b of before) {
    const a = after.find((x) => x.id === b.id)!;
    expect(a, `step ${b.id} deleted`).toBeDefined();
    // Text is never reworded by an agent; a done step is never reopened.
    expect(a.text).toBe(b.text);
    if (b.status === "done") expect(a.status).toBe("done");
    if (b.status === "skipped") expect(a.status).toBe("skipped");
    // Another member's (or the owner's) step: only ever marked blocked, with the note that says why.
    if (b.owner !== null && b.owner !== actor) {
      expect(a.owner, `owner of ${b.id}`).toBe(b.owner);
      if (a.status !== b.status) expect(a.status).toBe("blocked");
      if (a.note !== b.note) {
        expect(a.status).toBe("blocked");
        expect(a.noteBy).toBe(actor);
      }
    }
    if (a.status === "done" && b.status !== "done") expect(b.owner === actor || (b.owner === null && a.owner === actor)).toBe(true);
  }
}

function checkInvariants(sim: TaskSim): void {
  const s = sim.state;
  expect(s.budget.turnsUsed).toBeLessThanOrEqual(s.budget.turnsMax);
  expect(s.budget.writesUsed).toBeLessThanOrEqual(s.budget.writesMax);
  expect(s.budget.turnsMax).toBeLessThanOrEqual(TASK_LIMITS.turnsCeiling);
  expect(s.budget.writesMax).toBeLessThanOrEqual(TASK_LIMITS.writesCeiling);
  expect(s.steps.length).toBeLessThanOrEqual(TASK_LIMITS.stepsMax);
  expect(s.attachedArtifactIds.length).toBeLessThanOrEqual(TASK_LIMITS.attachedMax);
  for (const v of Object.values(s.pairCounts)) expect(v).toBeLessThanOrEqual(TASK_LIMITS.pairPerDirection);
  for (const [p, v] of Object.entries(s.agentTurns)) expect(v).toBeLessThanOrEqual(taskAgentCap(s, p));
  // Review S2: a running task always has someone holding a ticket.
  if (s.status === "running") expect(sim.open().length, "running with nobody holding a ticket").toBeGreaterThan(0);
  if (s.type === "work" && s.checkpointEvery !== null) expect(s.agentTurnsSinceOwner).toBeLessThanOrEqual(s.checkpointEvery);
  // One open ticket per member per task.
  const holders = sim.open().map((t) => t.participant);
  expect(new Set(holders).size).toBe(holders.length);
  s.steps.forEach((st, i) => expect(st.id).toBe(`s${i + 1}`));
}

describe("tasks: property tests", () => {
  it("any sequence of turns and owner actions keeps budgets, caps and ownership", () => {
    let applied = 0;
    let dropped = 0;
    let refused = 0;
    let schemaRefused = 0;
    let ownerActs = 0;
    const dropReasons = new Set<string>();
    let briefs = 0;
    for (let seed = 1; seed <= 250; seed += 1) {
      const r = rng(seed);
      const n = int(r, 2, 5);
      const handles = [...POOL].sort(() => r() - 0.5).slice(0, n);
      const sim = new TaskSim({
        members: handles.map((participant) => ({ participant })),
        turnsMax: int(r, TASK_LIMITS.turnsMin, TASK_LIMITS.turnsCeiling),
        writesMax: int(r, TASK_LIMITS.writesMin, TASK_LIMITS.writesCeiling),
        checkpointEvery: r() < 0.2 ? null : int(r, TASK_LIMITS.checkpointMin, TASK_LIMITS.checkpointMax),
        steps: Array.from({ length: int(r, 0, 6) }, (_, k) => (r() < 0.6 ? { text: `OWNER step ${k}`, owner: pick(r, handles) } : { text: `OWNER open ${k}` })),
      }).start();
      sim.state = { ...sim.state, attachedArtifactIds: ["a1"] };
      if (r() < 0.3) sim.daily = { total: int(r, 80, 119), byAgent: {} };
      for (let i = 0; i < 90; i += 1) {
        const roll = r();
        if (roll < 0.15) {
          ownerActs += 1;
          const act = int(r, 0, 12);
          const anyStep = () => `s${int(r, 1, Math.max(1, sim.state.steps.length))}`;
          const note = r() < 0.5 ? `OWNER note ${i}` : undefined;
          const before = sim.state;
          if (act === 0) sim.owner(taskOwnerContinue(sim.state, sim.open(), sim.daily, sim.flags, sim.now, null));
          else if (act === 1) sim.owner(taskOwnerExtend(sim.state, pick(r, ["turns", "writes", "deadline"] as const), sim.open(), sim.daily, sim.flags));
          else if (act === 2) sim.owner(taskOwnerHandTo(sim.state, pick(r, handles), sim.open(), sim.flags, sim.now, r() < 0.5 && sim.state.steps.length > 0 ? anyStep() : undefined, note));
          else if (act === 3) sim.owner(taskOwnerEditBoard(sim.state, [{ op: "add", text: `OWNER add ${i}`, ...(r() < 0.3 ? { owner: "owner" } : {}) }], sim.now));
          else if (act === 4) sim.owner(taskOwnerRevise(sim.state, sim.open(), "wrap_up", note));
          else if (act === 5) sim.owner(taskOwnerEditBoard(sim.state, [{ op: "assign", stepId: anyStep(), owner: pick(r, ["owner", null, ...handles]) }], sim.now));
          else if (act === 6) sim.owner(taskOwnerEditBoard(sim.state, [{ op: "tick", stepId: anyStep() }], sim.now));
          else if (act === 7) sim.owner(taskOwnerEditBoard(sim.state, [{ op: "skip", stepId: anyStep() }], sim.now));
          else if (act === 8) sim.owner(taskOwnerEditBoard(sim.state, [{ op: "reword", stepId: anyStep(), text: `OWNER reword ${i}` }], sim.now));
          else if (act === 9) sim.owner(taskOwnerEditBoard(sim.state, [{ op: "note", stepId: anyStep(), note: `OWNER note ${i}` }], sim.now));
          else if (act === 10) sim.owner(taskOwnerRevise(sim.state, sim.open(), "send_back", note));
          else if (act === 11 && r() < 0.15) sim.owner(taskOwnerStop(sim.state, sim.open()));
          else if (act === 12 && r() < 0.3) {
            // A long clock jump past the deadline: every turn is refused until the owner expires it.
            sim.now = sim.state.deadlineAt + int(r, 0, 3_600_000);
            sim.owner(taskExpire(sim.state, sim.open(), sim.now));
            expect(["expired", "done", "stopped", "draft", "review"]).toContain(sim.state.status);
          }
          // Review B1: resuming a held hand-off never moves a step away from the owner or a third member.
          if (act === 0 || act === 1) {
            for (const b of before.steps) {
              const a = sim.state.steps.find((x) => x.id === b.id)!;
              if (a.owner !== b.owner) {
                expect(before.held?.stepId).toBe(b.id);
                expect(b.owner === before.held?.from || b.owner === null).toBe(true);
              }
            }
          }
          checkInvariants(sim);
          continue;
        }
        const holders = sim.open().map((t) => t.participant);
        const actor = holders.length > 0 && r() < 0.85 ? pick(r, holders) : pick(r, handles);
        const raw = { task_id: "task1", ticket_id: sim.ticketOf(actor)?.id ?? "none", idempotency_key: `k${seed}.${i}`, ...(r() < 0.5 ? plausibleBody(r, sim, actor) : randomBody(r, sim, actor)) };
        const parsed = taskTurnInputSchema.safeParse(raw);
        if (!parsed.success) {
          schemaRefused += 1;
          for (const k of HOSTILE_KEYS) if (k in raw) expect(parsed.success).toBe(false);
          continue;
        }
        const { task_id: _t, ticket_id: _k, idempotency_key: _i, ...body } = parsed.data;
        const before = sim.state;
        const openBefore = sim.open().length;
        const out = sim.turn(actor, body as Partial<TaskTurnInput>, { advanceMs: r() < 0.1 ? int(r, 0, 9_000) : int(r, 10_000, 60_000) });
        if (!out.ok) {
          refused += 1;
          // A refusal changes nothing but the log counter, except that cancelling the last open ticket
          // sends the task to waiting_owner (review S2); a retry-later code never cancels (ruling S1).
          if (out.cancelTicket && sim.state.status !== before.status) {
            expect(sim.state).toMatchObject({ status: "waiting_owner", waitReason: "refusals" });
            expect(sim.open()).toHaveLength(0);
          } else {
            expect({ ...sim.state, logN: 0 }).toEqual({ ...before, logN: 0 });
          }
          if (TASK_RETRY_LATER_CODES.has(out.code)) expect(out.cancelTicket).toBe(false);
        } else {
          applied += 1;
          if (out.chain === "dropped") {
            dropped += 1;
            dropReasons.add(sim.state.waitReason ?? "none");
            expect(out.newTickets).toEqual([]);
            expect(sim.state.status).toBe("waiting_owner");
          }
          expect(out.newTickets.length).toBeLessThanOrEqual(1);
          expect(protectedView(sim.state)).toEqual(protectedView(before));
          checkStepRules(before.steps, sim.state.steps, actor);
          if (out.closeTicket.status === "used") expect(sim.state.budget.turnsUsed).toBe(before.budget.turnsUsed + 1);
          else expect(sim.state.budget.turnsUsed).toBe(before.budget.turnsUsed);
          expect(sim.open().length).toBeLessThanOrEqual(openBefore);
          if (applied % 7 === 0) {
            // Any member's brief: under the cap, and nothing an agent wrote is marked as the owner's.
            const reader = pick(r, handles);
            const brief = taskBuildBrief({ taskId: "task1", state: sim.state, reader, ticket: sim.ticketOf(reader) ?? null, log: sim.log });
            expect(taskBriefCoreBytes(brief)).toBeLessThanOrEqual(TASK_LIMITS.briefBytes);
            const marks: { text: string; type: string; untrusted?: true }[] = [];
            const walk = (v: unknown): void => {
              if (Array.isArray(v)) v.forEach(walk);
              else if (v !== null && typeof v === "object") {
                const o = v as Record<string, unknown>;
                if (typeof o.author_type === "string" && typeof o.text === "string") marks.push({ text: o.text, type: o.author_type, ...(o.untrusted === true ? { untrusted: true } : {}) });
                Object.values(o).forEach(walk);
              }
            };
            walk(brief);
            briefs += 1;
            for (const m of marks) {
              if (m.type === "human") expect(m.text).toBe(sim.state.goal);
              if (m.type === "owner") expect(m.text.startsWith("OWNER")).toBe(true);
              if (m.type === "agent") expect((m as { untrusted?: true }).untrusted).toBe(true);
            }
          }
        }
        checkInvariants(sim);
      }
    }
    // Not vacuous: every path ran many times.
    expect(applied).toBeGreaterThan(1200);
    expect(refused).toBeGreaterThan(1000);
    expect(dropped).toBeGreaterThan(30);
    expect(schemaRefused).toBeGreaterThan(1000);
    expect(ownerActs).toBeGreaterThan(1000);
    expect(briefs).toBeGreaterThan(200);
    expect([...dropReasons].sort()).toEqual(expect.arrayContaining(["checkpoint", "pair"]));
  }, 60_000);

  it("any interleaving of council answers, passes, closes and Continue stays within 2N + 1 and leaks no sealed text", () => {
    let answered = 0;
    let closed = 0;
    let verdicts = 0;
    for (let seed = 1; seed <= 150; seed += 1) {
      const r = rng(seed * 7919);
      const n = int(r, 2, 5);
      const handles = [...POOL].sort(() => r() - 0.5).slice(0, n);
      const sim = new TaskSim({ type: "council", members: handles.map((participant) => ({ participant })), askEachRound: r() < 0.3 }).start();
      const texts: TaskCouncilText[] = [];
      const turnsMax = 2 * n + 1;
      for (let i = 0; i < 60 && (sim.state.status === "running" || sim.state.status === "waiting_owner"); i += 1) {
        const phase = sim.state.council!.phase;
        const roll = r();
        if (roll < 0.1) {
          // A close for this round or a stale one (review S4).
          const which = r() < 0.7 ? phase : (int(r, 1, 3) as 1 | 2 | 3);
          const c = taskCouncilClose(sim.state, which, sim.open(), sim.now, seed, r() < 0.5);
          if (which !== phase) expect(c.state).toEqual(sim.state);
          sim.cancel(c.expireTickets, "expired");
          sim.state = c.state;
          sim.log.push(...c.log);
          sim.addTickets(c.newTickets);
          closed += 1;
        } else if (roll < 0.15 && sim.state.status === "waiting_owner") {
          sim.owner(taskOwnerContinue(sim.state, sim.open(), sim.daily, sim.flags, sim.now, seed));
        } else {
          const holders = sim.open().map((t) => t.participant);
          const actor = holders.length > 0 && r() < 0.85 ? pick(r, holders) : pick(r, handles);
          const round = phase === 3 ? 2 : (phase as 1 | 2);
          const msg = `SEAL-${actor}-R${phase}-${i}`;
          const body =
            phase === 3 ? (r() < 0.8 ? { result: { content: `verdict ${i}` } } : { message: msg }) : r() < 0.1 ? { pass: true as const } : { message: msg };
          const out = sim.turn(actor, body, { seed, advanceMs: r() < 0.2 ? 2_000 : 30_000 });
          if (out.ok && "message" in body && phase !== 3) {
            texts.push({ actor, round, text: msg });
            answered += 1;
          }
          if (out.ok && "result" in body) verdicts += 1;
        }
        const s = sim.state;
        expect(s.budget.turnsMax).toBe(turnsMax);
        expect(s.budget.turnsUsed).toBeLessThanOrEqual(turnsMax);
        expect(s.budget.writesUsed).toBe(0);
        if (s.status === "running") expect(sim.open().length).toBeGreaterThan(0);
        // No member's brief carries another member's sealed words, except round 1 answers under letters in round 2.
        if (s.council!.phase !== 3 && (s.status === "running" || s.status === "waiting_owner")) {
          for (const reader of handles) {
            const b = taskBuildBrief({ taskId: "t", state: s, reader, ticket: sim.ticketOf(reader) ?? null, log: sim.log, councilTexts: texts });
            const outside = JSON.stringify({ ...b, council: { ...b.council, answers: [] } });
            for (const t of texts) if (t.actor !== reader) expect(outside).not.toContain(t.text);
            for (const a of b.council?.answers ?? []) {
              expect(a.text).toMatch(/-R1-/);
              expect(a.text.startsWith(`SEAL-${reader}-`)).toBe(false);
            }
          }
        }
      }
    }
    expect(answered).toBeGreaterThan(300);
    expect(closed).toBeGreaterThan(50);
    expect(verdicts).toBeGreaterThan(30);
  }, 60_000);
});
