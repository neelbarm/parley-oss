// Ownership: The demo Tasks backend runs core's rules: create ranges, Start, the owner's board edits, Continue, Give more, Hand to…, Wrap up,
// Accept (hash-bound), Send back, Stop, Paste, the switches, Keep from agents, and one act per clientId.
import { createDemoTasks } from "../data/tasks/demo";
import type { TaskCardView, TaskDraft, TaskListItem, TaskNeedingRow, TaskPage, TasksBackend } from "../data/tasks/types";
import { TaskError } from "../data/tasks/types";

const NOW = Date.parse("2026-12-09T09:00:00");
const draft = (over: Partial<TaskDraft> = {}): TaskDraft => ({ title: "Trip", goal: "Plan a trip", members: [{ participant: "duet" }, { participant: "muse" }], lead: "duet", turnsMax: 24, checkpointEvery: 8, deadlineMs: 86_400_000, ...over });
/** The first value a subscription gives (it answers on subscribe), then it lets go. */
function snap<T>(sub: (cb: (v: T) => void) => () => void): T {
  let v: T | undefined;
  const off = sub((x) => {
    v = x;
  });
  off();
  return v as T;
}
const page = async (b: TasksBackend, id: string): Promise<TaskPage | null> => snap<TaskPage | null>((cb) => b.watchPage(id, cb));
const list = async (b: TasksBackend) => snap<TaskListItem[]>((cb) => b.watchList(null, cb));
const needing = async (b: TasksBackend) => snap<TaskNeedingRow[]>((cb) => b.watchNeeding(cb));
const flag = async (b: TasksBackend, which: "enabled" | "reads") => snap<boolean>((cb) => (which === "enabled" ? b.watchEnabled(cb) : b.watchAgentReads(cb)));
const card = async (b: TasksBackend, id: string) => snap<TaskCardView | null>((cb) => b.watchCard(id, cb));
const fails = async (p: Promise<unknown>, code: string) => {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(TaskError);
  expect((e as TaskError).code).toBe(code);
  return e as TaskError;
};

describe("demo tasks: switches and the off state", () => {
  it("starts off, refuses create and start while off, and turns on", async () => {
    const b = createDemoTasks({ now: NOW });
    expect(await flag(b, "enabled")).toBe(false);
    const e = await fails(b.create(draft(), null, "c1"), "TASKS_OFF");
    expect(e.message).toBe("Tasks are switched off.");
    await b.setEnabled(true);
    expect(await flag(b, "enabled")).toBe(true);
    await expect(b.create(draft(), null, "c2")).resolves.toMatchObject({ status: "draft" });
  });
  it("agent reads default off and flip", async () => {
    const b = createDemoTasks({ now: NOW });
    expect(await flag(b, "reads")).toBe(false);
    await b.setAgentReads(true);
    expect(await flag(b, "reads")).toBe(true);
  });
  it("keeps a document from agents and lets it go", async () => {
    const b = createDemoTasks({ now: NOW });
    expect(await b.keepFromAgents("memo")).toBe(false);
    expect(await b.setKeepFromAgents("memo", true)).toBe(true);
    expect(await b.keepFromAgents("memo")).toBe(true);
    expect(await b.setKeepFromAgents("memo", false)).toBe(false);
  });
});

describe("demo tasks: create and start", () => {
  it("refuses a sheet outside the ranges with the server's sentences", async () => {
    const b = createDemoTasks({ now: NOW, enabled: true });
    await fails(b.create(draft({ turnsMax: 3 }), null, "a"), "TURNS");
    await fails(b.create(draft({ members: [{ participant: "duet" }] }), null, "b"), "VALIDATION_ERROR");
    await fails(b.create(draft({ lead: "dots" }), null, "c"), "LEAD");
    await fails(b.create(draft({ deadlineMs: 1000 }), null, "d"), "DEADLINE");
  });
  it("create then start writes a card, a ticket for the lead and a log line; a repeated clientId is the same act (the UI keeps its id for a retry, see tasksFixes)", async () => {
    const b = createDemoTasks({ now: NOW, enabled: true });
    const cards: string[] = [];
    b.demo!.onCard((c) => cards.push(c.messageId));
    const made = await b.create(draft(), null, "create-1");
    expect(made.status).toBe("draft");
    expect((await b.create(draft(), null, "create-1")).deduped).toBe(true);
    const started = await b.start(made.taskId, "start-1");
    expect(started.status).toBe("running");
    expect(cards).toHaveLength(1);
    const p = (await page(b, made.taskId))!;
    expect(p.tickets.map((t) => t.participant)).toEqual(["duet"]);
    expect(p.log[0]!.sentence).toMatch(/started the task/);
    expect(await card(b, cards[0]!)).toMatchObject({ title: "Trip", status: "running" });
    await fails(b.start(made.taskId, "start-2"), "NOT_DRAFT");
  });
  it("refuses a fourth active task", async () => {
    const b = createDemoTasks({ now: NOW, enabled: true });
    for (let i = 0; i < 3; i++) await b.start((await b.create(draft(), null, `c${i}`)).taskId, `s${i}`);
    const n = await b.create(draft(), null, "c9");
    await fails(b.start(n.taskId, "s9"), "RUNNING_CAP");
  });
});

