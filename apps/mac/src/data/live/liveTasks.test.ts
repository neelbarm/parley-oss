// Ownership: the live Tasks port against a fake Convex client — function names, the session token on every call, a clientId on each
// act, tolerant parsing of what comes back, and the server's own sentence as the error.
import { getFunctionName } from "convex/server";
import { describe, expect, it, vi } from "vitest";
import { LiveTasks } from "./liveTasks";

type Call = { name: string; args: Record<string, unknown> };

function fake(answer: (name: string, args: Record<string, unknown>) => unknown, fail?: unknown) {
  const calls: Call[] = [];
  const handlers = new Map<string, (v: unknown) => void>();
  const client = {
    onUpdate: (ref: never, args: Record<string, unknown>, cb: (v: unknown) => void) => {
      const name = getFunctionName(ref);
      calls.push({ name: `watch:${name}`, args });
      handlers.set(name, cb);
      return () => undefined;
    },
    mutation: async (ref: never, args: Record<string, unknown>) => {
      const name = getFunctionName(ref);
      calls.push({ name, args });
      if (fail) throw fail;
      return answer(name, args);
    },
    query: async (ref: never, args: Record<string, unknown>) => {
      const name = getFunctionName(ref);
      calls.push({ name, args });
      return answer(name, args);
    },
  };
  const port = new LiveTasks({ client: () => client as never, args: (e = {}) => ({ sessionToken: "FIXTURE_TOKEN", ...e }), onSessionInvalid: vi.fn() });
  return { port, calls, handlers };
}
const act = { taskId: "t1", status: "running", waitReason: null, deduped: false };

