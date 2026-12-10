// Ownership: the result card in the room and the result reader (2.2) against the demo port: the thumbnail from
// `resultPreview`, "Read the result" vs "Open", the file-row fallback, the footer buttons, the As written toggle on the live page.
import { Tooltip } from "@base-ui/react/tooltip";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ui, uiActions } from "../../app/uiStore";
import { DemoBackend } from "../../data/demo/demoBackend";
import { RoomProvider } from "../../data/RoomContext";
import { NAS_FULL_TEXT } from "../report/fixtures";
import { TaskPage } from "./TaskPage";
import { TaskRoomCard } from "./TaskRoomCard";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }), Toaster: () => null }));
afterEach(() => ui.update((s) => ({ ...s, openTask: null, openArtifactId: null })));

async function mountCard(scene: "nas" | "review" = "nas", tweak?: (b: DemoBackend) => void) {
  const backend = new DemoBackend("full");
  backend.start();
  const id = await backend.tasks.seed(scene);
  tweak?.(backend);
  const card = backend.getState().messages.find((m) => m.topic === "task")!;
  const utils = render(
    <Tooltip.Provider>
      <RoomProvider backend={backend}>
        <TaskRoomCard messageId={card.id} fallbackText={card.text} />
      </RoomProvider>
    </Tooltip.Provider>,
  );
  return { ...utils, backend, id };
}

