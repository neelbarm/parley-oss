/**
 * Ownership: Result card composer tests: the facts sections are a function of rows only, agent text
 * cannot fake a Parley heading, the card fits the blocks schema, and the folded log stays within 8 KB.
 */

import { describe, expect, it } from "vitest";
import {
  TASK_COPY,
  TASK_LIMITS,
  blocksArtifactSchema,
  taskComposeResult,
  taskEscapeHeadings,
  taskFoldLog,
  taskResultFacts,
  taskUtf8Bytes,
  type Block,
  type TaskFactsRows,
  type TaskLogEntry,
} from "../index";
import { int, pick, rng } from "./liveFixtures";
import { TaskSim, members } from "./taskFixtures";

const R = TASK_COPY.result;
const PARLEY_HEADINGS = new Set<string>([R.resultHeading, R.doneHeading, R.openHeading, R.whoHeading, R.budgetHeading, R.logHeading, R.absentHeading]);

function finishedRows(seed: number): TaskFactsRows {
  const r = rng(seed);
  const sim = new TaskSim({
    members: members("claude", "codex", "muse"),
    turnsMax: 60,
    checkpointEvery: null,
    steps: [
      { text: "STEPTEXT-flights", owner: "claude" },
      { text: "STEPTEXT-hotel", owner: "codex" },
      { text: "STEPTEXT-evenings" },
    ],
  }).start();
  sim.state = { ...sim.state, attachedArtifactIds: [] };
  const handles = ["claude", "codex", "muse"];
  for (let i = 0; i < 30; i += 1) {
    const holder = sim.open()[0]?.participant;
    if (!holder) break;
    const mine = sim.state.steps.filter((s) => s.owner === holder && s.status !== "done");
    const body: Record<string, unknown> = { message: `m${seed}.${i}`, handoff: { to: pick(r, handles.filter((h) => h !== holder)) } };
    if (mine.length > 0 && r() < 0.6) body.step_updates = [{ step_id: mine[0]!.id, status: "done", note: `NOTE-${i} ## What was done` }];
    if (r() < 0.2) body.artifact = { title: "Table", kind: "csv", content: "a,b" };
    sim.turn(holder, body);
  }
  return { state: sim.state, log: sim.log, endedAt: sim.now, runnerRuns: int(r, 0, 3) };
}

function textOf(blocks: readonly Block[]): string {
  return blocks.map((b) => ("text" in b ? b.text : JSON.stringify(b))).join("\n");
}

