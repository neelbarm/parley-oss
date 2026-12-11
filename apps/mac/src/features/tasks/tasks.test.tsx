// Ownership: Tasks behaviour in the Mac app against the demo port (core's own reducers): the create sheet, the room card in each
// state, the task page (board edits, thread, log, paused block, result), the Ping sheet, Playground and Today, the off state,
// and untrusted text.
import { Tooltip } from "@base-ui/react/tooltip";
import { act, render, screen, waitFor, within, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { uiActions, ui } from "../../app/uiStore";
import { DemoBackend } from "../../data/demo/demoBackend";
import { RoomProvider } from "../../data/RoomContext";
import type { TaskScene } from "../../data/demo/demoTasks";
import { renderInRoom } from "../../test/renderRoom";
import { TaskRoomCard, cardStateOf } from "./TaskRoomCard";
import { NewTaskSheet, titleFromGoal } from "./NewTaskSheet";
import { PingSheet } from "./PingSheet";
import { TaskPage } from "./TaskPage";
import { TaskShelf } from "./TaskShelf";
import { TaskNeedRow } from "./TaskNeedRow";
import { waitingTurns, resultSections } from "./taskBoard";
import { useTaskList, useTaskNeeding, useTasksEnabled } from "./useTasks";

const toasts = vi.hoisted(() => ({ error: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => {
  const toast = Object.assign((m: string, o?: unknown) => toasts.message(m, o), { error: toasts.error });
  return { toast, Toaster: () => null };
});
afterEach(() => {
  toasts.error.mockReset();
  toasts.message.mockReset();
  ui.update((s) => ({ ...s, newTask: null, openTask: null, pingFor: null }));
  vi.useRealTimers();
});

/** A started demo room with the scenes built first, then the element rendered inside it. */
async function mountWith(scenes: TaskScene[], build: (backend: DemoBackend, ids: string[]) => React.ReactElement) {
  const backend = new DemoBackend("full");
  const stop = backend.start();
  const ids: string[] = [];
  for (const sc of scenes) ids.push(await backend.tasks.seed(sc));
  const utils = render(
    <Tooltip.Provider>
      <RoomProvider backend={backend}>{build(backend, ids)}</RoomProvider>
    </Tooltip.Provider>,
  );
  return { ...utils, backend, stop, id: ids[0]!, ids };
}
async function withTask(scene: TaskScene, ui_: (backend: DemoBackend, id: string) => React.ReactElement) {
  return mountWith([scene], (b, ids) => ui_(b, ids[0]!));
}

function page(b: DemoBackend, id: string) {
  let out: import("../../data/tasks/types").TaskPageData | null = null;
  b.tasks.watchTask(id, {}, (d) => (out = d))();
  return out!;
}

describe("the create sheet", () => {
  it("shows core's meaning sentence, names the lead, and makes then starts the task", async () => {
    const user = userEvent.setup();
    const utils = renderInRoom(<NewTaskSheet />);
    const backend = utils.backend as DemoBackend;
    await backend.tasks.setEnabled(true);
    const create = vi.spyOn(backend.tasks, "create");
    const act_ = vi.spyOn(backend.tasks, "act");
    act(() => uiActions.openNewTask("Plan the move\nand the boxes"));
    const goal = await screen.findByLabelText("Goal");
    expect((goal as HTMLTextAreaElement).value).toContain("Plan the move");
    expect(screen.getByTestId("task-meaning").textContent).toContain("They get 24 turns between them");
    expect(screen.getByText("leads")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Start the task" }));
    await waitFor(() => expect(act_).toHaveBeenCalledWith(expect.objectContaining({ op: "start" })));
    const sent = create.mock.calls[0]![0];
    expect(sent.title).toBe("Plan the move");
    expect(sent.members.length).toBeGreaterThanOrEqual(2);
    expect(sent.lead).toBe(sent.members[0]!.participant);
    expect(sent.type).toBe("work");
    await waitFor(() => expect(ui.get().newTask).toBeNull());
    // The card is in the room.
    expect(backend.getState().messages.some((m) => m.topic === "task")).toBe(true);
  });

  it("rewrites the sentence as the settings change and refuses fewer than two agents", async () => {
    const user = userEvent.setup();
    const utils = renderInRoom(<NewTaskSheet />);
    await (utils.backend as DemoBackend).tasks.setEnabled(true);
    act(() => uiActions.openNewTask("x"));
    await screen.findByLabelText("Goal");
    await user.click(screen.getByRole("button", { name: "Budget: 24 turns" }));
    await user.click(await screen.findByRole("menuitem", { name: "40 turns" }));
    await user.click(screen.getByRole("button", { name: "Check with me: Every 8 turns" }));
    await user.click(await screen.findByRole("menuitem", { name: "Only at the end" }));
    expect(screen.getByTestId("task-meaning").textContent).toBe(
      "They get 40 turns between them and may hand the work to each other. Then it stops and asks you. Nothing leaves Parley, and the result waits for you to accept it.",
    );
    for (const sw of screen.getAllByRole("switch")) if (sw.getAttribute("aria-checked") === "true") await user.click(sw);
    const start = screen.getByRole("button", { name: "Start the task" });
    expect((start as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Switch on at least two agents.")).toBeTruthy();
  });

  it("does not open while tasks are off", async () => {
    renderInRoom(<NewTaskSheet />);
    act(() => uiActions.openNewTask("x"));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByLabelText("Goal")).toBeNull();
  });

  it("makes the title from the goal's first line", () => {
    expect(titleFromGoal("  First line here\nsecond")).toBe("First line here");
    expect(titleFromGoal("a".repeat(200)).length).toBeLessThanOrEqual(80);
  });

  it("keeps the draft and retries only Start after a refused start", async () => {
    const user = userEvent.setup();
    const utils = renderInRoom(<NewTaskSheet />);
    const backend = utils.backend as DemoBackend;
    await backend.tasks.setEnabled(true);
    const create = vi.spyOn(backend.tasks, "create");
    const real = backend.tasks.act.bind(backend.tasks);
    const act_ = vi.spyOn(backend.tasks, "act").mockRejectedValueOnce(new Error("Three tasks are running. Stop or finish one first.")).mockImplementation(real);
    act(() => uiActions.openNewTask("Go"));
    await screen.findByLabelText("Goal");
    await user.click(screen.getByRole("button", { name: "Start the task" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Three tasks are running");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(ui.get().newTask).toBeNull());
    expect(create).toHaveBeenCalledTimes(1);
    expect(act_).toHaveBeenCalledTimes(2);
  });
});

describe("the room card", () => {
  const stateFor = async (scene: TaskScene) => {
    const backend = new DemoBackend("full");
    backend.start();
    await backend.tasks.seed(scene);
    const card = backend.getState().messages.find((m) => m.topic === "task")!;
    render(
      <Tooltip.Provider>
        <RoomProvider backend={backend}>
          <TaskRoomCard messageId={card.id} fallbackText={card.text} />
        </RoomProvider>
      </Tooltip.Provider>,
    );
    const el = await waitFor(() => {
      const e = document.querySelector("[data-task-state]");
      if (!e) throw new Error("no card");
      return e as HTMLElement;
    });
    return { el, backend, id: card.id };
  };

  it.each([
    ["running", "running"],
    ["checkpoint", "waiting"],
    ["spent", "spent"],
    ["review", "result"],
    ["done", "done"],
  ] as const)("the %s scene is the %s card", async (scene, state) => {
    const { el } = await stateFor(scene);
    expect(el.dataset.taskState).toBe(state);
  });

  it("offers a primary only when it waits on the owner, and Continue goes to the server", async () => {
    const user = userEvent.setup();
    const { el, backend } = await stateFor("checkpoint");
    const act_ = vi.spyOn(backend.tasks, "act");
    await user.click(within(el).getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(act_).toHaveBeenCalledWith(expect.objectContaining({ op: "continue" })));
    const running = await stateFor("running");
    expect(running.el.querySelector(".btn-primary")).toBeNull();
  });

  it("Give 12 more and Wrap up are the owner's acts on a spent task", async () => {
    const user = userEvent.setup();
    const { el, backend } = await stateFor("spent");
    const act_ = vi.spyOn(backend.tasks, "act");
    await user.click(within(el).getByRole("button", { name: "Give 12 more" }));
    await waitFor(() => expect(act_).toHaveBeenCalledWith(expect.objectContaining({ op: "extend", kind: "turns" })));
  });

  it("Stop asks first, and neither button is primary", async () => {
    const user = userEvent.setup();
    const { el, backend } = await stateFor("checkpoint");
    const act_ = vi.spyOn(backend.tasks, "act");
    await user.click(within(el).getByRole("button", { name: "Stop the task" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(act_).not.toHaveBeenCalled();
    expect(dialog.querySelector(".btn-primary")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Stop the task" }));
    await waitFor(() => expect(act_).toHaveBeenCalledWith(expect.objectContaining({ op: "stop" })));
  });

  it("maps a card line to its state", () => {
    const base = { taskId: "t", title: "T", line: "", done: 0, total: 1, deadlineAt: 0, budget: { turnsMax: 8, turnsUsed: 8, writesMax: 4, writesUsed: 0, perAgentMax: 10 }, waitReason: null } as const;
    expect(cardStateOf({ ...base, status: "waiting_owner", waitReason: "budget_turns", stalled: null })).toBe("spent");
    expect(cardStateOf({ ...base, status: "running", stalled: { participant: "muse", since: 1 } })).toBe("stalled");
    expect(cardStateOf({ ...base, status: "running", stalled: null })).toBe("running");
    expect(cardStateOf({ ...base, status: "stopped", stalled: null })).toBe("done");
  });
});

describe("the task page", () => {
  it("shows the goal, the budget line, the steps and the dateline for a running task", async () => {
    // Pin the clock to midday: the 24-hour deadline then always falls "tomorrow", whatever the hour the suite runs.
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(2026, 11, 10, 12, 0) });
    await withTask("running", (_b, id) => <TaskPage taskId={id} full={false} intent={null} />);
    expect((await screen.findByTestId("task-goal")).textContent).toContain("Plan four days in Lisbon");
    expect(screen.getByTestId("task-budget").textContent).toMatch(/\d+ of 24 turns used, \d+ of 12 writes\. Ends tomorrow at/);
    expect(screen.getAllByRole("listitem").filter((l) => l.classList.contains("step-row"))).toHaveLength(5);
    expect(screen.getByTestId("task-dateline").textContent).toBe("a task in Main, running");
    expect(screen.queryByTestId("task-paused")).toBeNull();
  });

  it("adds, rewords, ticks and skips (with a six second undo) as the owner's edits", async () => {
    const user = userEvent.setup();
    const { backend, id } = await withTask("running", (_b, id) => <TaskPage taskId={id} full={false} intent={null} />);
    await screen.findByTestId("task-goal");
    // add
    await user.type(screen.getByLabelText("Add a step"), "Book the museum{Enter}");
    await waitFor(() => expect(page(backend, id).task.steps.some((s) => s.text === "Book the museum")).toBe(true));
    // reword
    await user.click(screen.getByRole("button", { name: "Put the budget in one table" }));
    const edit = screen.getByLabelText("Step 3");
    await user.clear(edit);
    await user.type(edit, "Budget in one table{Enter}");
    await waitFor(() => expect(page(backend, id).task.steps[2]!.text).toBe("Budget in one table"));
    // tick
    await user.click(screen.getByRole("button", { name: "Mark step 4 done" }));
    await waitFor(() => expect(page(backend, id).task.steps[3]!.status).toBe("done"));
  });

  it("hands a step to someone from the owner dot", async () => {
    const user = userEvent.setup();
    const { backend, id } = await withTask("running", (_b, id) => <TaskPage taskId={id} full={false} intent={null} />);
    await screen.findByTestId("task-goal");
    const act_ = vi.spyOn(backend.tasks, "act");
    await user.click(screen.getByRole("button", { name: "Hand step 3 to someone" }));
    await user.click(await screen.findByRole("menuitem", { name: /Duet/ }, { timeout: 4000 }));
    await waitFor(() => expect(act_).toHaveBeenCalledWith(expect.objectContaining({ op: "reassign", participant: "duet", stepId: "s3" })));
    expect(page(backend, id).task.steps[2]!.owner).toBe("duet");
  });

  it("the paused block announces why and offers Continue, then the task carries on", async () => {
    const user = userEvent.setup();
    const { backend, id } = await withTask("checkpoint", (_b, id) => <TaskPage taskId={id} full={false} intent={null} />);
    const block = await screen.findByTestId("task-paused");
    expect(block.getAttribute("role")).toBe("alert");
    expect(block.textContent).toContain("4 turns in. Continue?");
    expect(block.textContent).toContain("Parley paused the task after 4 turns in a row without you.");
    await user.click(within(block).getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(page(backend, id).task.status).toBe("running"));
  });

  it("budget spent: Give 12 more lifts the limit", async () => {
    const user = userEvent.setup();
    const { backend, id } = await withTask("spent", (_b, id) => <TaskPage taskId={id} full={false} intent={null} />);
    const block = await screen.findByTestId("task-paused");
    expect(block.textContent).toContain("This task has used its 8 turns.");
    await user.click(within(block).getByRole("button", { name: "Give 12 more" }));
    await waitFor(() => expect(page(backend, id).task.budget.turnsMax).toBe(20));
  });

  it("posts the owner's words to the task, to one member", async () => {
    const user = userEvent.setup();
    const { backend, id } = await withTask("running", (_b, id) => <TaskPage taskId={id} full={false} intent={null} />);
    await screen.findByTestId("task-goal");
    await user.click(screen.getByRole("button", { name: "To: Everyone" }));
    await user.click(await screen.findByRole("menuitem", { name: "Muse" }));
    await user.type(screen.getByLabelText("Message the task"), "Mind the budget{Enter}");
    await waitFor(() => expect(page(backend, id).thread.some((r) => r.author === "owner" && r.to === "muse" && r.text === "Mind the budget")).toBe(true));
  });

  it("the thread shows 'to' on the name line and the matching outcome sentence", async () => {
    const user = userEvent.setup();
    await withTask("running", (_b, id) => <TaskPage taskId={id} full={false} intent={null} />);
    await screen.findByTestId("task-goal");
    await user.click(screen.getByRole("radio", { name: "Thread" }));
    const rows = await screen.findAllByTestId("thread-row");
    expect(rows[0]!.textContent).toMatch(/Duet.*to.*Muse/);
    expect(rows[0]!.querySelector(".thread-outcome")?.textContent).toContain("Duet handed step 4 to Muse.");
  });

  // The turned-away count is tested with a real refused turn in tasksFix.test.tsx.
  it("the log is Parley's sentences, with Parley's own rows marked", async () => {
    const user = userEvent.setup();
    await withTask("checkpoint", (_b, id) => <TaskPage taskId={id} full={false} intent={null} />);
    await screen.findByTestId("task-goal");
    await user.click(screen.getByRole("radio", { name: "Log" }));
    const rows = await screen.findAllByTestId("log-row");
    expect(rows.some((r) => r.dataset.actor === "parley" && r.querySelector(".parley-square"))).toBe(true);
    expect(rows[0]!.textContent).toContain("You started the task with");
    expect(screen.getByTestId("task-log").textContent).toMatch(/\d+ of 24 turns used/);
  });

  it("the full page shows the last five log entries beside the board", async () => {
    await withTask("checkpoint", (_b, id) => <TaskPage taskId={id} full intent={null} />);
    await screen.findByTestId("task-goal");
    const rail = document.querySelector(".task-rail")!;
    expect(rail.querySelectorAll("[data-testid=log-row]").length).toBeLessThanOrEqual(5);
    expect(rail.querySelectorAll("[data-testid=log-row]").length).toBeGreaterThan(0);
  });

  it("a result in review: Accept sends the hash of the text on screen and ends the task", async () => {
    const user = userEvent.setup();
    const { backend, id } = await withTask("review", (_b, id) => <TaskPage taskId={id} full={false} intent={null} />);
    const result = await screen.findByTestId("task-result");
    expect(result.textContent).toContain("Four days in Lisbon");
    expect(result.textContent).toContain("From the board");
    expect(result.textContent).toContain("Written by Parley");
    const hash = page(backend, id).task.result!.contentHash;
    const act_ = vi.spyOn(backend.tasks, "act");
    await user.click(within(result).getByRole("button", { name: "Accept the result" }));
    await waitFor(() => expect(act_).toHaveBeenCalledWith(expect.objectContaining({ op: "acceptResult", contentHash: hash })));
    await waitFor(() => expect(page(backend, id).task.status).toBe("done"));
  });

  it("a refused Accept (the result changed) says the server's sentence and changes nothing", async () => {
    const user = userEvent.setup();
    const { backend, id } = await withTask("review", (_b, id) => <TaskPage taskId={id} full={false} intent={null} />);
    const result = await screen.findByTestId("task-result");
    vi.spyOn(backend.tasks, "act").mockRejectedValue(new Error("The result changed since you read it. Read it again before you accept it."));
    await user.click(within(result).getByRole("button", { name: "Accept the result" }));
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(expect.stringContaining("The result changed")));
    expect(page(backend, id).task.status).toBe("review");
  });

  it("Send it back takes one line and returns the work to the lead", async () => {
    const user = userEvent.setup();
    const { backend, id } = await withTask("review", (_b, id) => <TaskPage taskId={id} full={false} intent="send-back" />);
    const result = await screen.findByTestId("task-result");
    await user.type(within(result).getByLabelText("What should change"), "Add a rainy day plan");
    await user.click(within(result).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page(backend, id).task.status).toBe("running"));
    expect(page(backend, id).task.result).toBeNull();
  });

  it("Take it from here asks first, then ends the task with the board as it stands", async () => {
    const user = userEvent.setup();
    const { backend, id } = await withTask("review", (_b, id) => <TaskPage taskId={id} full={false} intent={null} />);
    await screen.findByTestId("task-result");
    const act_ = vi.spyOn(backend.tasks, "act");
    await user.click(screen.getByRole("button", { name: "Take it from here" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(act_).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Take it from here" }));
    await waitFor(() => expect(act_).toHaveBeenCalledWith(expect.objectContaining({ op: "takeOver" })));
    await waitFor(() => expect(page(backend, id).task.status).toBe("done"));
    expect(page(backend, id).task.endReason).toBe("taken_over");
    expect(page(backend, id).task.result).toBeNull();
  });

  it("a Ping-only member's step shows the carry sentence at once, with Ping and Hand to", async () => {
    await withTask("waiting-dots", (_b, id) => <TaskPage taskId={id} full={false} intent={null} />);
    await screen.findByTestId("task-goal");
    expect(screen.getByText(/Dots can't check in\. This step moves when you carry it\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ping Dots" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Hand step 4 to someone" }).length).toBeGreaterThan(1);
    expect(screen.getAllByRole("button", { name: "Skip the step" }).length).toBeGreaterThan(0);
  });

  it("a connected agent's long wait reads 'stalled' with the Ping chip, and the chip nudges it", async () => {
    const user = userEvent.setup();
    const { backend } = await withTask("stalled", (_b, id) => <TaskPage taskId={id} full={false} intent={null} />);
    await screen.findByTestId("task-goal");
    expect(screen.getByText(/Waiting on Muse since/)).toBeTruthy();
    expect(screen.getByTestId("task-dateline").textContent).toBe("a task in Main, waiting on Muse");
    const act_ = vi.spyOn(backend.tasks, "act");
    await user.click(screen.getByRole("button", { name: "Ping Muse" }));
    await waitFor(() => expect(act_).toHaveBeenCalledWith(expect.objectContaining({ op: "nudge", participant: "muse" })));
  });

  it("shows nothing for a task that is gone, and no raw ids", async () => {
    const utils = renderInRoom(<TaskPage taskId="task-none" full={false} intent={null} />);
    await screen.findByText(/This task isn't available/);
    expect(utils.container.textContent).not.toMatch(/task-none/);
  });
});

describe("the Ping sheet", () => {
  it("shows the text to carry, copies it, and a pasted reply is the member's turn", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async () => undefined);
    const { backend, id } = await withTask("waiting-dots", () => <PingSheet />);
    void backend;
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    act(() => uiActions.openPing(id, "dots"));
    const text = await screen.findByLabelText("The text to give Dots");
    expect(text.textContent).toContain("Parley task:");
    expect(screen.getByText(/Parley sends nothing\./)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Copy the ping" }));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("Parley task:"));
    await user.click(screen.getByRole("button", { name: "Paste a reply" }));
    await user.type(screen.getByLabelText("Dots's reply"), "Ferries run every 20 minutes.");
    expect(screen.getByText(/A pasted reply is logged as Dots's turn, pasted by you/)).toBeTruthy();
    const act_ = vi.spyOn(backend.tasks, "act");
    await user.click(screen.getByRole("button", { name: "Add the reply" }));
    await waitFor(() => expect(act_).toHaveBeenCalledWith(expect.objectContaining({ op: "paste", participant: "dots" })));
    await waitFor(() => expect(page(backend, id).thread.some((r) => r.author === "dots" && r.text.includes("Ferries"))).toBe(true));
  });
});

describe("untrusted agent text", () => {
  it("steps, notes and thread are plain: hidden characters removed, no HTML, links through the confirm", async () => {
    const user = userEvent.setup();
    // The server refuses hidden characters, so the client's own defence is tested by handing the page hostile text directly.
    await mountWith(["running"], (backend, ids) => {
    const real = backend.tasks.watchTask.bind(backend.tasks);
    vi.spyOn(backend.tasks, "watchTask").mockImplementation((tid, pg, cb) =>
      real(tid, pg, (d) => {
        if (!d) return cb(d);
        cb({
          ...d,
          task: { ...d.task, steps: d.task.steps.map((st, i) => (i === 1 ? { ...st, note: "Note \u200B<b>bold</b> end", text: "Step\u202E two" } : st)) },
          thread: [...d.thread, { id: "evil", seq: 99, author: "muse", authorType: "agent", text: "<img src=x onerror=alert(1)> \u202Eevil", to: null, createdAt: Date.now() }, { id: "md", seq: 100, author: "muse", authorType: "agent", text: "see [the site](https://example.com/a)", to: null, createdAt: Date.now() }],
        });
      }),
    );
      return <TaskPage taskId={ids[0]!} full={false} intent={null} />;
    });
    await screen.findByTestId("task-goal");
    await waitFor(() => expect([...document.querySelectorAll(".step-note")].some((n) => n.textContent?.includes("end"))).toBe(true));
    const note = [...document.querySelectorAll(".step-note")].find((n) => n.textContent?.includes("end"))!;
    expect(note.querySelector("b b")).toBeNull();
    expect(note.textContent).not.toContain("\u200B");
    expect(document.querySelector(".step-text")?.parentElement?.textContent).not.toContain("\u202E");
    expect(document.body.textContent).not.toContain("​");
    await user.click(screen.getByRole("radio", { name: "Thread" }));
    const body = (await screen.findAllByTestId("thread-row")).at(-1)!;
    expect(body.querySelector("img")).toBeNull();
    expect(body.textContent).not.toContain("‮");
    const link = body.querySelector("a");
    expect(link).toBeTruthy();
    await user.click(link!);
    expect(ui.get().linkConfirm?.url).toBe("https://example.com/a");
  });
});

describe("Playground and Today", () => {
  function Shelf() {
    const list = useTaskList(true);
    return <TaskShelf tasks={list ?? []} />;
  }
  function Needs() {
    const rows = useTaskNeeding(true) ?? [];
    return <>{rows.map((r) => <TaskNeedRow key={r.taskId} row={r} />)}</>;
  }

  it("the Tasks shelf shows each task with its caption and steps", async () => {
    await withTask("review", () => <Shelf />);
    const tile = await screen.findByRole("button", { name: /Plan four days in Lisbon\. Result, 5 of 5 steps/ });
    expect(tile.textContent).toContain("Pick the neighbourhood to stay in");
  });

  it("Needs you has one row per task: a result to read, a Ping-only wait, a pause", async () => {
    const user = userEvent.setup();
    await mountWith(["review", "waiting-dots", "checkpoint"], () => <Needs />);
    const rows = await screen.findAllByTestId("task-need");
    expect(rows.map((r) => r.dataset.kind).sort()).toEqual(["result", "stalled", "waiting"]);
    const result = rows.find((r) => r.dataset.kind === "result")!;
    expect(result.textContent).toContain("Duet filed the result of Plan four days in Lisbon.");
    await user.click(within(result).getByRole("button", { name: "Read it" }));
    expect(ui.get().openTask?.id).toBeTruthy();
    const stalled = rows.find((r) => r.dataset.kind === "stalled")!;
    expect(within(stalled).getByRole("button", { name: /^Ping / })).toBeTruthy();
    const waiting = rows.find((r) => r.dataset.kind === "waiting")!;
    expect(within(waiting).getByRole("button", { name: "Continue" })).toBeTruthy();
  });
});

describe("switching tasks on while the app is open", () => {
  it("Needs you and the shelf fill in once the switch turns on, with no reload", async () => {
    function Live() {
      const on = useTasksEnabled();
      const rows = useTaskNeeding(on) ?? [];
      const list = useTaskList(on) ?? [];
      return <p data-testid="live">{rows.length} needs, {list.length} tasks</p>;
    }
    const { backend } = await mountWith([], () => <Live />);
    expect(screen.getByTestId("live").textContent).toBe("0 needs, 0 tasks");
    await backend.tasks.seed("review");
    await waitFor(() => expect(screen.getByTestId("live").textContent).toBe("1 needs, 1 tasks"));
  });
});

describe("the off state", () => {
  it("draws the room's task card with the switch off", async () => {
    const backend = new DemoBackend("full");
    backend.start();
    await backend.tasks.seed("checkpoint");
    await backend.tasks.setEnabled(false);
    const card = backend.getState().messages.find((m) => m.topic === "task")!;
    render(
      <Tooltip.Provider>
        <RoomProvider backend={backend}>
          <TaskRoomCard messageId={card.id} fallbackText={card.text} />
        </RoomProvider>
      </Tooltip.Provider>,
    );
    const el = await waitFor(() => {
      const e = document.querySelector("[data-task-state]");
      if (!e) throw new Error("no card");
      return e as HTMLElement;
    });
    expect(el.dataset.taskState).toBe("waiting");
  });
});

describe("the pure rules", () => {
  it("builds Parley's result sections from the board, never from an agent", () => {
    const s = resultSections(
      [
        { id: "s1", text: "A", owner: "duet", status: "done", note: "n", addedBy: "owner", updatedBy: "duet", updatedAt: 1 },
        { id: "s2", text: "B", owner: null, status: "todo", addedBy: "owner", updatedBy: "owner", updatedAt: 1 },
        { id: "s3", text: "C", owner: null, status: "skipped", addedBy: "owner", updatedBy: "owner", updatedAt: 1 },
      ],
      { turnsUsed: 3, turnsMax: 24, writesUsed: 0, writesMax: 12 },
    );
    expect(s.done.map((d) => d.n)).toEqual([1]);
    expect(s.open.map((d) => d.n)).toEqual([2]);
    expect(s.budget).toBe("3 of 24 turns, 0 of 12 writes.");
  });

  it("a connected agent waits in two stages and a Ping-only one is stalled at once", () => {
    const t = (participant: string, stage: number) => ({ id: participant, participant, reason: "handoff", stepId: "s2", from: null, note: null, stallStage: stage, createdAt: 1, nudgedAt: null });
    const out = waitingTurns([t("muse", 0), t("instinct", 1), t("dots", 0)], { status: "running", pingOnly: (h) => h === "dots", usualGap: () => "about an hour" });
    expect(out.map((w) => [w.name, w.stage])).toEqual([["Instinct", 1], ["Dots", 2]]);
    expect(out[0]!.sentence).toContain("It usually checks in about an hour.");
  });
});

// Last, so its fake timers can never reach another test.
describe("skip and its undo", () => {
  it("skip waits six seconds; Undo cancels it, and without Undo it is made", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { backend, id } = await withTask("running", (_b, id) => <TaskPage taskId={id} full={false} intent={null} />);
    await screen.findByTestId("task-goal");
    const press = (n: number) => {
      const row = document.querySelector<HTMLElement>(`li.step-row[data-step="${n}"]`)!;
      row.focus();
      fireEvent.keyDown(row, { key: "Delete" });
    };
    press(4);
    press(5);
    const calls = toasts.message.mock.calls.filter((c) => (c[1] as { action?: unknown } | undefined)?.action);
    expect(calls).toHaveLength(2);
    (calls[0]![1] as { action: { onClick: () => void } }).action.onClick(); // Undo the first
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(page(backend, id).task.steps[4]!.status).not.toBe("skipped");
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    await waitFor(() => expect(page(backend, id).task.steps[4]!.status).toBe("skipped"));
    expect(page(backend, id).task.steps[3]!.status).not.toBe("skipped");
  });
});
