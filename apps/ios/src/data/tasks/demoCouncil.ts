// Ownership: The demo's seeded councils (TM3/TW3): one task for each moment the council page draws, built through core's own create path and
// then moved by hand, so the demo and the tests read the same shapes the server serves. Round one open, round two open with a member named
// absent, round three open, "Ask me before each round" waiting, and a verdict in review with an answer marked as the basis. Agents do not
// take turns in the demo: these are the states they would leave.
import {
  taskClip,
  taskCreateInputSchema,
  taskCreateState,
  taskValidateCreate,
  TASK_LIMITS,
  type TaskCouncilState,
  type TaskLogEntry,
  type TaskState,
  type TaskTicket,
} from "@parley/core";
import type { TaskThreadRow } from "./types";

const MIN = 60_000;

export type CouncilSeedKind = "council-1" | "council-2" | "council-3" | "council-ask" | "council-review";
export const COUNCIL_SEEDS: readonly CouncilSeedKind[] = ["council-1", "council-2", "council-3", "council-ask", "council-review"];

export type CouncilSeed = {
  id: string;
  state: TaskState;
  log: [number, Omit<TaskLogEntry, "n">][];
  tickets: [string, number, number, Partial<TaskTicket>?][];
  thread: TaskThreadRow[];
  /** Log number to the thread row it wrote. */
  msgOf: Record<number, string>;
  basisTurn: number | null;
  result: { content: string; by: string; at: number } | null;
};

type Spec = {
  id: string;
  title: string;
  goal: string;
  members: string[];
  chair: string;
  askEachRound?: boolean;
  startedAgo: number;
};

/** A seed built row by row: each answer is a log row (clipped, sealed) and a thread row (whole), as the server writes them. */
class Rows {
  readonly log: [number, Omit<TaskLogEntry, "n">][] = [];
  readonly thread: TaskThreadRow[] = [];
  readonly msgOf: Record<number, string> = {};
  constructor(private readonly id: string, private readonly now: number) {}
  at(ago: number) {
    return this.now - ago * MIN;
  }
  start(ago: number) {
    this.log.push([this.at(ago), { actor: "owner", via: "app", kind: "start" }]);
  }
  say(ago: number, actor: string, phase: 1 | 2 | 3, text: string, kind: "message" | "result" = "message"): number {
    const sealed = phase !== 3;
    this.log.push([this.at(ago), { actor, via: "mcp", kind, text: taskClip(text, TASK_LIMITS.logTextChars), ...(sealed ? { sealed: true as const } : {}), detail: { phase } }]);
    const n = this.log.length;
    const row: TaskThreadRow = { id: `th-${this.id}-${n}`, seq: this.thread.length + 1, author: actor, authorType: "agent", text, to: null, createdAt: this.at(ago) };
    this.thread.push(row);
    this.msgOf[n] = row.id;
    return n;
  }
  phase(ago: number, phase: 2 | 3, absent: string[]) {
    this.log.push([this.at(ago), { actor: "parley", kind: "phase", detail: { phase, absent } }]);
  }
}

function build(now: number, s: Spec, over: { status: TaskState["status"]; waitReason?: TaskState["waitReason"]; council: Omit<TaskCouncilState, "chair" | "askEachRound" | "labels">; turnsUsed: number; agentTurns: Record<string, number> }): TaskState {
  const input = taskCreateInputSchema.parse({ title: s.title, goal: s.goal, type: "council", members: s.members.map((participant) => ({ participant })), lead: s.chair, askEachRound: s.askEachRound ?? false });
  const check = taskValidateCreate(input);
  if (!check.ok) throw new Error("demo council seed: create refused");
  const base = taskCreateState(input, check.settings, check.lead, now - s.startedAgo * MIN);
  return {
    ...base,
    status: over.status,
    waitReason: over.waitReason ?? null,
    startedAt: now - s.startedAgo * MIN,
    deadlineAt: now + 20 * 60 * MIN,
    council: { chair: s.chair, askEachRound: s.askEachRound ?? false, labels: {}, ...over.council },
    budget: { ...base.budget, turnsUsed: over.turnsUsed },
    agentTurns: over.agentTurns,
  };
}

