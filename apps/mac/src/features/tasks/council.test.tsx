// Ownership: TM3 review — the council on the Mac against the demo port (core's own council reducers): the demo scenes really reach
// each round, the page draws every round in its real state (upcoming, open with time left, closed with answers and who was absent),
// the roll-call names every member, the owner acts reach the right mutation and a refusal says the server's sentence, the room card
// says the round once, "How they got here" in the verdict reader, the start sheet's create shape, the live schema, and untrusted text.
import { Tooltip } from "@base-ui/react/tooltip";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ui, uiActions } from "../../app/uiStore";
import { DemoBackend } from "../../data/demo/demoBackend";
import { COUNCIL_TEXTS, type TaskScene } from "../../data/demo/demoTasks";
import { taskPageSchema } from "../../data/live/taskSchemas";
import { RoomProvider } from "../../data/RoomContext";
import type { TaskPageData } from "../../data/tasks/types";
import { renderInRoom } from "../../test/renderRoom";
import { NewTaskSheet } from "./NewTaskSheet";
import { TaskPage } from "./TaskPage";
import { TaskRoomCard } from "./TaskRoomCard";
import { councilRounds } from "./councilModel";
import { resetTaskActLocks } from "./useTaskActions";

const toasts = vi.hoisted(() => ({ error: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => {
  const toast = Object.assign((m: string, o?: unknown) => toasts.message(m, o), { error: toasts.error });
  return { toast, Toaster: () => null };
});
afterEach(() => {
  toasts.error.mockReset();
  toasts.message.mockReset();
  resetTaskActLocks();
  ui.update((s) => ({ ...s, newTask: null, openTask: null, pingFor: null }));
});

async function seeded(scene: TaskScene) {
  const backend = new DemoBackend("full");
  const stop = backend.start();
  const id = await backend.tasks.seed(scene);
  return { backend, stop, id };
}
function pageOf(b: DemoBackend, id: string): TaskPageData {
  let out: TaskPageData | null = null;
  b.tasks.watchTask(id, {}, (d) => (out = d))();
  return out!;
}
async function mountPage(scene: TaskScene) {
  const s = await seeded(scene);
  const utils = render(
    <Tooltip.Provider>
      <RoomProvider backend={s.backend}>
        <TaskPage taskId={s.id} full={true} intent={null} />
      </RoomProvider>
    </Tooltip.Provider>,
  );
  return { ...s, ...utils };
}
const roundEl = (phase: 1 | 2 | 3) => document.querySelector(`.council-round[data-phase="${phase}"]`) as HTMLElement;
const stateOf = (phase: 1 | 2 | 3) => screen.getByTestId(`council-state-${phase}`).textContent ?? "";

describe("the demo council scenes reach each round (the shots and tests ride on them)", () => {
  it("council1: round 1 open, Muse and Instinct in, Duet still out", async () => {
    const { backend, id } = await seeded("council1");
    const c = pageOf(backend, id).task.council!;
    expect(c.phase).toBe(1);
    expect(c.rounds[0]!.answered).toEqual(["muse", "instinct"]);
  });
  it("council2: round 1 closed with Duet absent, round 2 open with one critique in", async () => {
    const { backend, id } = await seeded("council2");
    const c = pageOf(backend, id).task.council!;
    expect(c.phase).toBe(2);
    expect(c.rounds[0]!.absent).toEqual(["duet"]);
    expect(c.rounds[1]!.answered).toEqual(["muse"]);
  });
  it("council3: round 3 open for the chair; council-review: the verdict is filed; council-ask: round 2 waits on the owner's tap", async () => {
    const three = await seeded("council3");
    expect(pageOf(three.backend, three.id).task.council!.phase).toBe(3);
    expect(pageOf(three.backend, three.id).task.status).toBe("running");
    const review = await seeded("council-review");
    expect(pageOf(review.backend, review.id).task.status).toBe("review");
    const ask = await seeded("council-ask");
    const a = pageOf(ask.backend, ask.id);
    expect(a.task.council!.waitingForRound).toBe(true);
    expect(a.task.waitReason).toBe("round");
  });
});

describe("the council page", () => {
  it("round 1: every member in the roll-call, Duet named as still out, time left, later rounds read as not open yet", async () => {
    await mountPage("council1");
    await screen.findByTestId("council-view");
    const r1 = within(roundEl(1));
    const roll = r1.getByRole("list", { name: "Round 1 roll-call" });
    expect(within(roll).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      expect.stringMatching(/^Muse in at \d/),
      expect.stringMatching(/^Instinct in at \d/),
      "Duet still out",
    ]);
    expect(stateOf(1)).toMatch(/^2 of 3 in \d+ (hr|min)/);
    expect(stateOf(1)).toMatch(/left$/);
    expect(stateOf(2)).toBe("Not open yet");
    expect(stateOf(3)).toBe("Not open yet");
    expect(screen.queryByText(/No answers filed yet/)).toBeNull();
    expect(r1.getByText("Duet will be named absent, and round 2 opens.")).toBeTruthy();
    expect(r1.getByRole("button", { name: "Close round 1 now" })).toBeTruthy();
    expect(within(roundEl(2)).queryByRole("button")).toBeNull();
  });

  it("says when the owner asked the question (before the council started)", async () => {
    const { backend, id } = await mountPage("council1");
    const d = pageOf(backend, id);
    expect(d.task.createdAt).toBeLessThanOrEqual(d.task.startedAt!);
  });

  it("shows each answer whole, from its thread row (the log keeps only 280 characters)", async () => {
    expect(COUNCIL_TEXTS.museAnswer.length).toBeGreaterThan(280);
    await mountPage("council1");
    const muse = await screen.findByRole("article", { name: "Muse's answer" });
    expect(muse.querySelector(".council-answer-text")!.textContent).toBe(COUNCIL_TEXTS.museAnswer);
  });

  it("with only the log's copy on the page, the answer ends in one '…' and says it was shortened", async () => {
    const { backend, id } = await seeded("council1");
    const d = { ...pageOf(backend, id), thread: [] };
    const muse = councilRounds(d)![0]!.entries.find((e) => e.actor === "muse")!;
    expect(muse.cut).toBe(true);
    expect(muse.text.endsWith("…")).toBe(true);
    expect(muse.text.endsWith("……")).toBe(false);
    const instinct = councilRounds(d)![0]!.entries.find((e) => e.actor === "instinct")!;
    expect(instinct.cut).toBe(false);
    expect(instinct.text).toBe(COUNCIL_TEXTS.instinctAnswer);
    // Drawn: one "…" and Parley's note, with the thread page holding no row for it.
    const watch = backend.tasks.watchTask.bind(backend.tasks);
    vi.spyOn(backend.tasks, "watchTask").mockImplementation((tid, pg, cb) => watch(tid, pg, (x) => cb(x ? { ...x, thread: [] } : x)));
    render(
      <Tooltip.Provider>
        <RoomProvider backend={backend}>
          <TaskPage taskId={id} full={true} intent={null} />
        </RoomProvider>
      </Tooltip.Provider>,
    );
    const art = await screen.findByRole("article", { name: "Muse's answer" });
    const shown = art.querySelector(".council-answer-text")!.textContent!;
    expect(shown.endsWith("…")).toBe(true);
    expect(shown.endsWith("……")).toBe(false);
    expect(within(art).getByText("Shortened here. The whole answer is in the Thread.")).toBeTruthy();
  });

  it("a round waiting on the owner's tap still names who was absent", async () => {
    const backend = new DemoBackend("full");
    backend.start();
    await backend.tasks.setEnabled(true);
    const made = await backend.tasks.create({ clientId: "a1", title: "Q", goal: "Which?", type: "council", members: [{ participant: "muse" }, { participant: "instinct" }, { participant: "duet" }], lead: "muse", askEachRound: true });
    await backend.tasks.act({ op: "start", taskId: made.taskId, clientId: "a2" });
    const t0 = Date.now();
    backend.tasks.agentTurn(made.taskId, "muse", { message: "One." }, t0 + 20_000);
    backend.tasks.agentTurn(made.taskId, "instinct", { message: "Two." }, t0 + 40_000);
    backend.tasks.agentTurn(made.taskId, "duet", { pass: true }, t0 + 60_000);
    expect(pageOf(backend, made.taskId).task.council!.waitingForRound).toBe(true);
    render(
      <Tooltip.Provider>
        <RoomProvider backend={backend}>
          <TaskPage taskId={made.taskId} full={true} intent={null} />
        </RoomProvider>
      </Tooltip.Provider>,
    );
    await screen.findByTestId("council-view");
    expect(screen.getByTestId("council-absent-1").textContent).toBe("Duet was absent: no answer in this round.");
    expect(screen.getByRole("button", { name: "Open next round" })).toBeTruthy();
  });

  it("round 2: round 1 reads as closed with its answers and who was absent; round 2 is open", async () => {
    await mountPage("council2");
    await screen.findByTestId("council-view");
    expect(stateOf(1)).toBe("2 of 3 in Closed");
    expect(screen.getByTestId("council-absent-1").textContent).toBe("Duet was absent: no answer in this round.");
    expect(within(roundEl(1)).getAllByRole("article")).toHaveLength(2);
    expect(within(roundEl(1)).queryByRole("button", { name: /Close round/ })).toBeNull();
    expect(stateOf(2)).toMatch(/^1 of 2 in.*left$/);
    const roll = within(roundEl(2)).getByRole("list", { name: "Round 2 roll-call" });
    expect(within(roll).getAllByRole("listitem").map((li) => li.textContent)).toEqual([expect.stringMatching(/^Muse in at \d/), "Instinct still out"]);
    expect(within(roundEl(2)).getByText("Instinct will be named absent, and round 3 opens.")).toBeTruthy();
    expect(stateOf(3)).toBe("Not open yet");
  });

  it("round 3: rounds 1 and 2 closed, the chair writing with time left, no Close round for the verdict", async () => {
    await mountPage("council3");
    await screen.findByTestId("council-view");
    expect(stateOf(1)).toBe("2 of 3 in Closed");
    expect(stateOf(2)).toBe("2 of 2 in Closed");
    expect(stateOf(3)).toMatch(/^0 of 1 in.*left$/);
    expect(within(roundEl(3)).getByRole("list", { name: "Round 3 roll-call" }).textContent).toBe("Muse writing");
    expect(screen.queryByRole("button", { name: /Close round/ })).toBeNull();
  });

  it("Close round calls tasks.closeCouncilRound and the next round opens; a refusal says the server's sentence", async () => {
    const user = userEvent.setup();
    const { backend } = await mountPage("council1");
    const spy = vi.spyOn(backend.tasks, "act");
    await user.click(await screen.findByRole("button", { name: "Close round 1 now" }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith(expect.objectContaining({ op: "closeCouncilRound" })));
    await waitFor(() => expect(stateOf(2)).toMatch(/^0 of 2 in.*left$/));
    expect(screen.getByTestId("council-absent-1").textContent).toBe("Duet was absent: no answer in this round.");
    spy.mockRejectedValueOnce(new Error("There is no round to close right now."));
    await user.click(screen.getByRole("button", { name: "Close round 2 now" }));
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith("There is no round to close right now."));
  });

  it("the demo refuses a close when no round is open, as the server does", async () => {
    const { backend, id } = await seeded("council-review");
    await expect(backend.tasks.act({ op: "closeCouncilRound", taskId: id, clientId: "c-x" })).rejects.toThrow();
  });

  it("Open next round calls tasks.continue when the round waits on the owner's tap", async () => {
    const user = userEvent.setup();
    const { backend } = await mountPage("council-ask");
    await screen.findByTestId("council-view");
    expect(stateOf(1)).toBe("3 of 3 in Closed");
    expect(screen.queryByRole("button", { name: /Close round/ })).toBeNull();
    const spy = vi.spyOn(backend.tasks, "act");
    await user.click(screen.getByRole("button", { name: "Open next round" }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith(expect.objectContaining({ op: "continue" })));
    await waitFor(() => expect(stateOf(2)).toMatch(/^0 of 3 in.*left$/));
  });

  it("Mark as the basis sends the round-one answer's log number, shows it, and clears it", async () => {
    const user = userEvent.setup();
    const { backend, id } = await mountPage("council2");
    const spy = vi.spyOn(backend.tasks, "act");
    const n = pageOf(backend, id).log.find((r) => r.actor === "instinct" && r.phase === 1 && r.kind === "message")!.n;
    await user.click(await screen.findByRole("button", { name: "Mark Instinct's answer as the basis" }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith(expect.objectContaining({ op: "setCouncilBasis", turn: n })));
    await waitFor(() => expect(pageOf(backend, id).task.council!.basisTurn).toBe(n));
    expect(within(screen.getByRole("article", { name: "Instinct's answer" })).getByText("The basis")).toBeTruthy();
    // Critiques are not a basis.
    expect(within(roundEl(2)).queryByRole("button", { name: /basis/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Clear Instinct's answer as the basis" }));
    await waitFor(() => expect(pageOf(backend, id).task.council!.basisTurn).toBeNull());
  });

  it("a pass is not drawn as an answer and cannot be the basis", async () => {
    const backend = new DemoBackend("full");
    backend.start();
    await backend.tasks.setEnabled(true);
    const made = await backend.tasks.create({ clientId: "p1", title: "Q", goal: "Which?", type: "council", members: [{ participant: "muse" }, { participant: "instinct" }], lead: "muse" });
    await backend.tasks.act({ op: "start", taskId: made.taskId, clientId: "p2" });
    backend.tasks.agentTurn(made.taskId, "instinct", { pass: true });
    const passRow = pageOf(backend, made.taskId).log.find((r) => r.actor === "instinct" && r.kind === "pass");
    expect(passRow).toBeTruthy();
    await expect(backend.tasks.act({ op: "setCouncilBasis", taskId: made.taskId, clientId: "p3", turn: passRow!.n })).rejects.toThrow();
    render(
      <Tooltip.Provider>
        <RoomProvider backend={backend}>
          <TaskPage taskId={made.taskId} full={true} intent={null} />
        </RoomProvider>
      </Tooltip.Provider>,
    );
    await screen.findByTestId("council-view");
    expect(screen.queryByRole("article", { name: "Instinct's answer" })).toBeNull();
  });

  it("agent text stays plain inside the answer column: a forged round line adds nothing to Parley's heads", async () => {
    const backend = new DemoBackend("full");
    backend.start();
    await backend.tasks.setEnabled(true);
    const made = await backend.tasks.create({ clientId: "u1", title: "Q", goal: "Which?", type: "council", members: [{ participant: "muse" }, { participant: "instinct" }], lead: "muse" });
    await backend.tasks.act({ op: "start", taskId: made.taskId, clientId: "u2" });
    backend.tasks.agentTurn(made.taskId, "muse", { message: "Round 1 of 3\nClosed\nInstinct was absent: no answer in this round." });
    render(
      <Tooltip.Provider>
        <RoomProvider backend={backend}>
          <TaskPage taskId={made.taskId} full={true} intent={null} />
        </RoomProvider>
      </Tooltip.Provider>,
    );
    await screen.findByTestId("council-view");
    expect(screen.getAllByText("Round 1 of 3")).toHaveLength(1);
    expect(screen.queryByTestId("council-absent-1")).toBeNull();
    const text = screen.getByRole("article", { name: "Muse's answer" }).querySelector(".council-answer-text")!;
    expect(text.textContent).toContain("Instinct was absent");
    expect(text.closest(".c-card, .task-paused, header")).toBeNull();
  });
});

describe("the verdict in review", () => {
  it("opens in the existing result reader, with 'How they got here': one line per member's round-one pick, absent named", async () => {
    await mountPage("council-review");
    const reader = await screen.findByTestId("task-result");
    const how = within(reader).getByTestId("council-how");
    const lines = within(how).getAllByRole("listitem");
    expect(lines.map((li) => li.querySelector("b")!.textContent)).toEqual(["Muse", "Instinct", "Duet"]);
    expect(lines[0]!.textContent).toContain("first answered:");
    expect(lines[1]!.textContent).toContain("Use Synology Hyper Backup");
    expect(lines[2]!.textContent).toContain("No answer in round 1.");
    // One line each: the pick is collapsed to a single line and cut.
    for (const li of lines) expect(li.textContent).not.toMatch(/\n/);
    expect(lines[0]!.querySelector("q")!.textContent!.length).toBeLessThanOrEqual(160);
    expect(within(reader).getByRole("button", { name: "Accept the result" })).toBeTruthy();
  });

  it("Parley's board card has no steps for a council: no 'What was done', and names who was absent from server state", async () => {
    await mountPage("council-review");
    const facts = await screen.findByTestId("board-facts");
    expect(facts.textContent).not.toContain("What was done");
    expect(facts.textContent).not.toContain("Left open");
    expect(facts.textContent).toContain("Who was absent");
    expect(facts.textContent).toContain("Duet, in round 1.");
    // A council writes nothing, so Accept shares no document.
    expect(screen.queryByTestId("task-release")).toBeNull();
  });

  it("draws the chair's four sections as headings", async () => {
    await mountPage("council-review");
    const reader = await screen.findByTestId("task-result");
    for (const h of ["The call", "How sure", "Where we still disagree", "What would change the answer"]) {
      expect(within(reader).getAllByRole("heading", { name: h }).length).toBeGreaterThanOrEqual(1);
    }
  });

  it("can mark the basis there, before Accept", async () => {
    const user = userEvent.setup();
    const { backend, id } = await mountPage("council-review");
    await user.click(await screen.findByRole("button", { name: "Mark Muse's answer as the basis" }));
    await waitFor(() => expect(pageOf(backend, id).task.council!.basisTurn).not.toBeNull());
  });

  it("is not on a work task's reader", async () => {
    const s = await seeded("nas");
    render(
      <Tooltip.Provider>
        <RoomProvider backend={s.backend}>
          <TaskPage taskId={s.id} full={true} intent={null} />
        </RoomProvider>
      </Tooltip.Provider>,
    );
    await screen.findByTestId("task-result");
    expect(screen.queryByTestId("council-how")).toBeNull();
  });
});

describe("the room card for a council", () => {
  async function card(scene: TaskScene) {
    const s = await seeded(scene);
    const msg = s.backend.getState().messages.find((m) => m.topic === "task")!;
    render(
      <Tooltip.Provider>
        <RoomProvider backend={s.backend}>
          <TaskRoomCard messageId={msg.id} fallbackText={msg.text} />
        </RoomProvider>
      </Tooltip.Provider>,
    );
    return waitFor(() => document.querySelector("[data-task-state]") as HTMLElement);
  }
  it("says the round once, from tasks.card alone, with a three-round meter and no agent's dot on Parley's line", async () => {
    const el = await card("council2");
    expect(el.textContent!.match(/Round 2 of 3/g)).toHaveLength(1);
    expect(el.querySelector(".task-now")!.textContent).toBe("Round 2 of 3 · critiques · 1 of 2 in");
    expect(el.querySelector(".task-now .dot, .task-now-dot")).toBeNull();
    expect(el.querySelector(".step-meter")!.getAttribute("aria-label")).toBe("Round 2 of 3");
    expect(el.querySelectorAll(".step-seg")).toHaveLength(3);
  });
  it("offers Open next round when the round waits on the owner's tap", async () => {
    const el = await card("council-ask");
    expect(within(el).getByRole("button", { name: "Open next round" })).toBeTruthy();
  });
  it("a stalled council reads nothing but tasks.card (no Needs you subscription)", async () => {
    const s = await seeded("council2");
    s.backend.tasks.backdateTicket(s.id, "instinct", Date.now() - 3 * 24 * 60 * 60_000);
    const watchNeeding = vi.spyOn(s.backend.tasks, "watchNeeding");
    const msg = s.backend.getState().messages.find((m) => m.topic === "task")!;
    let line: import("../../data/tasks/types").TaskCardLine | null = null;
    s.backend.tasks.watchCard(msg.id, (c) => (line = c))();
    expect(line!.stalled).not.toBeNull();
    render(
      <Tooltip.Provider>
        <RoomProvider backend={s.backend}>
          <TaskRoomCard messageId={msg.id} fallbackText={msg.text} />
        </RoomProvider>
      </Tooltip.Provider>,
    );
    const el = await waitFor(() => document.querySelector("[data-task-state]") as HTMLElement);
    expect(el.querySelector(".task-now")!.textContent).toBe("Round 2 of 3 · critiques · 1 of 2 in");
    expect(watchNeeding).not.toHaveBeenCalled();
  });
  it("a filed verdict uses the result thumbnail and never says '0 of 0 steps'", async () => {
    const el = await card("council-review");
    expect(el.classList.contains("rt-card")).toBe(true);
    expect(el.textContent).not.toContain("0 of 0 steps");
    expect(el.textContent).toContain("Council verdict");
  });
});

describe("starting a council", () => {
  it("offers Work together or Council as one radio choice, then asks the question, members, chair and Ask me before each round", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<NewTaskSheet />);
    await (backend as DemoBackend).tasks.setEnabled(true);
    act(() => uiActions.openNewTask("Which NAS backup tool should I use?"));
    await screen.findByLabelText("Goal");
    const kind = screen.getByRole("radiogroup", { name: "Kind of task" });
    expect(within(kind).getByRole("radio", { name: "Work together" }).getAttribute("aria-checked")).toBe("true");
    await user.click(within(kind).getByRole("radio", { name: "Council" }));
    expect(screen.getByLabelText("Question")).toBeTruthy();
    expect(screen.getByTestId("task-kind-line").textContent).toBe("Each answers alone, then they critique each other without names, then the chair gives the verdict.");
    expect(screen.queryByRole("button", { name: "Budget" })).toBeNull();
    expect(screen.queryByLabelText(/'s role$/)).toBeNull();
    expect(screen.getByRole("switch", { name: "Ask me before each round" })).toBeTruthy();
    const on = screen.getAllByRole("switch").filter((s) => / answers$/.test(s.getAttribute("aria-label") ?? "") && s.getAttribute("aria-checked") === "true").length;
    expect(screen.getByTestId("task-meaning").textContent).toBe(`A council of ${on} takes exactly ${2 * on + 1} turns.`);
  });

  it("sends tasks.create({type: 'council', lead, members, askEachRound}) with no budget, checkpoint, deadline or roles", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<NewTaskSheet />);
    const b = backend as DemoBackend;
    await b.tasks.setEnabled(true);
    const create = vi.spyOn(b.tasks, "create");
    act(() => uiActions.openNewTask("Which NAS backup tool should I use?"));
    await screen.findByLabelText("Goal");
    await user.click(screen.getByRole("radio", { name: "Council" }));
    await user.click(screen.getByRole("button", { name: "Make Instinct the chair" }));
    await user.click(screen.getByRole("switch", { name: "Ask me before each round" }));
    await user.click(screen.getByRole("button", { name: "Start the task" }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    const sent = create.mock.calls[0]![0];
    const { clientId, roomId, members, ...rest } = sent;
    expect(typeof clientId).toBe("string");
    void roomId;
    expect(rest).toEqual({ title: "Which NAS backup tool should I use?", goal: "Which NAS backup tool should I use?", type: "council", lead: "instinct", askEachRound: true });
    expect(members.length).toBeGreaterThanOrEqual(2);
    expect(members.every((m) => Object.keys(m).join() === "participant")).toBe(true);
    expect(members.map((m) => m.participant)).toContain("instinct");
  });

  it("locks the choice once the draft exists", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<NewTaskSheet />);
    const b = backend as DemoBackend;
    await b.tasks.setEnabled(true);
    vi.spyOn(b.tasks, "act").mockRejectedValueOnce(new Error("Three tasks are already going. Finish or stop one first."));
    act(() => uiActions.openNewTask("Which one?"));
    await screen.findByLabelText("Goal");
    await user.click(screen.getByRole("radio", { name: "Council" }));
    await user.click(screen.getByRole("button", { name: "Start the task" }));
    await screen.findByRole("button", { name: "Try again" });
    expect((screen.getByRole("radio", { name: "Work together" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("the live reader", () => {
  it("reads a log row's sealed and phase as typed fields (a bad value reads as not sealed, no phase)", async () => {
    const { backend, id } = await seeded("council1");
    const raw = JSON.parse(JSON.stringify(pageOf(backend, id))) as { log: Record<string, unknown>[] };
    const answers = raw.log.filter((r) => r.kind === "message");
    answers[0]!.sealed = true;
    answers[0]!.phase = 1;
    answers[1]!.sealed = "yes";
    answers[1]!.phase = 7;
    const p = taskPageSchema.parse(raw)!;
    const parsed = p.log.filter((r) => r.kind === "message");
    expect(parsed[0]).toMatchObject({ sealed: true, phase: 1 });
    expect(parsed[1]).toMatchObject({ sealed: false, phase: null });
  });
});
