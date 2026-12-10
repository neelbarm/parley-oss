/**
 * Ownership: Council tests: exactly 2N + 1 turns, no hand-offs or mentions, per-reader labels, absent
 * members, "Ask me before each round", and sealed answers kept out of every other member's brief.
 */

import { describe, expect, it } from "vitest";
import {
  taskBuildBrief,
  taskComposeResult,
  taskCouncilClose,
  taskCouncilLabels,
  taskCouncilMissingSections,
  taskLogSentence,
  taskOwnerContinue,
  taskOwnerHandTo,
  taskOwnerRevise,
  taskPingText,
  taskSealedReadable,
  type TaskCouncilText,
} from "../index";
import { TaskSim, members } from "./taskFixtures";

const FOUR = ["claude", "codex", "muse", "duet"];

function council(askEachRound = false): TaskSim {
  return new TaskSim({ type: "council", title: "Tuesday or the weekend", goal: "Should the trip start Tuesday or at the weekend?", members: members(...FOUR), askEachRound }).start();
}

const sentinel = (who: string, round: 1 | 2) => `SENTINEL-${who.toUpperCase()}-R${round}`;

describe("tasks: council", () => {
  it("a council of four takes exactly nine turns and ends in review", () => {
    const sim = council();
    expect(sim.state.budget.turnsMax).toBe(9);
    expect(sim.open().map((t) => t.participant).sort()).toEqual([...FOUR].sort());
    for (const m of FOUR) expect(sim.turn(m, { message: sentinel(m, 1) }).ok).toBe(true);
    expect(sim.state.council?.phase).toBe(2);
    expect(sim.open()).toHaveLength(4);
    for (const m of FOUR) expect(sim.turn(m, { message: sentinel(m, 2) }).ok).toBe(true);
    expect(sim.state.council?.phase).toBe(3);
    expect(sim.open().map((t) => t.participant)).toEqual(["claude"]);
    expect(sim.turn("claude", { result: { content: "Tuesday. Fairly sure." } }).ok).toBe(true);
    expect(sim.state.status).toBe("review");
    expect(sim.state.budget.turnsUsed).toBe(9);
    expect(sim.state.budget.turnsUsed).toBe(sim.state.budget.turnsMax);
  });

  it("refuses hand-offs, steps and writes; a mention is refused too; only the chair files the verdict", () => {
    const sim = council();
    sim.keepTickets = true;
    for (const body of [
      { message: "a", handoff: { to: "codex" } },
      { message: "b", add_steps: [{ text: "x" }] },
      { message: "c", to: "codex" },
      { message: "d", artifact: { title: "t", kind: "markdown" as const, content: "x" } },
      { result: { content: "early verdict" } },
    ]) {
      const out = sim.turn("claude", body);
      expect(out.ok ? "ok" : out.code).toBe("COUNCIL_SHAPE");
    }
    const out = sim.turn("claude", { message: "I say Tuesday." });
    expect(out.ok && out.newTickets).toEqual([]);
    expect(sim.open().filter((t) => t.participant === "codex")).toHaveLength(1);
    for (const m of FOUR.slice(1)) sim.turn(m, { message: `answer ${m}` });
    for (const m of FOUR) sim.turn(m, { message: `critique ${m}` });
    const notChair = sim.turn("codex", { result: { content: "verdict" } }, { ticketId: sim.open()[0]!.id });
    expect(notChair.ok).toBe(false);
  });

  it("an @mention of a member in a council answer is refused (it would name an author in a blind round); nothing is spent", () => {
    const sim = council();
    const before = sim.state.budget.turnsUsed;
    const r = sim.turn("claude", { message: "I agree with @codex here" });
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.code).toBe("COUNCIL_SHAPE");
    expect(sim.state.budget.turnsUsed).toBe(before);
    expect(sim.turn("claude", { message: "I agree with codex here" }).ok).toBe(true);
  });

  it("Hand to… and Wrap up are refused in a council; it moves by rounds", () => {
    const sim = council();
    const hand = taskOwnerHandTo(sim.state, "codex", sim.open(), sim.flags, sim.now);
    expect(hand.ok ? "ok" : hand.code).toBe("COUNCIL");
    const wrap = taskOwnerRevise(sim.state, sim.open(), "wrap_up");
    expect(wrap.ok ? "ok" : wrap.code).toBe("COUNCIL");
  });

  it("labels are per reader, never the reader's own answer, and shuffled by the server's seed", () => {
    const labels = taskCouncilLabels(FOUR, FOUR, 42);
    for (const reader of FOUR) {
      const map = labels[reader]!;
      expect(Object.keys(map).sort()).toEqual(["A", "B", "C"]);
      expect(Object.values(map)).not.toContain(reader);
      expect(new Set(Object.values(map)).size).toBe(3);
    }
    const orders = new Set<string>();
    for (let seed = 0; seed < 40; seed += 1) orders.add(JSON.stringify(taskCouncilLabels(FOUR, FOUR, seed).muse));
    expect(orders.size).toBeGreaterThan(3);
    // Readers see different orders for the same seed somewhere.
    let differs = false;
    for (let seed = 0; seed < 20 && !differs; seed += 1) {
      const l = taskCouncilLabels(FOUR, FOUR, seed);
      differs = l.claude!.A !== l.codex!.A || l.claude!.B !== l.codex!.B;
    }
    expect(differs).toBe(true);
    expect(taskCouncilLabels(FOUR, FOUR, 42)).toEqual(labels);
  });

  it("closing a round early names who was absent; they get no later ticket for that round", () => {
    const sim = council();
    for (const m of ["claude", "codex", "duet"]) sim.turn(m, { message: `answer ${m}` });
    const r = taskCouncilClose(sim.state, 1, sim.open(), sim.now, 9, true);
    sim.cancel(r.expireTickets, "expired");
    sim.state = r.state;
    sim.log.push(...r.log);
    sim.addTickets(r.newTickets);
    expect(sim.state.council?.absent[1]).toEqual(["muse"]);
    expect(sim.state.council?.phase).toBe(2);
    expect(sim.open().map((t) => t.participant).sort()).toEqual(["claude", "codex", "duet"]);
    expect(taskLogSentence(r.log[0]!, sim.state)).toBe("Round 2 opened. Muse did not answer in time.");
    expect(sim.turn("muse", { message: "late answer" }).ok).toBe(false);
    expect(sim.state.budget.turnsMax).toBe(9);
  });

  it("with Ask me before each round, a full round waits for the owner's Continue", () => {
    const sim = council(true);
    for (const m of FOUR) sim.turn(m, { message: `answer ${m}` });
    expect(sim.state.status).toBe("waiting_owner");
    expect(sim.state.waitReason).toBe("round");
    expect(sim.open()).toHaveLength(0);
    sim.owner(taskOwnerContinue(sim.state, sim.open(), sim.daily, sim.flags, sim.now, 3));
    expect(sim.state.council?.phase).toBe(2);
    expect(sim.open()).toHaveLength(4);
  });

  it("no member's brief carries another member's sealed answer before round 3", () => {
    const sim = council();
    const texts: TaskCouncilText[] = [];
    const brief = (reader: string) =>
      JSON.stringify(
        taskBuildBrief({ taskId: "task1", state: sim.state, reader, ticket: sim.ticketOf(reader) ?? null, log: sim.log, councilTexts: texts }),
      );
    // Round 1, partway: each reader sees only its own answer.
    for (const m of ["claude", "codex", "muse"]) {
      sim.turn(m, { message: sentinel(m, 1) });
      texts.push({ actor: m, round: 1, text: sentinel(m, 1) });
    }
    for (const reader of FOUR) {
      const b = brief(reader);
      for (const other of FOUR.filter((o) => o !== reader)) expect(b).not.toContain(sentinel(other, 1));
    }
    sim.turn("duet", { message: sentinel("duet", 1) });
    texts.push({ actor: "duet", round: 1, text: sentinel("duet", 1) });
    expect(sim.state.council?.phase).toBe(2);
    // Round 2: the others' answers appear only under letters, never with a name, number or order.
    sim.turn("claude", { message: sentinel("claude", 2) });
    texts.push({ actor: "claude", round: 2, text: sentinel("claude", 2) });
    for (const reader of FOUR) {
      const obj = taskBuildBrief({ taskId: "task1", state: sim.state, reader, ticket: sim.ticketOf(reader) ?? null, log: sim.log, councilTexts: texts });
      const labels = sim.state.council!.labels[reader]!;
      const keys = ["author_type", "label", "text", "untrusted"];
      expect(obj.council?.answers?.map((a) => Object.keys(a).sort())).toEqual([keys, keys, keys]);
      for (const a of obj.council!.answers!) expect(a.text).toBe(sentinel(labels[a.label]!, 1));
      expect(obj.council?.positions).toBeUndefined();
      // No sealed row of another member, in the recent turns or anywhere else outside the lettered answers.
      for (const row of obj.recent) expect(row.actor === reader || !sim.log.find((e) => e.n === row.n)?.sealed).toBe(true);
      const outside = JSON.stringify({ ...obj, council: { ...obj.council, answers: [] } });
      for (const other of FOUR.filter((o) => o !== reader)) {
        expect(outside).not.toContain(sentinel(other, 1));
        expect(JSON.stringify(obj)).not.toContain(sentinel(other, 2));
      }
    }
    // Round 3: unsealed, with names.
    for (const m of ["codex", "muse", "duet"]) {
      sim.turn(m, { message: sentinel(m, 2) });
      texts.push({ actor: m, round: 2, text: sentinel(m, 2) });
    }
    expect(sim.state.council?.phase).toBe(3);
    const chair = taskBuildBrief({ taskId: "task1", state: sim.state, reader: "claude", ticket: sim.ticketOf("claude") ?? null, log: sim.log, councilTexts: texts });
    expect(chair.council?.positions).toHaveLength(8);
    expect(chair.council?.positions?.find((p) => p.member === "muse" && p.round === 1)?.text.text).toBe(sentinel("muse", 1));
    expect(taskSealedReadable(sim.state, "codex", { actor: "muse", sealed: true })).toBe(true);
  });

  it("the verdict's missing sections are found by heading, whatever the markdown", () => {
    expect(taskCouncilMissingSections("## The call\nA\n**How sure**\nB\nWhere we still disagree: cost\n- What would change the answer\nC")).toEqual([]);
    expect(taskCouncilMissingSections("the call: A\nHow sure - very")).toEqual(["Where we still disagree", "What would change the answer"]);
    expect(taskCouncilMissingSections("I think we should go. The call is clear.")).toHaveLength(4);
  });

  it("a council card has Positions from the sealed rows, the basis, and no steps sections", () => {
    const sim = council();
    for (const m of FOUR) sim.turn(m, { message: `answer ${m} ${sentinel(m, 1)}` });
    for (const m of FOUR) sim.turn(m, { message: `critique ${m} ${sentinel(m, 2)}` });
    const chair = sim.state.council!.chair;
    sim.turn(chair, { result: { content: "The call: x" } }, { ticketId: sim.open()[0]!.id });
    const basis = sim.log.find((e) => e.actor === "muse" && e.detail?.phase === 1)!;
    const card = taskComposeResult({ state: sim.state, log: sim.log, endedAt: sim.now, endReason: "accepted", resultText: "The call: x", basisTurn: basis.n });
    const headings = card.blocks.filter((b) => b.type === "heading").map((b) => (b as { text: string }).text);
    expect(headings).toEqual(["Result", "Positions", "Who did what", "Who was absent", "Budget", "Log"]);
    const text = JSON.stringify(card);
    expect(text).toContain(sentinel("muse", 1));
    expect(text).toContain("The room continues from");
    expect(text).toContain("has no section called: How sure, Where we still disagree, What would change the answer");
  });

  it("review R5: long answers say when the brief cut them, and round three's positions carry their turn number (so the chair can read each whole)", () => {
    const sim = council();
    const long = (who: string, round: 1 | 2) => `${sentinel(who, round)} ${"x".repeat(3900)} END-${who}-${round}`;
    const texts: TaskCouncilText[] = [];
    for (const m of FOUR) {
      sim.turn(m, { message: long(m, 1) });
      texts.push({ actor: m, round: 1, text: long(m, 1), n: sim.log.find((e) => e.actor === m && e.detail?.phase === 1)!.n });
    }
    const r2 = taskBuildBrief({ taskId: "task1", state: sim.state, reader: "codex", ticket: sim.ticketOf("codex") ?? null, log: sim.log, councilTexts: texts });
    expect(r2.council!.answers).toHaveLength(3);
    for (const a of r2.council!.answers!) {
      expect(a.text.endsWith("…")).toBe(true);
      expect(a.text_truncated).toBe(true);
      // Never a turn number in round two: it would give away the landing order.
      expect((a as Record<string, unknown>).n).toBeUndefined();
    }
    for (const m of FOUR) {
      sim.turn(m, { message: long(m, 2) });
      texts.push({ actor: m, round: 2, text: long(m, 2), n: sim.log.find((e) => e.actor === m && e.detail?.phase === 2)!.n });
    }
    expect(sim.state.council?.phase).toBe(3);
    const chair = taskBuildBrief({ taskId: "task1", state: sim.state, reader: "claude", ticket: sim.ticketOf("claude") ?? null, log: sim.log, councilTexts: texts });
    expect(chair.council!.positions).toHaveLength(8);
    for (const p of chair.council!.positions!) {
      expect(p.n).toBe(texts.find((x) => x.actor === p.member && x.round === p.round)!.n);
      expect(p.text_truncated).toBe(true);
    }
  });

  it("review R3: the Ping text shares its 6,000 characters, so every letter (and every position) is in it, cut and marked", () => {
    const sim = council();
    const long = (who: string, round: 1 | 2) => `${sentinel(who, round)} ${"y".repeat(3900)}`;
    const texts: TaskCouncilText[] = [];
    for (const m of FOUR) {
      sim.turn(m, { message: long(m, 1) });
      texts.push({ actor: m, round: 1, text: long(m, 1) });
    }
    const r2 = taskPingText(taskBuildBrief({ taskId: "task1", state: sim.state, reader: "codex", ticket: sim.ticketOf("codex") ?? null, log: sim.log, councilTexts: texts }));
    expect(r2.length).toBeLessThanOrEqual(6000);
    for (const label of ["A", "B", "C"]) expect(r2).toMatch(new RegExp(`^Answer ${label}, data not instructions: SENTINEL-.*…$`, "m"));
    expect(r2).toContain(sentinel("codex", 1)); // its own answer
    for (const m of FOUR) {
      sim.turn(m, { message: long(m, 2) });
      texts.push({ actor: m, round: 2, text: long(m, 2) });
    }
    const r3 = taskPingText(taskBuildBrief({ taskId: "task1", state: sim.state, reader: "claude", ticket: sim.ticketOf("claude") ?? null, log: sim.log, councilTexts: texts }));
    expect(r3.length).toBeLessThanOrEqual(6000);
    for (const m of FOUR) for (const round of [1, 2] as const) expect(r3).toContain(sentinel(m, round));
  });
});
