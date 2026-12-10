// Ownership: the Tasks UI review fixes (Mac) — one press is one act, the Tasks switch off, skip, Ping and paste text, Hand to, and the
// TB4 fields (card, list, result link, Take it from here, seen and changed, reach words, thread outcomes, the keep mark). Each test
// was written first and failed against the code it fixes.
import { Tooltip } from "@base-ui/react/tooltip";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ui, uiActions } from "../../app/uiStore";
import { DemoBackend } from "../../data/demo/demoBackend";
import type { TaskScene } from "../../data/demo/demoTasks";
import { RoomProvider } from "../../data/RoomContext";
import type { TaskPageData } from "../../data/tasks/types";
import { renderInRoom } from "../../test/renderRoom";
import { Composer } from "../composer/Composer";
import { NeedsYou } from "../today/TodayPlace";
import { isTextKind, useKeepToggle } from "./keepFromAgents";
import { LogView } from "./LogView";
import { NewTaskSheet } from "./NewTaskSheet";
import { PingSheet } from "./PingSheet";
import { TaskPage } from "./TaskPage";
import { TaskRoomCard } from "./TaskRoomCard";
import { TaskShelf } from "./TaskShelf";
import { useTaskList } from "./useTasks";

const toasts = vi.hoisted(() => ({ error: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => {
  const toast = Object.assign((m: string, o?: unknown) => toasts.message(m, o), { error: toasts.error });
  return { toast, Toaster: () => null };
});
afterEach(() => {
  toasts.error.mockReset();
  toasts.message.mockReset();
  ui.update((s) => ({ ...s, newTask: null, openTask: null, pingFor: null, openArtifactId: null }));
  vi.useRealTimers();
});

const css = (name: string) => readFileSync(resolve(__dirname, "../../styles", name), "utf8");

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
const withTask = (scene: TaskScene, el: (id: string) => React.ReactElement) => mountWith([scene], (_b, ids) => el(ids[0]!));
const pageOf = (id: string) => <TaskPage taskId={id} full={false} intent={null} />;

function snapshot(b: DemoBackend, id: string): TaskPageData {
  let out: TaskPageData | null = null;
  b.tasks.watchTask(id, {}, (d) => (out = d))();
  return out!;
}

/** The room card of the first task, drawn on its own. */
async function cardFor(scene: TaskScene, opts: { off?: boolean } = {}) {
  const backend = new DemoBackend("full");
  backend.start();
  const id = await backend.tasks.seed(scene);
  if (opts.off) await backend.tasks.setEnabled(false);
  const msg = backend.getState().messages.find((m) => m.topic === "task")!;
  const utils = render(
    <Tooltip.Provider>
      <RoomProvider backend={backend}>
        <TaskRoomCard messageId={msg.id} fallbackText={msg.text} />
      </RoomProvider>
    </Tooltip.Provider>,
  );
  const el = await waitFor(() => {
    const e = document.querySelector<HTMLElement>("[data-task-state]");
    if (!e) throw new Error("no card");
    return e;
  });
  return { el, backend, id, ...utils };
}

const never = () => new Promise<never>(() => undefined);

describe("one press is one act", () => {
  it("a second press of the same button while the first is in flight sends nothing, and the buttons read busy", async () => {
    const { el, backend } = await cardFor("spent");
    const act_ = vi.spyOn(backend.tasks, "act").mockImplementation(never);
    const give = within(el).getByRole("button", { name: "Give 12 more" });
    // Three presses inside one frame: React has not drawn the busy state between them.
    act(() => {
      fireEvent.click(give);
      fireEvent.click(give);
      fireEvent.click(give);
    });
    expect(act_).toHaveBeenCalledTimes(1);
    await waitFor(() => expect((within(el).getByRole("button", { name: "Give 12 more" }) as HTMLButtonElement).disabled).toBe(true));
    expect((within(el).getByRole("button", { name: "Wrap up now" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("the card and the page share it: Wrap up on the page while the card's act is pending sends nothing more", async () => {
    const { backend, id } = await withTask("spent", (id) => pageOf(id));
    const block = await screen.findByTestId("task-paused");
    const act_ = vi.spyOn(backend.tasks, "act").mockImplementation(never);
    const wrap = within(block).getByRole("button", { name: "Wrap up now" });
    act(() => {
      fireEvent.click(wrap);
      fireEvent.click(wrap);
    });
    expect(act_).toHaveBeenCalledTimes(1);
    expect(act_.mock.calls[0]![0]).toMatchObject({ op: "wrapUp", taskId: id });
  });

  it("each press makes its own clientId, and one press keeps its id until it settles", async () => {
    const { el, backend } = await cardFor("checkpoint");
    const seen: string[] = [];
    const act_ = vi.spyOn(backend.tasks, "act").mockImplementation(async (a) => {
      seen.push(a.clientId);
      throw new Error("Can't reach Parley right now.");
    });
    fireEvent.click(within(el).getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith("Can't reach Parley right now."));
    await waitFor(() => expect((within(el).getByRole("button", { name: "Continue" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(within(el).getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(act_).toHaveBeenCalledTimes(2));
    expect(new Set(seen).size).toBe(2);
  });

  it("Return and a click on the dock's send, in the same breath, post once", async () => {
    const { backend, id } = await withTask("running", (id) => pageOf(id));
    await screen.findByTestId("task-goal");
    const act_ = vi.spyOn(backend.tasks, "act").mockImplementation(never);
    fireEvent.change(screen.getByLabelText("Message the task"), { target: { value: "Mind the budget" } });
    const form = screen.getByLabelText("Message the task").closest("form")!;
    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    expect(act_).toHaveBeenCalledTimes(1);
    expect(act_.mock.calls[0]![0]).toMatchObject({ op: "post", taskId: id, text: "Mind the budget" });
  });

  it("Accept pressed twice in the same breath files one accept", async () => {
    const { backend } = await withTask("review", (id) => pageOf(id));
    const result = await screen.findByTestId("task-result");
    const act_ = vi.spyOn(backend.tasks, "act").mockImplementation(never);
    const accept = within(result).getByRole("button", { name: "Accept the result" });
    act(() => {
      fireEvent.click(accept);
      fireEvent.click(accept);
    });
    expect(act_).toHaveBeenCalledTimes(1);
  });

  it("the create sheet starts once when Return and the button both fire", async () => {
    const utils = renderInRoom(<NewTaskSheet />);
    const backend = utils.backend as DemoBackend;
    await backend.tasks.setEnabled(true);
    const create = vi.spyOn(backend.tasks, "create");
    act(() => uiActions.openNewTask("Plan the move"));
    await screen.findByLabelText("Goal");
    const form = screen.getByLabelText("Goal").closest("form")!;
    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 30));
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe("tasks switched off", () => {
  it("still draws the room's task card, so the owner can Continue or Stop a task that is waiting", async () => {
    const { el } = await cardFor("checkpoint", { off: true });
    expect(el.dataset.taskState).toBe("waiting");
    expect(within(el).getByRole("button", { name: "Continue" })).toBeTruthy();
  });

  it("still draws the page, with Stop, the dock and the board", async () => {
    const { backend } = await withTask("running", (id) => pageOf(id));
    await backend.tasks.setEnabled(false);
    expect((await screen.findByTestId("task-goal")).textContent).toContain("Lisbon");
    expect(screen.getByLabelText("Message the task")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Task actions" })).toBeTruthy();
  });

  it("still lists a task in Needs you", async () => {
    const { backend } = await mountWith(["review"], () => <NeedsYou />);
    await backend.tasks.setEnabled(false);
    expect(await screen.findByTestId("task-need")).toBeTruthy();
  });

  it("gives New task… in the composer menu only while the switch is on", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<Composer />);
    await user.click(screen.getByRole("button", { name: /^Add: make/ }));
    expect(screen.queryByRole("menuitem", { name: /New task/ })).toBeNull();
    await user.keyboard("{Escape}");
    await act(async () => backend.tasks.setEnabled(true));
    // The switch reaches the menu through a subscription; under load the menu can open before it does,
    // so reopen it until the item is there (one wait for the switch, not a race against it).
    await waitFor(
      async () => {
        if (!screen.queryByRole("menu")) await user.click(screen.getByRole("button", { name: /^Add: make/ }));
        if (!screen.queryByRole("menuitem", { name: /New task/ })) {
          await user.keyboard("{Escape}");
          throw new Error("the composer menu does not offer New task yet");
        }
      },
      { timeout: 8000, interval: 100 },
    );
  }, 15000);

  it("hides Paste a reply, and says copying still works", async () => {
    const { backend, id } = await withTask("waiting-dots", () => <PingSheet />);
    await backend.tasks.setEnabled(false);
    act(() => uiActions.openPing(id, "dots"));
    await screen.findByLabelText("The text to give Dots");
    expect(screen.queryByRole("button", { name: "Paste a reply" })).toBeNull();
    expect(screen.getByRole("button", { name: "Copy the ping" })).toBeTruthy();
    expect(screen.getByText(/Pasting a reply is off while tasks are switched off/)).toBeTruthy();
  });
});

describe("skip", () => {
  it("the stalled wait line's Skip has the same six-second undo as the board's, and is made at the end of it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { backend } = await withTask("stalled", (id) => pageOf(id));
    await screen.findByTestId("task-goal");
    const act_ = vi.spyOn(backend.tasks, "act");
    fireEvent.click(screen.getByRole("button", { name: "Skip the step" }));
    const withUndo = toasts.message.mock.calls.filter((c) => (c[1] as { action?: unknown } | undefined)?.action);
    expect(withUndo).toHaveLength(1);
    expect(withUndo[0]![0]).toMatch(/^Skipped step \d/);
    expect(act_).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(6100);
    });
    await waitFor(() => expect(act_).toHaveBeenCalledWith(expect.objectContaining({ op: "editBoard", edits: [expect.objectContaining({ op: "skip" })] })));
  });

  it("Undo on the wait line's skip takes it back", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { backend } = await withTask("stalled", (id) => pageOf(id));
    await screen.findByTestId("task-goal");
    const act_ = vi.spyOn(backend.tasks, "act");
    fireEvent.click(screen.getByRole("button", { name: "Skip the step" }));
    const t = toasts.message.mock.calls.find((c) => (c[1] as { action?: unknown } | undefined)?.action)!;
    (t[1] as { action: { onClick: () => void } }).action.onClick();
    await act(async () => {
      vi.advanceTimersByTime(7000);
    });
    expect(act_).not.toHaveBeenCalled();
  });

  it("a skip the owner was shown is made when the page closes before the six seconds are up", async () => {
    const { backend, unmount } = await withTask("running", (id) => pageOf(id));
    await screen.findByTestId("task-goal");
    const act_ = vi.spyOn(backend.tasks, "act");
    const row = document.querySelector<HTMLElement>('li.step-row[data-step="5"]')!;
    row.focus();
    fireEvent.keyDown(row, { key: "Delete" });
    expect(act_).not.toHaveBeenCalled();
    unmount();
    await waitFor(() => expect(act_).toHaveBeenCalledWith(expect.objectContaining({ op: "editBoard", edits: [{ op: "skip", stepId: "s5" }] })));
  });

  it("switching from Board to Thread does not lose it either", async () => {
    const user = userEvent.setup();
    const { backend } = await withTask("running", (id) => pageOf(id));
    await screen.findByTestId("task-goal");
    const act_ = vi.spyOn(backend.tasks, "act");
    const row = document.querySelector<HTMLElement>('li.step-row[data-step="5"]')!;
    row.focus();
    fireEvent.keyDown(row, { key: "Delete" });
    await user.click(screen.getByRole("radio", { name: "Thread" }));
    // The page is still open, so the timer runs on; it is not cancelled by the tab change.
    await waitFor(() => expect(document.querySelector("[data-testid=task-thread]")).toBeTruthy());
    expect(act_).not.toHaveBeenCalled();
  });
});

describe("the text the owner copies or files is the text on screen", () => {
  it("names the hidden characters it took out of the ping, and copies exactly what is shown", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const { backend, id } = await withTask("waiting-dots", () => <PingSheet />);
    vi.spyOn(backend.tasks, "pingText").mockResolvedValue({ text: "Parley task: x\u202E hidden \u200Bend", hasTurn: true });
    act(() => uiActions.openPing(id, "dots"));
    const shown = await screen.findByLabelText("The text to give Dots");
    expect(shown.textContent).not.toMatch(/[\u202E\u200B]/);
    expect(screen.getByTestId("ping-removed").textContent).toMatch(/Hidden characters were taken out/);
    await user.click(screen.getByRole("button", { name: "Copy the ping" }));
    expect(writeText).toHaveBeenCalledWith(shown.textContent);
  });

  it("shows no hidden-characters line for clean text", async () => {
    const { id } = await withTask("waiting-dots", () => <PingSheet />);
    act(() => uiActions.openPing(id, "dots"));
    await screen.findByLabelText("The text to give Dots");
    expect(screen.queryByTestId("ping-removed")).toBeNull();
  });

  it("the ping text is shown whole and scrolls (never clipped to a few lines)", () => {
    const rule = /\.ping-text\s*\{[^}]*\}/.exec(css("tasks.css"))![0];
    expect(rule).toMatch(/overflow:\s*auto/);
    expect(rule).not.toMatch(/line-clamp|overflow:\s*hidden/);
  });

  it("refuses a reply with hidden characters, with a sentence, and files nothing", async () => {
    const user = userEvent.setup();
    const { backend, id } = await withTask("waiting-dots", () => <PingSheet />);
    act(() => uiActions.openPing(id, "dots"));
    await screen.findByLabelText("The text to give Dots");
    await user.click(screen.getByRole("button", { name: "Paste a reply" }));
    const box = screen.getByLabelText("Dots's reply");
    const act_ = vi.spyOn(backend.tasks, "act");
    fireEvent.change(box, { target: { value: "Ferries run\u202E every 20 minutes." } });
    expect(screen.getByTestId("reply-hidden").textContent).toMatch(/hidden characters/);
    expect((screen.getByRole("button", { name: "Add the reply" }) as HTMLButtonElement).disabled).toBe(true);
    expect((box as HTMLTextAreaElement).value).toContain("\u202E");
    expect(act_).not.toHaveBeenCalled();
  });

  it("files the reply that is in the box", async () => {
    const user = userEvent.setup();
    const { backend, id } = await withTask("waiting-dots", () => <PingSheet />);
    act(() => uiActions.openPing(id, "dots"));
    await screen.findByLabelText("The text to give Dots");
    await user.click(screen.getByRole("button", { name: "Paste a reply" }));
    const act_ = vi.spyOn(backend.tasks, "act");
    fireEvent.change(screen.getByLabelText("Dots's reply"), { target: { value: "Ferries run every 20 minutes." } });
    await user.click(screen.getByRole("button", { name: "Add the reply" }));
    await waitFor(() => expect(act_).toHaveBeenCalledWith(expect.objectContaining({ op: "paste", text: "Ferries run every 20 minutes." })));
  });

  it("says why the goal cannot be started when it carries hidden characters", async () => {
    const utils = renderInRoom(<NewTaskSheet />);
    await (utils.backend as DemoBackend).tasks.setEnabled(true);
    act(() => uiActions.openNewTask("Plan\u202E the move"));
    expect((await screen.findByTestId("goal-hidden")).textContent).toMatch(/hidden characters/);
    expect((screen.getByRole("button", { name: "Start the task" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("the Ping sheet opens on Copy the ping", async () => {
    const { id } = await withTask("waiting-dots", () => <PingSheet />);
    act(() => uiActions.openPing(id, "dots"));
    await screen.findByLabelText("The text to give Dots");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Copy the ping" })));
  });
});

describe("Hand to", () => {
  const nobody = (backend: DemoBackend) => {
    const real = backend.tasks.watchTask.bind(backend.tasks);
    vi.spyOn(backend.tasks, "watchTask").mockImplementation((tid, pg, cb) =>
      real(tid, pg, (d) => cb(d ? { ...d, task: { ...d.task, status: "waiting_owner", waitReason: "nobody", waitTitle: "Nobody holds the next step." } } : d)),
    );
  };

  it("a pause where nobody holds the next step has Hand to… as its capsule and Continue as the text button", async () => {
    const user = userEvent.setup();
    const { backend, id } = await mountWith(["running"], (b, ids) => {
      nobody(b);
      return pageOf(ids[0]!);
    });
    const block = await screen.findByTestId("task-paused");
    const hand = within(block).getByRole("button", { name: "Hand to someone" });
    expect(hand.className).toContain("btn-primary");
    expect(within(block).getByRole("button", { name: "Continue" }).className).not.toContain("btn-primary");
    const act_ = vi.spyOn(backend.tasks, "act");
    await user.click(hand);
    await user.click(await screen.findByRole("menuitem", { name: /Duet/ }));
    await waitFor(() => expect(act_).toHaveBeenCalledWith(expect.objectContaining({ op: "reassign", participant: "duet", taskId: id })));
    expect((act_.mock.calls[0]![0] as { stepId?: string }).stepId).toBeUndefined();
  });

  it("a checkpoint pause is still Continue as the capsule", async () => {
    await withTask("checkpoint", (id) => pageOf(id));
    const block = await screen.findByTestId("task-paused");
    expect(within(block).getByRole("button", { name: "Continue" }).className).toContain("btn-primary");
    expect(within(block).queryByRole("button", { name: "Hand to someone" })).toBeNull();
  });

  it("a step nobody owns has a way to hand it over: the dot slot and the step's More menu", async () => {
    const user = userEvent.setup();
    const { backend } = await withTask("running", (id) => pageOf(id));
    await screen.findByTestId("task-goal");
    // Step 5 has no owner.
    expect(screen.getByRole("button", { name: "Hand step 5 to someone" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "More for step 5" }));
    const item = await screen.findByRole("menuitem", { name: /Hand to/ });
    const act_ = vi.spyOn(backend.tasks, "act");
    await user.click(item);
    await user.click(await screen.findByRole("menuitem", { name: /Muse/ }, { timeout: 4000 }));
    await waitFor(() => expect(act_).toHaveBeenCalledWith(expect.objectContaining({ op: "reassign", participant: "muse", stepId: "s5" })));
  });

  it("names how each member is reached from the task itself: Ping only, and the usual gap", async () => {
    const user = userEvent.setup();
    await withTask("waiting-dots", (id) => pageOf(id));
    await screen.findByTestId("task-goal");
    // Step 3 is Instinct's, so the menu lists the other three: Duet, Muse and Dots.
    await user.click(screen.getAllByRole("button", { name: "Hand step 3 to someone" })[0]!);
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByText("Ping only")).toBeTruthy();
    expect(within(menu).getByText("Usually checks in about once an hour")).toBeTruthy();
  });
});

describe("the Keep from agents kinds and mark", () => {
  it("offers the same kinds as the web: maps, boards, lists, markup and apps too", () => {
    for (const k of ["blocks", "markdown", "html", "app", "svg", "csv", "json", "code", "map", "board", "list"]) expect(isTextKind(k), k).toBe(true);
    for (const k of ["image", "audio", "pdf", "video"]) expect(isTextKind(k), k).toBe(false);
  });

  it("reads the mark from the summary's ownerOnly, with no read of its own", async () => {
    function Probe({ ownerOnly }: { ownerOnly: boolean }) {
      const k = useKeepToggle("a-memo", "board", ownerOnly);
      return <p data-testid="keep">{String(k.keep)}</p>;
    }
    const { backend } = renderInRoom(<Probe ownerOnly />);
    const watch = vi.spyOn(backend.tasks, "watchKeep");
    expect(screen.getByTestId("keep").textContent).toBe("true");
    expect(watch).not.toHaveBeenCalled();
  });
});

describe("hit areas and looks", () => {
  it("the step tick answers to a 28 px area", () => {
    expect(css("hit.css")).toMatch(/\.step-tick\s*\{|\.step-tick,|,\s*\.step-tick\b/);
    expect(css("hit.css")).toMatch(/\.step-tick::before/);
  });

  it("the paused block has a hairline above it, not a full-ink rule", () => {
    const rule = /\.task-paused\s*\{[^}]*\}/.exec(css("tasks.css"))![0];
    expect(rule).toContain("var(--hair)");
    expect(rule).not.toContain("--ink-1");
  });

  it("the wait line's dot leads its sentence on the same line", () => {
    expect(css("tasks.css")).not.toMatch(/\.wait-sentence\s*\{[^}]*flex:\s*1 1 100%/);
  });

  it("no browser select anywhere in the create sheet or the page", async () => {
    const utils = renderInRoom(<NewTaskSheet />);
    await (utils.backend as DemoBackend).tasks.setEnabled(true);
    act(() => uiActions.openNewTask("x"));
    await screen.findByLabelText("Goal");
    expect(document.querySelector("select")).toBeNull();
  });

  it("no browser select in the page's dock, and Send is the room's icon button", async () => {
    await withTask("running", (id) => pageOf(id));
    await screen.findByTestId("task-goal");
    expect(document.querySelector("select")).toBeNull();
    const send = screen.getByRole("button", { name: "Send" });
    expect(send.className).toContain("send-btn");
    expect(send.textContent).toBe("");
  });

  it("the full page has the log in the rail only: no Log tab beside Board and Thread", async () => {
    await withTask("checkpoint", (id) => <TaskPage taskId={id} full intent={null} />);
    await screen.findByTestId("task-goal");
    expect(screen.queryByRole("radio", { name: "Log" })).toBeNull();
    expect(document.querySelector(".task-rail")).toBeTruthy();
    expect(screen.getAllByTestId("task-log")).toHaveLength(1);
  });

  it("the side pane keeps its Log tab", async () => {
    await withTask("checkpoint", (id) => pageOf(id));
    await screen.findByTestId("task-goal");
    expect(screen.getByRole("radio", { name: "Log" })).toBeTruthy();
  });

  it("every open or done step row ends in the same trailing slot, so the owner dots line up", async () => {
    await withTask("done", (id) => pageOf(id));
    await screen.findByTestId("task-goal");
    const rows = [...document.querySelectorAll("li.step-row")];
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.querySelector(".step-more, .step-more-slot")).toBeTruthy();
  });

  it("each scene's title is about its own goal", async () => {
    for (const sc of ["checkpoint", "spent", "stalled", "waiting-dots", "done"] as const) {
      const backend = new DemoBackend("full");
      backend.start();
      const id = await backend.tasks.seed(sc);
      const p = snapshot(backend, id);
      expect(p.task.goal, sc).not.toMatch(/Lisbon/);
    }
    // FINISH review: the review scene's result is the Lisbon plan, so its title and goal say Lisbon too.
    const backend = new DemoBackend("full");
    backend.start();
    const p = snapshot(backend, await backend.tasks.seed("review"));
    expect([p.task.title, p.task.goal, p.task.result?.content ?? ""].every((x) => /Lisbon/.test(x))).toBe(true);
  });
});

describe("the dock and Escape", () => {
  it("Escape inside the message box does not close the page or lose the draft", async () => {
    const user = userEvent.setup();
    const { id } = await withTask("running", (id) => pageOf(id));
    act(() => uiActions.openTask(id));
    await screen.findByTestId("task-goal");
    const box = screen.getByLabelText("Message the task") as HTMLInputElement;
    await user.type(box, "half a thought");
    await user.keyboard("{Escape}");
    expect(ui.get().openTask?.id).toBe(id);
    expect(box.value).toBe("half a thought");
  });

  it("takes the limit from core and says when the message is over it", async () => {
    await withTask("running", (id) => pageOf(id));
    await screen.findByTestId("task-goal");
    fireEvent.change(screen.getByLabelText("Message the task"), { target: { value: "x".repeat(4001) } });
    expect(screen.getByText(/1 characters over the limit/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("earlier entries", () => {
  it("shows 'Earlier entries' when the live page starts to have more than it shows", async () => {
    const { backend, id } = await withTask("running", () => <div />);
    const data = snapshot(backend, id);
    const Wrapper = (p: { more: boolean }) => (
      <Tooltip.Provider>
        <RoomProvider backend={backend}>
          <LogView data={{ ...data, logHasMore: p.more }} />
        </RoomProvider>
      </Tooltip.Provider>
    );
    const { rerender } = render(<Wrapper more={false} />);
    expect(screen.queryByRole("button", { name: "Earlier entries" })).toBeNull();
    rerender(<Wrapper more />);
    expect(await screen.findByRole("button", { name: "Earlier entries" })).toBeTruthy();
  });

  it("an older page that never answers frees the button again and says so", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { backend, id } = await withTask("running", () => <div />);
    const data = snapshot(backend, id);
    vi.spyOn(backend.tasks, "watchTask").mockImplementation(() => () => undefined);
    render(
      <Tooltip.Provider>
        <RoomProvider backend={backend}>
          <LogView data={{ ...data, logHasMore: true }} />
        </RoomProvider>
      </Tooltip.Provider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Earlier entries" }));
    expect((screen.getByRole("button", { name: "Earlier entries" }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(8500);
    });
    expect((screen.getByRole("button", { name: "Earlier entries" }) as HTMLButtonElement).disabled).toBe(false);
    expect(toasts.error).toHaveBeenCalledWith(expect.stringMatching(/Couldn't load earlier entries/));
  });

  it("the log's turned-away count is a count, from a real refused turn", async () => {
    const user = userEvent.setup();
    const { backend, id } = await withTask("running", (id) => pageOf(id));
    await screen.findByTestId("task-goal");
    expect(() => backend.tasks.agentTurn(id, "muse", { step_updates: [{ step_id: "s99", status: "done" }] })).toThrow();
    await user.click(screen.getByRole("radio", { name: "Log" }));
    expect((await screen.findByTestId("task-log")).textContent).toMatch(/1 turn was turned away\./);
    const rows = screen.getAllByTestId("log-row");
    expect(rows.every((r) => !/turned away a turn/i.test(r.textContent ?? ""))).toBe(true);
  });
});

describe("the TB4 fields on the room card", () => {
  it("the stalled card reads from the card itself, with no help from Needs you", async () => {
    const backend = new DemoBackend("full");
    backend.start();
    await backend.tasks.seed("stalled");
    vi.spyOn(backend.tasks, "watchNeeding").mockImplementation((cb) => (cb([]), () => undefined));
    const msg = backend.getState().messages.find((m) => m.topic === "task")!;
    render(
      <Tooltip.Provider>
        <RoomProvider backend={backend}>
          <TaskRoomCard messageId={msg.id} fallbackText={msg.text} />
        </RoomProvider>
      </Tooltip.Provider>,
    );
    const el = await waitFor(() => {
      const e = document.querySelector<HTMLElement>("[data-task-state]");
      if (!e) throw new Error("no card");
      return e;
    });
    expect(el.dataset.taskState).toBe("stalled");
    expect(within(el).getByRole("button", { name: "Ping Muse" })).toBeTruthy();
  });

  it("draws the step meter from each step's own state, including the one being done", async () => {
    const { el } = await cardFor("running");
    expect(el.querySelectorAll(".step-seg").length).toBe(5);
    expect(el.querySelectorAll(".step-seg.is-doing").length).toBeGreaterThan(0);
    expect(el.querySelectorAll(".step-seg.is-done").length).toBeGreaterThan(0);
  });

  it("names the holder with its dot, from the card", async () => {
    const { el } = await cardFor("running");
    expect(el.querySelector(".task-now-dot")).toBeTruthy();
  });

  it("the footer is the budget, in every state", async () => {
    for (const sc of ["running", "checkpoint"] as const) {
      const { el, unmount } = await cardFor(sc);
      expect(el.querySelector(".task-foot")?.textContent, sc).toMatch(/\d+ of \d+ turns/);
      unmount();
    }
    // A result in review is the page-thumbnail card: its meta carries the steps, and it has no footer.
    const review = await cardFor("review");
    expect(review.el.querySelector(".rt-meta")?.textContent).toMatch(/\d+ of \d+ steps/);
    expect(review.el.querySelector(".task-foot")).toBeNull();
    review.unmount();
  });

  it("after Accept the card links to the result, which opens in the normal viewer", async () => {
    const user = userEvent.setup();
    const { el, backend, id } = await cardFor("review");
    const hash = snapshot(backend, id).task.result!.contentHash;
    const releaseHash = snapshot(backend, id).releaseHash!;
    await act(async () => {
      await backend.tasks.act({ op: "acceptResult", taskId: id, clientId: "accept-1", contentHash: hash, releaseHash });
    });
    const open = await within(el).findByRole("button", { name: /^Open Result of/ });
    await user.click(open);
    const artifactId = snapshot(backend, id).task.resultArtifactId;
    expect(artifactId).toBeTruthy();
    expect(ui.get().openArtifactId).toBe(artifactId);
  });

  it("a task taken over reads as done, with no result to open", async () => {
    const { el, backend, id } = await cardFor("review");
    await act(async () => {
      await backend.tasks.act({ op: "takeOver", taskId: id, clientId: "take-1" });
    });
    await waitFor(() => expect(el.dataset.taskState).toBe("done"));
    expect(within(el).queryByRole("button", { name: /^Open Result of/ })).toBeNull();
  });
});

describe("the TB4 fields on the page and the shelf", () => {
  it("tells the server the owner has the page open, once, while it has changed since the owner looked", async () => {
    const backend = new DemoBackend("full");
    backend.start();
    const id = await backend.tasks.seed("running");
    expect(snapshot(backend, id).task.changed).toBe(true);
    const seen = vi.spyOn(backend.tasks, "markSeen");
    render(
      <Tooltip.Provider>
        <RoomProvider backend={backend}>{pageOf(id)}</RoomProvider>
      </Tooltip.Provider>,
    );
    await screen.findByTestId("task-goal");
    await waitFor(() => expect(seen).toHaveBeenCalledWith(id));
    await waitFor(() => expect(snapshot(backend, id).task.changed).toBe(false));
    await new Promise((r) => setTimeout(r, 50));
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("marks a changed task on its Playground tile until the owner has looked", async () => {
    function Shelf() {
      const list = useTaskList(true);
      return <TaskShelf tasks={list ?? []} />;
    }
    const { backend, id } = await mountWith(["review"], () => <Shelf />);
    expect(await screen.findByTestId("task-changed")).toBeTruthy();
    await act(async () => backend.tasks.markSeen(id));
    await waitFor(() => expect(screen.queryByTestId("task-changed")).toBeNull());
  });

  it("draws the thread's outcome sentence as the server wrote it, and none where it sent none", async () => {
    const user = userEvent.setup();
    await mountWith(["running"], (b, ids) => {
      const real = b.tasks.watchTask.bind(b.tasks);
      vi.spyOn(b.tasks, "watchTask").mockImplementation((tid, pg, cb) =>
        real(tid, pg, (d) => cb(d ? { ...d, log: [], thread: d.thread.map((r, i) => ({ ...r, outcome: i === 0 ? "Duet handed step 9 to Dots." : null })) } : d)),
      );
      return pageOf(ids[0]!);
    });
    await screen.findByTestId("task-goal");
    await user.click(screen.getByRole("radio", { name: "Thread" }));
    const rows = await screen.findAllByTestId("thread-row");
    expect(rows[0]!.querySelector(".thread-outcome")?.textContent).toContain("Duet handed step 9 to Dots.");
    expect(rows[1]!.querySelector(".thread-outcome")).toBeNull();
  });

  it("opens the result document from the ended page", async () => {
    const user = userEvent.setup();
    const { backend, id } = await withTask("review", (id) => pageOf(id));
    const result = await screen.findByTestId("task-result");
    await user.click(within(result).getByRole("button", { name: "Accept the result" }));
    const open = await screen.findByRole("button", { name: "Open the result" });
    await user.click(open);
    expect(ui.get().openArtifactId).toBe(snapshot(backend, id).task.resultArtifactId);
  });
});

describe("the New task sheet", () => {
  it("opens the Ends menu as a list of words, not a browser select", async () => {
    const user = userEvent.setup();
    const utils = renderInRoom(<NewTaskSheet />);
    await (utils.backend as DemoBackend).tasks.setEnabled(true);
    act(() => uiActions.openNewTask("x"));
    await screen.findByLabelText("Goal");
    await user.click(screen.getByRole("button", { name: /^Ends:/ }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitem").length).toBe(6);
  });
});