describe("demo tasks: the owner's acts on a seeded task", () => {
  const seeded = (seed: "running" | "paused" | "spent" | "review" | "stalled") => createDemoTasks({ now: NOW, seed });
  const idOf = async (b: TasksBackend) => (await list(b))[0]!.id;

  it("edits the board: add, reword, tick, skip", async () => {
    const b = seeded("running");
    const id = await idOf(b);
    await b.editBoard(id, [{ op: "add", text: "Book the airport transfer" }], "e1");
    await b.editBoard(id, [{ op: "reword", stepId: "s6", text: "Write the plan on a page" }], "e2");
    await b.editBoard(id, [{ op: "tick", stepId: "s3" }], "e3");
    await b.editBoard(id, [{ op: "skip", stepId: "s5" }], "e4");
    const t = (await page(b, id))!.task;
    expect(t.steps).toHaveLength(7);
    expect(t.steps[5]!.text).toBe("Write the plan on a page");
    expect(t.steps[2]!.status).toBe("done");
    expect(t.steps[4]!.status).toBe("skipped");
    await fails(b.editBoard(id, [{ op: "reword", stepId: "s99", text: "x" }], "e5"), "UNKNOWN_STEP");
  });
  it("continues a checkpoint, and hands a step to a member", async () => {
    const b = seeded("paused");
    const id = await idOf(b);
    expect((await page(b, id))!.task.waitTitle).toBe("8 turns in. Continue?");
    expect(await b.continueTask(id, "k1")).toMatchObject({ status: "waiting_owner" });
    // nobody holds the next step, so it stays paused until the owner hands it on
    const after = await b.reassign(id, "muse", "s4", "h1");
    expect(after.status).toBe("running");
    expect((await page(b, id))!.tickets[0]).toMatchObject({ participant: "muse", stepId: "s4" });
    await fails(b.reassign(id, "host", null, "h2"), "NOT_MEMBER");
  });
  it("gives more turns when the budget is spent, and wraps up", async () => {
    const b = seeded("spent");
    const id = await idOf(b);
    await fails(b.reassign(id, "duet", null, "h"), "BUDGET_SPENT");
    const r = await b.extend(id, "turns", "x1");
    // More turns, but nobody holds the next step (its tickets are gone), so it still waits for the owner: core's rule.
    expect(r).toMatchObject({ status: "waiting_owner", waitReason: "nobody" });
    expect((await page(b, id))!.task.budget.turnsMax).toBe(36);
    const w = await b.wrapUp(id, "w1");
    expect(w.status).toBe("running");
    expect((await page(b, id))!.tickets.some((t) => t.reason === "revise")).toBe(true);
  });
  it("accepts a result only for the hash the owner read, sends back, and stops", async () => {
    const b = seeded("review");
    const id = await idOf(b);
    const t = (await page(b, id))!.task;
    expect(t.result!.content).toMatch(/Quarterly taxes/);
    const rh = (await page(b, id))!.releaseHash;
    await fails(b.acceptResult(id, "stale", "a1", rh), "HASH_MISMATCH");
    expect((await b.acceptResult(id, t.result!.contentHash, "a2", rh)).status).toBe("done");
    const c = seeded("review");
    const cid = await idOf(c);
    expect((await c.sendBack(cid, "Shorter please", "s1")).status).toBe("running");
    expect((await page(c, cid))!.task.result).toBeNull();
    expect((await c.stop(cid, "st1")).status).toBe("stopped");
    await fails(c.continueTask(cid, "k"), "NOTHING_TO_CONTINUE");
  });
  it("takes it from here: closes a task in review with the board, no result, and a result card", async () => {
    const b = seeded("review");
    const id = await idOf(b);
    const r = await b.takeOver(id, "t1");
    expect(r.status).toBe("done");
    expect((await b.takeOver(id, "t1")).deduped).toBe(true);
    const t = (await page(b, id))!.task;
    expect(t).toMatchObject({ status: "done", endReason: "taken_over", result: null, resultArtifactId: "reading-result" });
    await fails(b.takeOver(id, "t2"), "NOT_ACTIVE");
  });
  it("stamps a page as seen, once, and the list and the page agree on `changed`", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "paused" });
    const id = await idOf(b);
    expect((await page(b, id))!.task).toMatchObject({ changed: true, ownerSeenAt: null });
    await b.markSeen(id);
    expect((await page(b, id))!.task.changed).toBe(false);
    expect((await list(b)).find((x) => x.id === id)).toMatchObject({ changed: false });
    await new Promise((r) => setTimeout(r, 5));
    await b.stop(id, "st");
    expect((await page(b, id))!.task.changed).toBe(true);
  });
  it("serves each member's reach and pairs a hand-off slip with its outcome sentence", async () => {
    const b = seeded("running");
    const id = await idOf(b);
    const p = (await page(b, id))!;
    expect(p.memberInfo!.find((m) => m.participant === "dots")).toMatchObject({ mode: "ping", usualGapMs: null });
    expect(p.memberInfo!.find((m) => m.participant === "muse")).toMatchObject({ mode: "poller" });
    expect(p.thread.find((r) => r.id === "th3")!.outcome).toBe("Duet handed step 4 to Muse.");
    expect(p.thread.find((r) => r.id === "th1")!.outcome).toBeNull();
    expect(p.log.find((r) => r.n === 4)!.messageId).toBe("th3");
  });
  it("the card is served in the live shape: no skipped steps, the holder only while running, and the result card once done", async () => {
    const b = createDemoTasks({ now: NOW, seed: "all" });
    const rows = await list(b);
    const lisbon = rows.find((r) => r.title === "Lisbon in March")!;
    const c = (await card(b, "task-card-" + lisbon.id))!;
    expect(c.steps).toEqual(["done", "done", "doing", "doing", "todo", "todo"]);
    expect(c.holder).toBe("duet");
    const taxes = rows.find((r) => r.title === "Quarterly taxes checklist")!;
    expect((await card(b, "task-card-" + taxes.id))!.holder).toBeNull();
    const reading = rows.find((r) => r.title === "Reading list for December")!;
    expect((await card(b, "task-card-" + reading.id))!.resultArtifactId).toBe("reading-result");
  });
  it("pastes Dots' reply only while it holds a turn, as a thread row logged 'pasted'", async () => {
    const b = seeded("stalled");
    const id = await idOf(b);
    await fails(b.paste(id, "duet", "hello", "p0"), "NO_TICKET");
    await b.paste(id, "dots", "Thank you all for a warm year.", "p1");
    const p = (await page(b, id))!;
    expect(p.thread.at(-1)).toMatchObject({ author: "dots", text: "Thank you all for a warm year." });
    expect(p.tickets.some((t) => t.participant === "dots")).toBe(false);
    expect(p.task.budget.turnsUsed).toBe(5);
  });
  it("posts to the task and refuses text with hidden characters", async () => {
    const b = seeded("running");
    const id = await idOf(b);
    await b.post(id, "Please keep it under 1,500.", "duet", "m1");
    expect((await page(b, id))!.thread.at(-1)).toMatchObject({ author: "owner", to: "duet" });
    await fails(b.post(id, "bad‮text", null, "m2"), "INVALID_TEXT");
  });
  it("lists what needs the owner, one row per task, and serves the ping text", async () => {
    const b = createDemoTasks({ now: NOW, seed: "all" });
    const rows = await needing(b);
    expect(rows.map((r) => r.kind).sort()).toEqual(["result", "stalled", "waiting", "waiting"]);
    expect(rows.find((r) => r.kind === "stalled")!.sentence).toMatch(/waits on Dots for step 3/);
    const ping = await b.pingText("task-news", "dots");
    expect(ping!.hasTurn).toBe(true);
    expect(ping!.text).toMatch(/Parley task: Newsletter draft/);
  });
  it("pages the log and counts refusals only", async () => {
    const b = seeded("running");
    const id = await idOf(b);
    const p = (await page(b, id))!;
    expect(p.refusedCount).toBe(0);
    expect(p.log.every((r) => r.kind !== "refused")).toBe(true);
    expect((await b.olderPage(id, { beforeN: 3 }))!.log.map((r) => r.n)).toEqual([1, 2]);
  });
});
