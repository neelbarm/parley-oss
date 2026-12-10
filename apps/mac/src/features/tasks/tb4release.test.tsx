// Ownership: the TB4 follow-ups on the Mac — the release list under a result in review, Accept sending its hash, RELEASE_CHANGED saying
// what happened, result cards read "Parley", and the Ping text built by core.
import { Tooltip } from "@base-ui/react/tooltip";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ui } from "../../app/uiStore";
import { DemoBackend } from "../../data/demo/demoBackend";
import type { TaskScene } from "../../data/demo/demoTasks";
import { artifactSummarySchema } from "../../data/live/convexApi";
import { taskPageSchema } from "../../data/live/taskSchemas";
import { RoomProvider } from "../../data/RoomContext";
import { DocByline } from "../artifacts/Blocks";
import { PlaygroundPlace } from "../playground/PlaygroundPlace";
import { RELEASE_CHANGED_SENTENCE, RELEASE_HASH_REQUIRED_SENTENCE } from "./useTaskActions";
import { TaskPage } from "./TaskPage";

const toasts = vi.hoisted(() => ({ error: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => {
  const toast = Object.assign((m: string, o?: unknown) => toasts.message(m, o), { error: toasts.error });
  return { toast, Toaster: () => null };
});
afterEach(() => {
  toasts.error.mockReset();
  toasts.message.mockReset();
  ui.update((s) => ({ ...s, openTask: null }));
});

async function mount(scene: TaskScene) {
  const backend = new DemoBackend("full");
  backend.start();
  const id = await backend.tasks.seed(scene);
  render(
    <Tooltip.Provider>
      <RoomProvider backend={backend}>
        <TaskPage taskId={id} full={false} intent={null} />
      </RoomProvider>
    </Tooltip.Provider>,
  );
  return { backend, id };
}

describe("the release list", () => {
  it("shows what Accept also shares, with kind and author, under the result in review", async () => {
    await mount("review");
    const list = await screen.findByTestId("task-release");
    expect(list.textContent).toContain("Accepting also shares these with the room:");
    expect(within(list).getByText("Draft itinerary")).toBeTruthy();
    expect(list.textContent).toMatch(/Note, by /);
  });

  it("is absent when the list is empty (a task that is not in review)", async () => {
    await mount("running");
    await waitFor(() => expect(document.querySelector("[data-status=running]")).not.toBeNull());
    expect(screen.queryByTestId("task-release")).toBeNull();
  });

  it("Accept sends the hash of the list the owner was shown", async () => {
    const { backend, id } = await mount("review");
    const act_ = vi.spyOn(backend.tasks, "act");
    await userEvent.click(await screen.findByRole("button", { name: /Accept/ }));
    await waitFor(() => expect(act_).toHaveBeenCalled());
    const call = act_.mock.calls[0]![0];
    expect(call.op).toBe("acceptResult");
    expect((call as { releaseHash?: string }).releaseHash).toMatch(/^release-/);
    expect(id).toBeTruthy();
  });

  it("RELEASE_CHANGED says what happened, writes nothing, and the page shows the new list", async () => {
    const { backend, id } = await mount("review");
    await screen.findByTestId("task-release");
    act(() => backend.tasks.changeRelease(id));
    await userEvent.click(screen.getByRole("button", { name: /Accept/ }));
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(RELEASE_CHANGED_SENTENCE));
    expect(RELEASE_CHANGED_SENTENCE).toBe("What Accept shares changed. Look again.");
    let status = "";
    backend.tasks.watchTask(id, {}, (d) => (status = d?.task.status ?? ""))();
    expect(status).toBe("review");
  });

  it("the live reader keeps the list and the hash, and tolerates a server without them", () => {
    const base = { task: { id: "t", roomId: "r", status: "review", title: "x", budget: { turnsMax: 1, turnsUsed: 0, writesMax: 1, writesUsed: 0 } } };
    const withList = taskPageSchema.parse({ ...base, releaseOnAccept: [{ artifactId: "a", title: "Doc", kind: "markdown", author: "duet" }], releaseHash: "h" });
    expect(withList!.releaseOnAccept).toHaveLength(1);
    expect(withList!.releaseHash).toBe("h");
    expect(taskPageSchema.parse(base)!.releaseOnAccept).toBeUndefined();
  });
});

describe("result cards read Parley", () => {
  const card = { id: "a1", author: "owner", title: "Result of x", kind: "markdown", currentVersion: 1, filedBy: null, ticks: {}, slug: null, createdAt: 1, updatedAt: 2, resultCardOf: "task1" };

  it("the summary keeps resultCardOf", () => {
    expect(artifactSummarySchema.parse(card).resultCardOf).toBe("task1");
  });

  it("the byline says Parley, not You", () => {
    render(<DocByline author="owner" label="Parley" where="Note, in Main" />);
    expect(screen.getByText("Parley")).toBeTruthy();
    expect(screen.queryByText("You")).toBeNull();
  });

  it("the shelf says Parley, not yours", async () => {
    const backend = new DemoBackend("full");
    backend.start();
    const priv = backend as unknown as { roomsMap: Map<string, { artifacts: Record<string, unknown> }>; publish: () => void };
    const room = priv.roomsMap.get("room-main")!;
    room.artifacts = { ...room.artifacts, a1: card };
    priv.publish();
    render(
      <Tooltip.Provider>
        <RoomProvider backend={backend}>
          <PlaygroundPlace />
        </RoomProvider>
      </Tooltip.Provider>,
    );
    const row = await screen.findByRole("button", { name: /Result of x/ });
    expect(row.textContent).toContain("Parley");
    expect(row.textContent).not.toContain("yours");
  });
});

describe("the Ping text", () => {
  it("is built by core's taskPingText: the owner is named in the third person to an agent, never you", async () => {
    const backend = new DemoBackend("full");
    backend.start();
    const id = await backend.tasks.seed("waiting-dots");
    const out = await backend.tasks.pingText(id, "dots");
    expect(out).not.toBeNull();
    expect(out!.text).not.toMatch(/\[by you\]|by you\b/i);
    expect(out!.text.length).toBeGreaterThan(40);
  });
});

describe("RELEASE_HASH_REQUIRED (Lane-B polish)", () => {
  const pageOf = (backend: DemoBackend, id: string) => {
    let out: ReturnType<typeof taskPageSchema.parse> | null = null;
    backend.tasks.watchTask(id, {}, (d) => (out = d as never))();
    return out!;
  };

  it("the demo refuses an Accept with no hash in the server's sentence, after a stale text and before a stale list", async () => {
    const backend = new DemoBackend("full");
    backend.start();
    const id = await backend.tasks.seed("review");
    const page = pageOf(backend, id);
    const contentHash = page.task.result!.contentHash;
    await expect(backend.tasks.act({ op: "acceptResult", taskId: id, clientId: "a1", contentHash })).rejects.toThrow(RELEASE_HASH_REQUIRED_SENTENCE);
    await expect(backend.tasks.act({ op: "acceptResult", taskId: id, clientId: "a2", contentHash: "stale" })).rejects.toThrow(/changed since you read it|result changed/i);
    backend.tasks.changeRelease(id);
    await expect(backend.tasks.act({ op: "acceptResult", taskId: id, clientId: "a3", contentHash, releaseHash: page.releaseHash! })).rejects.toThrow(/would share with the room changed/);
    expect(pageOf(backend, id).task.status).toBe("review");
    await backend.tasks.act({ op: "acceptResult", taskId: id, clientId: "a4", contentHash, releaseHash: pageOf(backend, id).releaseHash! });
    expect(pageOf(backend, id).task.status).toBe("done");
  });

  it("Accept always sends the hash the page served, in the same call as the content hash", async () => {
    const { backend } = await mount("review");
    const act_ = vi.spyOn(backend.tasks, "act");
    await userEvent.click(await screen.findByRole("button", { name: /Accept/ }));
    await waitFor(() => expect(act_).toHaveBeenCalledTimes(1));
    expect(act_.mock.calls[0]![0]).toEqual({ op: "acceptResult", taskId: expect.any(String), clientId: expect.any(String), contentHash: expect.any(String), releaseHash: expect.stringMatching(/^release-/) });
  });

  it("the toast says the server's sentence for the code, and the fixed sentence when only the bare code came", async () => {
    const { backend } = await mount("review");
    const refusal = (message: string | undefined) => Object.assign(new Error(message ?? "Something went wrong. Try again."), { cause: { data: { code: "RELEASE_HASH_REQUIRED", ...(message ? { message } : {}) } } });
    vi.spyOn(backend.tasks, "act").mockRejectedValueOnce(refusal("Server words for it.")).mockRejectedValueOnce(refusal(undefined));
    await userEvent.click(await screen.findByRole("button", { name: /Accept/ }));
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith("Server words for it."));
    await userEvent.click(await screen.findByRole("button", { name: /Accept/ }));
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(RELEASE_HASH_REQUIRED_SENTENCE));
    expect(RELEASE_HASH_REQUIRED_SENTENCE).toBe("This version of the app cannot accept a result safely. Update the app, then accept it.");
  });
});
