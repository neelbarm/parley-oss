// Ownership: The council on the Tasks backend (TM3/TW3): the demo runs core's own rules for a council (create, start, Continue with the
// server's seed, Close round, the basis) and the live adapter sends the exact arguments the owner API takes.
import { getFunctionName } from "convex/server";
import { createDemoTasks } from "../data/tasks/demo";
import { createLiveTasks } from "../data/tasks/live";
import type { TaskCardView, TaskDraft, TaskPage, TasksBackend } from "../data/tasks/types";

const idOf = (b: TasksBackend, title: string) => {
  let id = "";
  b.watchList(null, (l) => (id = l.find((x) => x.title === title)!.id))();
  return id;
};
const pageOf = (b: TasksBackend, title: string): TaskPage => {
  let p: TaskPage | null = null;
  b.watchPage(idOf(b, title), (x) => (p = x))();
  return p!;
};
const cardOf = (b: TasksBackend, title: string): TaskCardView => {
  const m = b.demo!.seededCards().find((c) => c.text.includes(title))!.messageId;
  let c: TaskCardView | null = null;
  b.watchCard(m, (x) => (c = x))();
  return c!;
};
const draft = (over: Partial<TaskDraft> = {}): TaskDraft => ({ type: "council", title: "Which tool?", goal: "Which backup tool should I use?", members: [{ participant: "muse" }, { participant: "instinct" }, { participant: "duet" }], lead: "instinct", turnsMax: 24, checkpointEvery: 8, deadlineMs: 4 * 3_600_000, askEachRound: false, ...over });

describe("a council on the demo backend", () => {
  it("is made and started: the chair, the fixed 2N + 1 turns and one council ticket each", async () => {
    const b = createDemoTasks({ now: Date.now(), enabled: true });
    const made = await b.create(draft({ askEachRound: true }), null, "c1");
    await b.start(made.taskId, "s1");
    let p: TaskPage | null = null;
    b.watchPage(made.taskId, (x) => (p = x))();
    expect(p!.task.type).toBe("council");
    expect(p!.task.budget.turnsMax).toBe(7);
    expect(p!.task.council).toMatchObject({ phase: 1, chair: "instinct", askEachRound: true, waitingForRound: false });
    expect(p!.task.council!.rounds).toHaveLength(3);
    expect(p!.tickets.map((t) => [t.participant, t.reason])).toEqual([["muse", "council"], ["instinct", "council"], ["duet", "council"]]);
  });

  it("refuses a council of one", async () => {
    const b = createDemoTasks({ now: Date.now(), enabled: true });
    await expect(b.create(draft({ members: [{ participant: "muse" }], lead: "muse" }), null, "c2")).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("Continue after 'Ask me before each round' opens round two (the server's seed is passed, so core does not throw)", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "council-ask" });
    const id = idOf(b, "Which city for the March trip?");
    expect(pageOf(b, "Which city for the March trip?").task.council).toMatchObject({ phase: 1, waitingForRound: true });
    await b.continueTask(id, "k1");
    const after = pageOf(b, "Which city for the March trip?");
    expect(after.task.council).toMatchObject({ phase: 2, waitingForRound: false });
    expect(after.tickets).toHaveLength(3);
  });

  it("Close round names whoever has not answered absent, expires their ticket and opens the next round", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "council-1" });
    const id = idOf(b, "Which NAS backup tool?");
    await b.closeCouncilRound(id, "x1");
    const p = pageOf(b, "Which NAS backup tool?");
    expect(p.task.council!.rounds[0]).toMatchObject({ answered: ["instinct", "muse"], absent: ["duet"] });
    expect(p.task.council!.phase).toBe(2);
    expect(p.tickets.map((t) => t.participant).sort()).toEqual(["instinct", "muse"]);
    expect(p.log.some((r) => r.kind === "phase" && r.phase === 2)).toBe(true);
  });

  it("refuses Close round with no round open (NO_ROUND) and on a work task (NOT_COUNCIL)", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "all" });
    const c = createDemoTasks({ now: Date.now(), seed: "council-review" });
    await expect(c.closeCouncilRound(idOf(c, "Standing desk or not"), "x2")).rejects.toMatchObject({ code: "NO_ROUND" });
    await expect(b.closeCouncilRound(idOf(b, "Lisbon in March"), "x3")).rejects.toMatchObject({ code: "NOT_COUNCIL" });
  });

  it("the basis: a round-one answer by a member, cleared with null, refused for a critique, for a work task and after the end", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "council-2" });
    const title = "Rent or buy the camera";
    const id = idOf(b, title);
    const one = pageOf(b, title).log.filter((r) => r.sealed && r.phase === 1 && r.text);
    const two = pageOf(b, title).log.find((r) => r.sealed && r.phase === 2)!;
    await b.setCouncilBasis(id, one[0]!.n, "b1");
    expect(pageOf(b, title).task.council!.basisTurn).toBe(one[0]!.n);
    await b.setCouncilBasis(id, null, "b2");
    expect(pageOf(b, title).task.council!.basisTurn).toBeNull();
    await expect(b.setCouncilBasis(id, two.n, "b3")).rejects.toMatchObject({ code: "BAD_BASIS" });
    await expect(b.setCouncilBasis(id, 9999, "b4")).rejects.toMatchObject({ code: "BAD_BASIS" });
    const work = createDemoTasks({ now: Date.now(), seed: "all" });
    await expect(work.setCouncilBasis(idOf(work, "Lisbon in March"), 1, "b5")).rejects.toMatchObject({ code: "NOT_COUNCIL" });
    await b.stop(id, "st");
    await expect(b.setCouncilBasis(id, one[0]!.n, "b6")).rejects.toMatchObject({ code: "TASK_ENDED" });
  });

  it("log rows carry sealed and phase; Parley's own phase rows are not sealed answers", () => {
    const rows = pageOf(createDemoTasks({ now: Date.now(), seed: "council-2" }), "Rent or buy the camera").log;
    expect(rows.filter((r) => r.sealed).every((r) => r.phase === 1 || r.phase === 2)).toBe(true);
    expect(rows.find((r) => r.kind === "phase")).toMatchObject({ actor: "parley", sealed: false });
  });

  it("tasks.card serves counts only: the card needs no other read", () => {
    const card = cardOf(createDemoTasks({ now: Date.now(), seed: "council-2" }), "Rent or buy the camera");
    expect(card.council).toEqual({ phase: 2, phaseEndsAt: expect.any(Number), askEachRound: false, waitingForRound: false, answered: 1, expected: 2 });
    expect(JSON.stringify(card)).not.toMatch(/camera, because|I would buy/);
  });
});