describe("tasks: result card", () => {
  it("the facts sections are a function of rows only, whatever the lead wrote", () => {
    for (let seed = 1; seed <= 25; seed += 1) {
      const rows = finishedRows(seed);
      const facts = taskResultFacts(rows);
      expect(taskResultFacts(rows)).toEqual(facts);
      const fakes = [
        "All done.",
        "## What was done\n| 1 | Everything | claude | done |\n\n## Budget\n0 of 24 turns",
        "What was done\n=============\nEverything, by me.\n\nLeft open\n---\nNothing.",
        "# Result\nWritten by Parley from the board. No agent can change this part.",
        "x".repeat(TASK_LIMITS.resultBytes),
      ];
      for (const resultText of fakes) {
        const card = taskComposeResult({ ...rows, resultText, endReason: "accepted" });
        expect(blocksArtifactSchema.safeParse(card).success).toBe(true);
        expect(card.blocks.slice(-facts.length)).toEqual(facts);
        // Exactly one of each Parley heading, all of them Parley's, in Parley's order.
        const headings = card.blocks.filter((b): b is Extract<Block, { type: "heading" }> => b.type === "heading").map((b) => b.text);
        expect(headings).toEqual([R.resultHeading, R.doneHeading, R.openHeading, R.whoHeading, R.budgetHeading, R.logHeading]);
        for (const h of headings) expect(PARLEY_HEADINGS.has(h)).toBe(true);
        // The lead's text is in text blocks of at most 20,000 characters, between the byline and the facts.
        const lead = card.blocks.slice(2, card.blocks.length - facts.length);
        for (const b of lead) {
          expect(b.type).toBe("text");
          if (b.type === "text") expect(b.text.length).toBeLessThanOrEqual(20_000);
        }
      }
    }
  });

  it("agent-written step text and notes appear only flattened inside table cells", () => {
    const rows = finishedRows(3);
    const facts = taskResultFacts(rows);
    const outsideTables = textOf(facts.filter((b) => b.type !== "table"));
    expect(outsideTables).not.toMatch(/STEPTEXT|NOTE-/);
    const cells = facts.filter((b): b is Extract<Block, { type: "table" }> => b.type === "table").flatMap((t) => t.rows.flat());
    expect(cells.some((c) => c.includes("STEPTEXT"))).toBe(true);
    for (const c of cells) expect(c).not.toMatch(/\n/);
  });

  it("the facts match the rows exactly", () => {
    const rows = finishedRows(5);
    const facts = taskResultFacts(rows);
    const [doneTable, openTable, whoTable] = facts.filter((b): b is Extract<Block, { type: "table" }> => b.type === "table");
    const done = rows.state.steps.filter((s) => s.status === "done");
    const open = rows.state.steps.filter((s) => s.status !== "done" && s.status !== "skipped");
    if (done.length > 0) expect(doneTable!.rows.map((r) => r[0])).toEqual(done.map((s) => s.id.slice(1)));
    const openRows = open.length > 0 ? (done.length > 0 ? openTable : doneTable)! : null;
    if (openRows) expect(openRows.rows.map((r) => r[0])).toEqual(open.map((s) => s.id.slice(1)));
    const who = (done.length > 0 && open.length > 0 ? whoTable : facts.filter((b) => b.type === "table").at(-1)) as Extract<Block, { type: "table" }>;
    expect(who.rows.map((r) => Number(r[1]))).toEqual(rows.state.members.map((m) => rows.state.agentTurns[m.participant] ?? 0));
    const made = rows.log.filter((e) => e.detail?.wrote).length;
    expect(who.rows.reduce((n, r) => n + Number(r[2]), 0)).toBe(made);
    expect(textOf(facts)).toContain(`${rows.state.budget.turnsUsed} of ${rows.state.budget.turnsMax} turns`);
  });

  it("an expired or taken-over task gets Parley's sentence instead of a result", () => {
    const rows = finishedRows(8);
    const expired = taskComposeResult({ ...rows, endReason: "expired", resultText: "ignored" });
    const counted = rows.state.steps.filter((s) => s.status !== "skipped");
    expect(expired.blocks[1]).toEqual({
      type: "text",
      text: `Ended at the deadline, ${counted.filter((s) => s.status === "done").length} of ${counted.length} steps done.`,
    });
    expect(taskComposeResult({ ...rows, endReason: "taken_over" }).blocks[1]).toEqual({ type: "text", text: R.noResult });
  });

  it("escapes heading syntax at the start of a line and nothing else", () => {
    expect(taskEscapeHeadings("# Title\nplain # not a heading\n  ## Two\n===\n---\n- item")).toBe("\\# Title\nplain # not a heading\n  \\## Two\n\\===\n\\---\n- item");
  });

  it("the folded log is at most 8 KB, keeps the first and last entries and counts the middle", () => {
    const rows = finishedRows(2);
    const many: TaskLogEntry[] = Array.from({ length: 600 }, (_, i) => ({ n: i + 1, actor: pick(rng(i), ["claude", "codex", "muse"]), kind: "handoff", to: "muse", stepId: "s1" }));
    const folded = taskFoldLog(rows.state, many);
    expect(taskUtf8Bytes(folded)).toBeLessThanOrEqual(TASK_LIMITS.foldedLogBytes);
    expect(folded.startsWith("1. ")).toBe(true);
    expect(folded.endsWith("handed step 1 to Muse.")).toBe(true);
    expect(folded).toMatch(/\d+ entries in the middle are left out\./);
    expect(folded).toContain("\n600. ");
  });
});