describe("the result card in review", () => {
  it("Parley's line, the page thumbnail from resultPreview, the meta, and the two buttons", async () => {
    const { container } = await mountCard();
    await screen.findByText("Nightly Mac-to-NAS backup plan", { selector: ".rt-mini .rd-title" });
    const say = container.querySelector(".rt-say")!;
    expect(say.textContent).toMatch(/^Muse filed the result at .+\. It waits for you\.$/);
    expect(say.querySelector(".dot")).toBeTruthy();
    const mini = container.querySelector(".rt-mini")!;
    expect(mini.textContent).toContain("$680–750");
    expect(mini.querySelector(".rd-lede")?.textContent).toMatch(/^Back the Mac up/);
    expect([...mini.querySelectorAll(".rd-chip")]).toHaveLength(2);
    expect(mini.querySelector("button, a, input, nav")).toBeNull();
    expect(container.querySelector(".rt-meta")?.textContent).toContain("NAS backup one-pager");
    expect(container.querySelector(".rt-meta")?.textContent).toContain("2 of 2 steps");
    // Parley's own meta line carries the task title, never the lead's title (§4 rule 6).
    expect(container.querySelector(".rt-meta b")?.textContent).toBe("NAS backup one-pager");
    expect(container.querySelector(".rt-meta")?.textContent).not.toContain("Nightly");
    expect(screen.getByRole("button", { name: "Send it back" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Read the result" }).className).toContain("btn-primary");
    expect(container.querySelector(".task-file")).toBeNull();
    expect(container.textContent).not.toContain("Accept the result");
  });

  it("Read the result opens the reader; the thumbnail is one target that does the same", async () => {
    const user = userEvent.setup();
    const { container, id } = await mountCard();
    await user.click(screen.getByRole("button", { name: "Read the result" }));
    expect(ui.get().openTask?.id).toBe(id);
    act(() => uiActions.closeTask());
    await user.click(container.querySelector("button.rt-thumb")!);
    expect(ui.get().openTask?.id).toBe(id);
  });

  it("while the pane shows this result the primary drops to a secondary Open", async () => {
    const { id } = await mountCard();
    act(() => uiActions.openTask(id));
    const open = await screen.findByRole("button", { name: "Open" });
    expect(open.className).not.toContain("btn-primary");
    expect(screen.queryByRole("button", { name: "Read the result" })).toBeNull();
    expect(document.querySelectorAll(".task-card .btn-primary")).toHaveLength(0);
  });

  it("with no stored preview it is the file row, as today", async () => {
    const { container } = await mountCard("nas", (b) => {
      const w = b.tasks.watchCard.bind(b.tasks);
      vi.spyOn(b.tasks, "watchCard").mockImplementation((m, cb) => w(m, (c) => cb(c ? { ...c, resultPreview: null } : c)));
    });
    await screen.findByText("Waiting for you");
    expect(container.querySelector(".rt-thumb")).toBeNull();
    expect(container.querySelector(".task-file")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Read the result" })).toBeTruthy();
  });

  it("is drawn from tasks.card alone: the room never asks for the result text", async () => {
    const backend = new DemoBackend("full");
    backend.start();
    await backend.tasks.seed("nas");
    const watchTask = vi.spyOn(backend.tasks, "watchTask");
    const card = backend.getState().messages.find((m) => m.topic === "task")!;
    render(
      <Tooltip.Provider>
        <RoomProvider backend={backend}>
          <TaskRoomCard messageId={card.id} fallbackText={card.text} />
        </RoomProvider>
      </Tooltip.Provider>,
    );
    await screen.findByRole("button", { name: "Read the result" });
    expect(watchTask).not.toHaveBeenCalled();
  });

  it("a card in another state is the card it was (no thumbnail)", async () => {
    const backend = new DemoBackend("full");
    backend.start();
    await backend.tasks.seed("running");
    const card = backend.getState().messages.find((m) => m.topic === "task")!;
    const { container } = render(
      <Tooltip.Provider>
        <RoomProvider backend={backend}>
          <TaskRoomCard messageId={card.id} fallbackText={card.text} />
        </RoomProvider>
      </Tooltip.Provider>,
    );
    await waitFor(() => expect(container.querySelector(".task-card")).toBeTruthy());
    expect(container.querySelector(".rt-card, .rt-thumb")).toBeNull();
  });
});

async function mountPage(opts: { full?: boolean; intent?: "send-back" | null } = {}) {
  const backend = new DemoBackend("full");
  backend.start();
  const id = await backend.tasks.seed("nas");
  render(
    <Tooltip.Provider>
      <RoomProvider backend={backend}>
        <TaskPage taskId={id} full={opts.full ?? false} intent={opts.intent ?? null} />
      </RoomProvider>
    </Tooltip.Provider>,
  );
  const result = await screen.findByTestId("task-result");
  return { backend, id, result };
}

describe("the reader on the task page", () => {
  it("the panel bar, the page, From the board after the end rule, and the footer", async () => {
    const { result } = await mountPage();
    expect(document.querySelector(".pane-head .pane-meta")?.textContent).toBe("Result");
    expect(screen.getByRole("button", { name: "Open as a full page" })).toBeTruthy();
    expect(within(result).getByRole("heading", { level: 1, name: "Nightly Mac-to-NAS backup plan" })).toBeTruthy();
    const board = within(result).getByTestId("board-facts");
    expect(board.textContent).toContain("From the board");
    expect(board.textContent).toContain("Written by Parley");
    expect(board.textContent).toContain("Outline the plan in 5 lines");
    expect(result.querySelector(".rd-end")?.textContent).toBe("End of Muse's text");
    expect(result.querySelector(".rd-lead")?.contains(board)).toBe(false);
    const foot = result.querySelector(".rd-foot")!;
    expect(foot.textContent).toContain("Not yet accepted. Accepting puts this page in");
    expect(within(foot as HTMLElement).getByRole("button", { name: "Send it back" })).toBeTruthy();
    expect(within(foot as HTMLElement).getByRole("button", { name: "Accept the result" }).className).toContain("btn-primary");
  });

  it("credits Instinct on Rough costs (the owner took a turn)", async () => {
    const { result } = await mountPage();
    const sub = [...result.querySelectorAll(".rd-sub")].find((s) => s.textContent?.includes("USD"))!;
    expect(sub.textContent).toContain("Instinct");
  });

  it("As written shows the filed bytes; both views send the same hash on Accept", async () => {
    const user = userEvent.setup();
    const { backend, id, result } = await mountPage();
    let hash = "";
    backend.tasks.watchTask(id, {}, (d) => (hash = d!.task.result!.contentHash))();
    const act_ = vi.spyOn(backend.tasks, "act");
    await user.click(within(result).getByRole("button", { name: "As written" }));
    expect(result.querySelector(".rd-written")?.textContent).toBe(NAS_FULL_TEXT);
    await user.click(within(result).getByRole("button", { name: "Accept the result" }));
    await waitFor(() => expect(act_).toHaveBeenCalledWith(expect.objectContaining({ op: "acceptResult", contentHash: hash })));
  });

  it("Send it back opens one line above the footer buttons and returns the work to the lead", async () => {
    const user = userEvent.setup();
    const { backend, id, result } = await mountPage({ intent: "send-back" });
    expect(result.querySelector(".rd-foot .rd-sendback")).toBeTruthy();
    await user.type(within(result).getByLabelText("What should change"), "Shorter please");
    await user.click(within(result).getByRole("button", { name: "Send" }));
    await waitFor(() => {
      let status = "";
      backend.tasks.watchTask(id, {}, (d) => (status = d!.task.status))();
      expect(status).toBe("running");
    });
  });

  it("the task board is still one menu item away, and the menu brings the result back", async () => {
    const user = userEvent.setup();
    await mountPage();
    await user.click(screen.getByRole("button", { name: "Task actions" }));
    await user.click(await screen.findByRole("menuitem", { name: /Show the task board/ }));
    await screen.findByTestId("task-goal");
    expect(screen.queryByTestId("task-result")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Task actions" }));
    await user.click(await screen.findByRole("menuitem", { name: /Back to the result/ }));
    await screen.findByTestId("task-result");
  });

  it("the full reader lays two sections side by side", async () => {
    const { result } = await mountPage({ full: true });
    expect(result.querySelector(".rd-cols")).toBeTruthy();
    expect(result.querySelector(".rd-full")).toBeTruthy();
  });
});