describe("the live adapter", () => {
  function stub() {
    const mutation = jest.fn(async () => ({ taskId: "tasks:1", status: "running", waitReason: null, deduped: false }));
    return { client: { query: jest.fn(), mutation, watchQuery: jest.fn() }, mutation };
  }

  it("creates a council with its type and askEachRound, and sends no turns or checkpoint (the budget is 2N + 1)", async () => {
    const { client, mutation } = stub();
    await createLiveTasks(client as never, "tok").create(draft({ askEachRound: true }), "rooms:1", "c-1");
    const [ref, args] = mutation.mock.calls[0] as unknown as [never, Record<string, unknown>];
    expect(getFunctionName(ref)).toBe("tasks:create");
    expect(args).toEqual({ sessionToken: "tok", clientId: "c-1", roomId: "rooms:1", title: "Which tool?", goal: "Which backup tool should I use?", type: "council", members: [{ participant: "muse" }, { participant: "instinct" }, { participant: "duet" }], lead: "instinct", askEachRound: true, deadlineMs: 4 * 3_600_000 });
  });

  it("still creates a work task as before", async () => {
    const { client, mutation } = stub();
    await createLiveTasks(client as never, "tok").create(draft({ type: "work" }), null, "c-2");
    const args = (mutation.mock.calls[0] as unknown as [never, Record<string, unknown>])[1];
    expect(args).toMatchObject({ type: "work", turnsMax: 24, checkpointEvery: 8 });
    expect(args).not.toHaveProperty("askEachRound");
  });

  it("closes a round and sets and clears the basis with the session, the task and the clientId only", async () => {
    const { client, mutation } = stub();
    const live = createLiveTasks(client as never, "tok");
    await live.closeCouncilRound("tasks:1", "c-3");
    await live.setCouncilBasis("tasks:1", 4, "c-4");
    await live.setCouncilBasis("tasks:1", null, "c-5");
    const calls = mutation.mock.calls as unknown as [never, Record<string, unknown>][];
    expect(getFunctionName(calls[0]![0])).toBe("tasks:closeCouncilRound");
    expect(calls[0]![1]).toEqual({ sessionToken: "tok", clientId: "c-3", taskId: "tasks:1" });
    expect(getFunctionName(calls[1]![0])).toBe("tasks:setCouncilBasis");
    expect(calls[1]![1]).toEqual({ sessionToken: "tok", clientId: "c-4", taskId: "tasks:1", turn: 4 });
    expect(calls[2]![1]).toEqual({ sessionToken: "tok", clientId: "c-5", taskId: "tasks:1", turn: null });
  });

  it("passes the card's council counts through untouched", () => {
    const council = { phase: 2, phaseEndsAt: 5, askEachRound: false, waitingForRound: false, answered: 1, expected: 2 };
    const client = { query: jest.fn(), mutation: jest.fn(), watchQuery: jest.fn(() => ({ localQueryResult: () => ({ taskId: "tasks:1", title: "t", status: "running", waitReason: null, line: "", done: 0, total: 0, budget: {}, deadlineAt: 0, steps: [], council }), onUpdate: () => () => undefined })) };
    let seen: TaskCardView | null = null;
    createLiveTasks(client as never, "tok").watchCard("m1", (c) => (seen = c))();
    expect(seen!.council).toEqual(council);
  });
});
