// Ownership: FINISH on the Mac against the demo port (core's own rules): the create sheet's "Done when" lines (add a line, at most 5,
// sent trimmed, none sent when empty, not offered for a council), the room card's quiet "2 of 3 done" chip, the reader's finish line in
// three states (icon plus word, the agent's note plain and labelled as its own), the Send-back prefill, and the live reads.
import { Tooltip } from "@base-ui/react/tooltip";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { taskSendBackPrefill } from "@parley/core";
import { uiActions, ui } from "../../app/uiStore";
import { DemoBackend } from "../../data/demo/demoBackend";
import { RoomProvider } from "../../data/RoomContext";
import type { TaskPageData } from "../../data/tasks/types";
import { renderInRoom } from "../../test/renderRoom";
import { LiveTasks } from "../../data/live/liveTasks";
import { NewTaskSheet } from "./NewTaskSheet";
import { TaskPage } from "./TaskPage";
import { TaskRoomCard } from "./TaskRoomCard";

vi.mock("sonner", () => {
  const toast = Object.assign(() => undefined, { error: () => undefined });
  return { toast, Toaster: () => null };
});
afterEach(() => {
  ui.update((s) => ({ ...s, newTask: null, openTask: null, pingFor: null }));
});

async function seeded(scene: "review" | "running" | "done") {
  const backend = new DemoBackend("full");
  backend.start();
  const id = await backend.tasks.seed(scene);
  return { backend, id };
}

function pageOf(b: DemoBackend, id: string): TaskPageData {
  let out: TaskPageData | null = null;
  b.tasks.watchTask(id, {}, (d) => (out = d))();
  return out!;
}

function inRoom(backend: DemoBackend, el: React.ReactElement) {
  return render(
    <Tooltip.Provider>
      <RoomProvider backend={backend}>{el}</RoomProvider>
    </Tooltip.Provider>,
  );
}