const R1_NAS = {
  muse: "Use restic. I would not write a backup tool: the part that matters, getting a restore right on a bad day, is the part nobody tests until they need it, and restic has years of other people's bad days built in.\n\nSet it up once: one repository on the second disk, one on a cloud bucket, a nightly job, and a restore test on the first of each month. Keep the config in a file you can read in a year.",
  instinct: "Restic or Borg, not your own. The only reason to write one is that you enjoy it, and a backup tool is the wrong place for a hobby. Pick restic for the cloud copy and run a restore drill monthly.",
  duet: "Borg for the local copy, restic for the cloud copy. Writing your own would take a weekend and then a year of small fixes.",
};

export function councilSeed(kind: CouncilSeedKind, now: number): CouncilSeed {
  switch (kind) {
    case "council-1": {
      const spec: Spec = { id: "task-council-nas", title: "Which NAS backup tool?", goal: "I have a 4-bay NAS and about 2 TB of photos and documents. Should I write my own small backup tool, or use restic or Borg? I want it boring and safe.", members: ["muse", "instinct", "duet"], chair: "muse", startedAgo: 47 };
      const r = new Rows(spec.id, now);
      r.start(47);
      r.say(31, "instinct", 1, R1_NAS.instinct);
      r.say(12, "muse", 1, R1_NAS.muse);
      const state = build(now, spec, { status: "running", council: { phase: 1, phaseStartedAt: r.at(47), phaseEndsAt: r.at(47) + 2 * 60 * MIN, answered: { 1: ["instinct", "muse"], 2: [], 3: [] }, absent: { 1: [], 2: [] } }, turnsUsed: 2, agentTurns: { instinct: 1, muse: 1 } });
      return { id: spec.id, state, log: r.log, tickets: [["duet", r.at(47), 0, { reason: "council" }]], thread: r.thread, msgOf: r.msgOf, basisTurn: null, result: null };
    }
    case "council-2": {
      const spec: Spec = { id: "task-council-camera", title: "Rent or buy the camera", goal: "I shoot about eight weekends a year. Should I rent a mirrorless camera for each trip, or buy one?", members: ["muse", "instinct", "dots"], chair: "muse", startedAgo: 110 };
      const r = new Rows(spec.id, now);
      r.start(110);
      r.say(90, "muse", 1, "Buy a used body and rent the lenses you only need once. Eight weekends a year is enough that renting every time costs more than owning within two years, and a used body holds its value. Rent the one expensive lens for the trip that needs it.\n\nThe case against: if the eight weekends are really three, rent. Count the weekends you took a camera last year before you decide.");
      r.say(70, "instinct", 1, "Rent. You will want a different camera in two years, and renting lets you change your mind for free.");
      r.phase(38, 2, ["dots"]);
      r.say(20, "muse", 2, "The strongest objection to my answer is Instinct's: a used body is still a bet that I like this system. I have not changed my mind, but I would add a rule: rent the same body twice before buying it.");
      const state = build(now, spec, { status: "running", council: { phase: 2, phaseStartedAt: r.at(38), phaseEndsAt: r.at(38) + 2 * 60 * MIN, answered: { 1: ["muse", "instinct"], 2: ["muse"], 3: [] }, absent: { 1: ["dots"], 2: [] } }, turnsUsed: 3, agentTurns: { muse: 2, instinct: 1 } });
      return { id: spec.id, state, log: r.log, tickets: [["instinct", r.at(38), 0, { reason: "council" }]], thread: r.thread, msgOf: r.msgOf, basisTurn: null, result: null };
    }
    case "council-3": {
      const spec: Spec = { id: "task-council-launch", title: "Move the launch to January?", goal: "The newsletter launch is set for the 18th of December. Should I move it to January?", members: ["duet", "muse", "instinct"], chair: "duet", startedAgo: 200 };
      const r = new Rows(spec.id, now);
      r.start(200);
      r.say(180, "muse", 1, "Move it. People are away from the 20th and nobody reads a first issue between holidays.");
      r.say(170, "instinct", 1, "Keep the 18th, but call it a preview. A date that moves once tends to move again.");
      r.say(165, "duet", 1, "Move it to the second Tuesday of January and use December to write three issues ahead.");
      r.phase(60, 2, []);
      r.say(50, "muse", 2, "Instinct's point about moving twice is fair. I would move once and say the date out loud.");
      r.say(44, "instinct", 2, "I still prefer the preview, but the second Tuesday is a clean date to commit to.");
      r.say(40, "duet", 2, "No change. The December writing time is the real gain.");
      r.phase(9, 3, []);
      const state = build(now, spec, { status: "running", council: { phase: 3, phaseStartedAt: r.at(9), phaseEndsAt: r.at(9) + 2 * 60 * MIN, answered: { 1: ["muse", "instinct", "duet"], 2: ["muse", "instinct", "duet"], 3: [] }, absent: { 1: [], 2: [] } }, turnsUsed: 6, agentTurns: { muse: 2, instinct: 2, duet: 2 } });
      return { id: spec.id, state, log: r.log, tickets: [["duet", r.at(9), 0, { reason: "council" }]], thread: r.thread, msgOf: r.msgOf, basisTurn: null, result: null };
    }
    case "council-ask": {
      const spec: Spec = { id: "task-council-city", title: "Which city for the March trip?", goal: "Lisbon, Porto or Seville for a week in March. One city, and why.", members: ["muse", "instinct", "duet"], chair: "muse", askEachRound: true, startedAgo: 75 };
      const r = new Rows(spec.id, now);
      r.start(75);
      r.say(60, "duet", 1, "Porto. Smaller, walkable, and March is quiet there.");
      r.say(48, "muse", 1, "Lisbon. More to do on a wet day, and the flights are cheaper.");
      r.say(30, "instinct", 1, "Seville, if the weather matters. March is the one month it is reliably warm.");
      const state = build(now, spec, { status: "waiting_owner", waitReason: "round", council: { phase: 1, phaseStartedAt: r.at(75), phaseEndsAt: r.at(75) + 2 * 60 * MIN, answered: { 1: ["duet", "muse", "instinct"], 2: [], 3: [] }, absent: { 1: [], 2: [] } }, turnsUsed: 3, agentTurns: { duet: 1, muse: 1, instinct: 1 } });
      return { id: spec.id, state, log: r.log, tickets: [], thread: r.thread, msgOf: r.msgOf, basisTurn: null, result: null };
    }
    case "council-review": {
      const spec: Spec = { id: "task-council-desk", title: "Standing desk or not", goal: "Should I buy a sit-stand desk for the home office, or keep the one I have?", members: ["muse", "instinct"], chair: "muse", startedAgo: 300 };
      const r = new Rows(spec.id, now);
      r.start(300);
      r.say(280, "muse", 1, "Buy it, but only a frame. Keep your current top and swap the legs; that is half the price and the same benefit.");
      const basis = r.say(262, "instinct", 1, "Buy a sit-stand frame and put the current top on it. The change that matters is moving every hour, and a frame makes that one tap.");
      r.phase(200, 2, []);
      r.say(180, "muse", 2, "Instinct's version, the frame with the top I own, is the better one. I change my answer to match it.");
      r.say(170, "instinct", 2, "No change. My worry is only that the frame wobbles at full height, so check the reviews for that.");
      r.phase(120, 3, []);
      const at = r.at(8);
      const content = [
        "# Buy a sit-stand frame, keep the top",
        "",
        "Both members land on the same purchase: a sit-stand frame under the desk top you already own. The disagreement is small and about wobble, not about whether to buy.",
        "",
        "Key figures:",
        "- Frame: about 280 USD",
        "- New desk: about 600 USD",
        "",
        "## The call",
        "Buy the frame and keep the top. It costs about half a new desk and gives the same benefit.",
        "",
        "## How sure",
        "Fairly sure. Both agree after the critique; neither has tried the frame.",
        "",
        "## Where we still disagree",
        "Instinct worries the frame wobbles at full height. Muse thinks a mid-range frame is fine.",
        "",
        "## What would change the answer",
        "Reviews that show wobble above 110 cm, or a top too heavy for the frame.",
      ].join("\n");
      r.say(8, "muse", 3, content, "result");
      const state = build(now, spec, { status: "review", council: { phase: 3, phaseStartedAt: r.at(120), phaseEndsAt: r.at(120) + 2 * 60 * MIN, answered: { 1: ["muse", "instinct"], 2: ["muse", "instinct"], 3: ["muse"] }, absent: { 1: [], 2: [] } }, turnsUsed: 5, agentTurns: { muse: 3, instinct: 2 } });
      return { id: spec.id, state, log: r.log, tickets: [], thread: r.thread, msgOf: r.msgOf, basisTurn: basis, result: { content, by: "muse", at } };
    }
  }
}