describe("LiveTasks", () => {
  it("reads and writes the two switches by their server names, with the session", async () => {
    const { port, calls, handlers } = fake(() => ({ enabled: true }));
    const seen: boolean[] = [];
    port.watchEnabled((v) => seen.push(v));
    handlers.get("tasks:enabled")!({ enabled: true });
    handlers.get("tasks:enabled")!({ nope: 1 });
    expect(seen).toEqual([true]);
    await port.setEnabled(true);
    await port.setAgentReads(false);
    port.watchAgentReads(() => undefined);
    expect(calls.map((c) => c.name)).toEqual(["watch:tasks:enabled", "tasks:setEnabled", "artifacts:setAgentReadsEnabled", "watch:artifacts:agentReadsEnabled"]);
    expect(calls.every((c) => c.args["sessionToken"] === "FIXTURE_TOKEN")).toBe(true);
    expect(calls[1]!.args["enabled"]).toBe(true);
    expect(calls[2]!.args["enabled"]).toBe(false);
  });

  it("keep from agents: watches agentAccess and sets keep", async () => {
    const { port, calls, handlers } = fake(() => ({ keepFromAgents: true }));
    const seen: Array<boolean | null> = [];
    port.watchKeep("a1", (v) => seen.push(v));
    handlers.get("artifacts:agentAccess")!({ keepFromAgents: true, policy: "open" });
    handlers.get("artifacts:agentAccess")!(null);
    expect(seen).toEqual([true, null]);
    await port.setKeep("a1", true);
    expect(calls.at(-1)).toEqual({ name: "artifacts:setKeepFromAgents", args: { sessionToken: "FIXTURE_TOKEN", artifactId: "a1", keep: true } });
  });

  it("each of the owner's acts reaches its own mutation with the task and the clientId", async () => {
    const { port, calls } = fake(() => act);
    await port.create({ clientId: "c0", roomId: "r1", title: "T", goal: "G", members: [{ participant: "duet" }, { participant: "muse" }], lead: "duet" });
    const ops = [
      { op: "start" },
      { op: "editBoard", edits: [{ op: "tick", stepId: "s1" }] },
      { op: "post", text: "hi", to: "muse" },
      { op: "nudge", participant: "muse" },
      { op: "reassign", participant: "duet", stepId: "s2" },
      { op: "extend", kind: "turns" },
      { op: "continue" },
      { op: "stop" },
      { op: "takeOver" },
      { op: "acceptResult", contentHash: "h" },
      { op: "sendBack", note: "n" },
      { op: "wrapUp" },
      { op: "paste", participant: "dots", text: "reply" },
    ] as const;
    for (const [i, o] of ops.entries()) {
      const r = await port.act({ ...o, taskId: "t1", clientId: `c${i + 1}` } as never);
      expect(r.taskId).toBe("t1");
    }
    expect(calls.map((c) => c.name)).toEqual([
      "tasks:create", "tasks:start", "tasks:editBoard", "tasks:post", "tasks:nudge", "tasks:reassign", "tasks:extend", "tasks:continue", "tasks:stop", "tasks:takeOver", "tasks:acceptResult", "tasks:sendBack", "tasks:wrapUp", "tasks:paste",
    ]);
    expect(calls[0]!.args).toMatchObject({ roomId: "r1", clientId: "c0", title: "T", lead: "duet" });
    expect(calls[1]!.args).toMatchObject({ taskId: "t1", clientId: "c1" });
    expect(calls[2]!.args["op"]).toBeUndefined();
    expect(calls[10]!.args).toMatchObject({ contentHash: "h" });
    expect(calls.slice(1).every((c) => typeof c.args["clientId"] === "string" && c.args["taskId"] === "t1")).toBe(true);
  });

  it("a refused act throws the server's own sentence, never an id or a stack", async () => {
    const err = Object.assign(new Error("[CONVEX M] Server Error ConvexError {...}"), { data: { code: "HASH_MISMATCH", message: "The result changed since you read it. Read it again before you accept it." } });
    const { port } = fake(() => act, err);
    await expect(port.act({ op: "acceptResult", taskId: "t1", clientId: "c", contentHash: "x" })).rejects.toThrow("The result changed since you read it. Read it again before you accept it.");
  });

  it("tasks.acceptResult goes out with the hash of the list the owner saw, and without one when none was given", async () => {
    const { port, calls } = fake(() => act);
    await port.act({ op: "acceptResult", taskId: "t1", clientId: "c1", contentHash: "h", releaseHash: "release-a,b" });
    expect(calls.at(-1)).toEqual({ name: "tasks:acceptResult", args: { sessionToken: "FIXTURE_TOKEN", taskId: "t1", clientId: "c1", contentHash: "h", releaseHash: "release-a,b" } });
    await port.act({ op: "acceptResult", taskId: "t1", clientId: "c2", contentHash: "h" });
    expect(calls.at(-1)!.args).toEqual({ sessionToken: "FIXTURE_TOKEN", taskId: "t1", clientId: "c2", contentHash: "h" });
  });

  it("RELEASE_HASH_REQUIRED reaches the caller as the server's sentence, the code kept in cause", async () => {
    const sentence = "This version of the app cannot accept a result safely. Update the app, then accept it.";
    const err = Object.assign(new Error("[CONVEX M] Server Error"), { data: { code: "RELEASE_HASH_REQUIRED", message: sentence } });
    const { port } = fake(() => act, err);
    await expect(port.act({ op: "acceptResult", taskId: "t1", clientId: "c", contentHash: "x" })).rejects.toMatchObject({ message: sentence, cause: err });
  });

  const BUDGET = { turnsMax: 8, turnsUsed: 1, writesMax: 4, writesUsed: 0 };

  it("a list is read row by row: a garbled row is dropped and its neighbours stay", () => {
    const { port, handlers } = fake(() => null);
    const lists: Array<Array<{ id: string }>> = [];
    port.watchList((l) => lists.push(l));
    handlers.get("tasks:list")!([
      { id: "a", roomId: "r", title: "A", status: "running", budget: BUDGET },
      { id: "bad", status: "no-such-status" },
      { id: "c", roomId: "r", title: "C", status: "review", budget: BUDGET },
    ]);
    expect(lists).toHaveLength(1);
    expect(lists[0]!.map((t) => t.id)).toEqual(["a", "c"]);
    // An answer that is not a list at all leaves what was on screen alone.
    handlers.get("tasks:list")!({ nope: true });
    expect(lists).toHaveLength(1);
  });

  it("a task the owner never started (a refused Start leaves a draft) is not listed", () => {
    const { port, handlers } = fake(() => null);
    const lists: Array<Array<{ id: string }>> = [];
    port.watchList((l) => lists.push(l));
    handlers.get("tasks:list")!([
      { id: "d", roomId: "r", title: "D", status: "draft", budget: BUDGET },
      { id: "t", roomId: "r", title: "T", status: "running", budget: BUDGET },
    ]);
    expect(lists[0]!.map((t) => t.id)).toEqual(["t"]);
  });

  it("the new fields are read with safe defaults: list steps and changed, card holder and stalled, thread outcome, member info", () => {
    const { port, handlers } = fake(() => null);
    const lists: Array<Array<Record<string, unknown>>> = [];
    port.watchList((l) => lists.push(l as never));
    handlers.get("tasks:list")!([
      { id: "t", roomId: "r", title: "T", status: "running", budget: BUDGET, steps: [{ id: "s1", text: "x", status: "weird" }], changed: true, ownerSeenAt: 5, resultArtifactId: "a1" },
      { id: "old", roomId: "r", title: "Old", status: "running", budget: BUDGET },
    ]);
    expect(lists[0]![0]).toMatchObject({ steps: [{ id: "s1", text: "x", status: "todo" }], changed: true, ownerSeenAt: 5, resultArtifactId: "a1" });
    expect(lists[0]![1]).toMatchObject({ steps: [], changed: false, ownerSeenAt: null, resultArtifactId: null });
    const cards: Array<Record<string, unknown> | null> = [];
    port.watchCard("m1", (c) => cards.push(c as never));
    handlers.get("tasks:card")!({ taskId: "t", title: "T", status: "running", budget: BUDGET, holder: "muse", stalled: { participant: "dots", since: 9 }, steps: [{ id: "s1", status: "done" }], members: ["duet", "muse"], resultAt: null });
    expect(cards[0]).toMatchObject({ holder: "muse", stalled: { participant: "dots", since: 9 }, steps: [{ id: "s1", status: "done" }], members: ["duet", "muse"] });
    const pages: Array<Record<string, unknown> | null> = [];
    port.watchTask("t", {}, (p) => pages.push(p as never));
    handlers.get("tasks:get")!({
      task: { id: "t", roomId: "r", status: "running", title: "T", budget: BUDGET, steps: [], changed: true, ownerSeenAt: null, resultArtifactId: "a9" },
      log: [{ n: 1, actor: "duet", kind: "handoff", messageId: "m7" }],
      thread: [{ id: "m7", seq: 1, author: "duet", authorType: "agent", text: "hi", outcome: "Duet handed step 4 to Muse." }],
      memberInfo: [{ participant: "muse", displayName: "Muse", mode: "poller", usualGapMs: 3_600_000 }, { participant: "dots", displayName: "Dots", mode: "ping", usualGapMs: null }],
    });
    const page = pages[0] as { task: Record<string, unknown>; log: Array<Record<string, unknown>>; thread: Array<Record<string, unknown>>; memberInfo: unknown[] };
    expect(page.task).toMatchObject({ changed: true, resultArtifactId: "a9" });
    expect(page.log[0]).toMatchObject({ messageId: "m7" });
    expect(page.thread[0]).toMatchObject({ outcome: "Duet handed step 4 to Muse." });
    expect(page.memberInfo).toHaveLength(2);
  });

  it("task and card reads are parsed tolerantly", () => {
    const { port, handlers } = fake(() => null);
    const cards: unknown[] = [];
    port.watchCard("m1", (c) => cards.push(c));
    handlers.get("tasks:card")!(null);
    expect(cards).toEqual([null]);
    const pages: unknown[] = [];
    port.watchTask("t", { beforeN: 5 }, (p) => pages.push(p));
    handlers.get("tasks:get")!({ task: { id: "t", roomId: "r", status: "review", title: "T", budget: BUDGET, steps: [{ id: "s1", text: "x", status: "weird" }] }, log: [{ n: 1, actor: "owner", kind: "start" }] });
    expect((pages[0] as { task: { steps: Array<{ status: string }> } }).task.steps[0]!.status).toBe("todo");
  });

  it("markSeen is a plain mutation with the task and no clientId", async () => {
    const { port, calls } = fake(() => null);
    await port.markSeen("t1");
    expect(calls[0]).toEqual({ name: "tasks:markSeen", args: { sessionToken: "FIXTURE_TOKEN", taskId: "t1" } });
  });

  it("the Ping text is read as a query and null when there is none", async () => {
    const { port, calls } = fake(() => ({ text: "Parley task: x", hasTurn: true }));
    expect(await port.pingText("t1", "dots")).toEqual({ text: "Parley task: x", hasTurn: true });
    expect(calls[0]).toEqual({ name: "tasks:pingText", args: { sessionToken: "FIXTURE_TOKEN", taskId: "t1", participant: "dots" } });
    const none = fake(() => null);
    expect(await none.port.pingText("t1", "dots")).toBeNull();
  });
});