describe("the create sheet's Done when", () => {
  async function open() {
    const user = userEvent.setup();
    const utils = renderInRoom(<NewTaskSheet />);
    const backend = utils.backend as DemoBackend;
    await backend.tasks.setEnabled(true);
    const create = vi.spyOn(backend.tasks, "create");
    act(() => uiActions.openNewTask("Plan the Kyoto week"));
    await screen.findByLabelText("Goal");
    return { user, backend, create };
  }

  it("adds short lines one at a time, at most five, and sends them trimmed with blanks left out", async () => {
    const { user, create } = await open();
    const section = screen.getByRole("group", { name: "Done when" });
    expect(within(section).getByText("Up to 5 short lines. The agents check the result against them.")).toBeTruthy();
    const add = within(section).getByRole("button", { name: "Add a line" });
    await user.click(add);
    await user.type(within(section).getByLabelText("Done when, line 1"), "  Under 1,500 for two ");
    await user.click(add);
    await user.click(add);
    await user.type(within(section).getByLabelText("Done when, line 3"), "A rainy-day plan");
    await user.click(add);
    await user.click(add);
    expect(within(section).getAllByRole("textbox")).toHaveLength(5);
    // No sixth line.
    expect(within(section).queryByRole("button", { name: "Add a line" })).toBeNull();
    await user.click(within(section).getByRole("button", { name: "Remove line 5" }));
    expect(within(section).getAllByRole("textbox")).toHaveLength(4);
    expect(within(section).getByLabelText("Done when, line 1").getAttribute("maxlength")).toBe("140");
    await user.click(screen.getByRole("button", { name: "Start the task" }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0]![0].doneWhen).toEqual(["Under 1,500 for two", "A rainy-day plan"]);
  });

  it("sends no doneWhen at all when the owner wrote none", async () => {
    const { user, create } = await open();
    await user.click(screen.getByRole("button", { name: "Start the task" }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect("doneWhen" in create.mock.calls[0]![0]).toBe(false);
  });

  it("a line with hidden characters says so and keeps Start off", async () => {
    const { user } = await open();
    const section = screen.getByRole("group", { name: "Done when" });
    await user.click(within(section).getByRole("button", { name: "Add a line" }));
    await user.click(within(section).getByLabelText("Done when, line 1"));
    await user.paste("Under‮ budget");
    expect(within(section).getByRole("status").textContent).toContain("hidden characters");
    expect((screen.getByRole("button", { name: "Start the task" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("is not offered for a council", async () => {
    const { user } = await open();
    await user.click(screen.getByRole("radio", { name: "Council" }));
    expect(screen.queryByRole("group", { name: "Done when" })).toBeNull();
  });
});

describe("the room card's chip", () => {
  async function card(scene: "review" | "running") {
    const { backend } = await seeded(scene);
    const msg = backend.getState().messages.find((m) => m.topic === "task")!;
    inRoom(backend, <TaskRoomCard messageId={msg.id} fallbackText={msg.text} />);
    await waitFor(() => {
      if (!document.querySelector("[data-task-state]")) throw new Error("no card");
    });
  }

  it("a finish line shows a quiet 'met of total done' chip, in words", async () => {
    await card("review");
    const chip = await screen.findByTestId("finish-chip");
    expect(chip.textContent).toBe("1 of 3 done");
    expect(chip.getAttribute("aria-label")).toBe("Done when: 1 of 3 done");
  });

  it("no finish line, no chip", async () => {
    await card("running");
    expect(screen.queryByTestId("finish-chip")).toBeNull();
  });
});

describe("the reader's finish line", () => {
  it("each item is Met, Not met or Not checked: an icon and a word, the owner's words, and the agent's note plain and labelled as its own", async () => {
    const { backend, id } = await seeded("review");
    inRoom(backend, <TaskPage taskId={id} full={false} intent={null} />);
    const result = await screen.findByTestId("task-result");
    const finish = within(result).getByRole("region", { name: "Done when" });
    const rows = within(finish).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.getAttribute("data-state"))).toEqual(["met", "unmet", "unchecked"]);
    expect(rows.map((r) => within(r).getByTestId("finish-word").textContent)).toEqual(["Met", "Not met", "Not checked"]);
    for (const r of rows) expect(r.querySelector("svg")).not.toBeNull();
    expect(rows[0]!.textContent).toContain("Under 1,500 euros for two");
    // The note is Duet's: a label naming it, then its words as plain text, never in a card or a header.
    const note = within(rows[1]!).getByTestId("finish-note");
    expect(note.textContent).toBe("Duet's note: Sintra is listed, not booked yet.");
    expect(note.closest(".c-card, .rd-card, h1, h2, h3, h4")).toBeNull();
    expect(within(rows[2]!).queryByTestId("finish-note")).toBeNull();
    expect(finish.textContent).toContain("Duet checked these. Read the result to be sure.");
    // It sits above the footer's buttons, and Accept is not held back by it.
    expect((within(result).getByRole("button", { name: "Accept the result" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("an agent's note is drawn as text: no HTML, hidden characters removed", async () => {
    const { backend, id } = await seeded("review");
    const t = backend.tasks as unknown as { byId: Map<string, { result: { checks?: unknown[] } | null }> };
    t.byId.get(id)!.result!.checks = [{ n: 1, met: true, note: "<b>ok</b>‮ done" }];
    inRoom(backend, <TaskPage taskId={id} full={false} intent={null} />);
    const note = await screen.findByTestId("finish-note");
    expect(note.textContent).toBe("Duet's note: <b>ok</b> done");
    expect(note.querySelector("b")).toBeNull();
  });

  it("Send it back starts with the items not met and not checked, which the owner can change", async () => {
    const user = userEvent.setup();
    const { backend, id } = await seeded("review");
    const before = pageOf(backend, id);
    const expected = taskSendBackPrefill(before.task.doneWhen, before.task.result!.checks);
    expect(expected).toBe("Not met yet: “Sintra and the Friday dinner booked ahead”. Not checked: “A rainy-day plan”.");
    inRoom(backend, <TaskPage taskId={id} full={false} intent="send-back" />);
    const result = await screen.findByTestId("task-result");
    const box = within(result).getByLabelText("What should change") as HTMLInputElement;
    expect(box.value).toBe(expected);
    await user.type(box, " Rain on day 2.");
    const act_ = vi.spyOn(backend.tasks, "act");
    await user.click(within(result).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(act_).toHaveBeenCalledWith(expect.objectContaining({ op: "sendBack", note: `${expected} Rain on day 2.` })));
    await waitFor(() => expect(pageOf(backend, id).task.status).toBe("running"));
  });
});

describe("the demo seeds and the live reads", () => {
  it("the review scene covers all three states", async () => {
    const { backend, id } = await seeded("review");
    const p = pageOf(backend, id);
    expect(p.task.doneWhen).toHaveLength(3);
    expect(p.task.result!.checks).toEqual([
      { n: 1, met: true, note: "1,180 euros before flights." },
      { n: 2, met: false, note: "Sintra is listed, not booked yet." },
    ]);
  });

  it("the live port reads doneWhen, checks and finish tolerantly, and passes doneWhen to create", async () => {
    const handlers = new Map<string, (v: unknown) => void>();
    const calls: Array<{ args: Record<string, unknown> }> = [];
    const client = {
      onUpdate: (ref: never, _a: unknown, cb: (v: unknown) => void) => {
        handlers.set(getFunctionName(ref), cb);
        return () => undefined;
      },
      mutation: async (_ref: never, args: Record<string, unknown>) => {
        calls.push({ args });
        return { taskId: "t1", status: "draft", waitReason: null, deduped: false };
      },
      query: async () => null,
    };
    const port = new LiveTasks({ client: () => client as never, args: (e = {}) => ({ sessionToken: "FIXTURE_TOKEN", ...e }), onSessionInvalid: vi.fn() });
    const BUDGET = { turnsMax: 24, turnsUsed: 1, writesMax: 12, writesUsed: 0, perAgentMax: 10 };
    const cards: unknown[] = [];
    port.watchCard("m1", (c) => cards.push(c));
    const pages: unknown[] = [];
    port.watchTask("t", {}, (p) => pages.push(p));
    const cardCb = handlers.get("tasks:card");
    const pageCb = handlers.get("tasks:get");
    cardCb!({ taskId: "t", title: "T", status: "review", budget: BUDGET, finish: { total: 3, met: 1, unchecked: 1 } });
    cardCb!({ taskId: "t", title: "T", status: "review", budget: BUDGET, finish: "garbled" });
    cardCb!({ taskId: "t", title: "T", status: "review", budget: BUDGET });
    expect((cards as Array<{ finish: unknown }>).map((c) => c.finish)).toEqual([{ total: 3, met: 1, unchecked: 1 }, null, null]);
    pageCb!({
      task: { id: "t", roomId: "r", status: "review", title: "T", budget: BUDGET, steps: [], doneWhen: ["a", 7], result: { contentHash: "h", by: "duet", at: 1, content: "x", checks: [{ n: 1, met: true }, { n: "x" }] } },
      log: [],
    });
    pageCb!({ task: { id: "t", roomId: "r", status: "review", title: "T", budget: BUDGET, steps: [], result: { contentHash: "h", by: "duet", at: 1, content: "x" } }, log: [] });
    const [a, b] = pages as TaskPageData[];
    expect(a!.task.doneWhen).toEqual(["a"]);
    expect(a!.task.result!.checks).toEqual([{ n: 1, met: true }]);
    expect(b!.task.doneWhen).toEqual([]);
    expect(b!.task.result!.checks).toEqual([]);
    await port.create({ clientId: "c1", title: "T", goal: "G", members: [{ participant: "muse" }, { participant: "duet" }], doneWhen: ["a"] });
    expect(calls[0]!.args.doneWhen).toEqual(["a"]);
  });
});
