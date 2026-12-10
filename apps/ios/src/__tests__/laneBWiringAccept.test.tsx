// Ownership: Lane-B polish on Accept: `tasks.acceptResult` refuses a missing `releaseHash` (`RELEASE_HASH_REQUIRED`). The app always sends the hash its
// page served, an empty release list included, and a refusal reads as the server's sentence. The adapter is checked against a stub client for the
// function and its arguments; the screen is drawn on the demo backend, which refuses the same way.
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { getFunctionName } from "convex/server";
import type { ReactNode } from "react";
import { buildDemoRoom } from "../data/demoFixtures";
import { createDemoTasks } from "../data/tasks/demo";
import { createLiveTasks } from "../data/tasks/live";
import { TasksScope } from "../data/tasks/TasksContext";
import { TaskError, type TaskPage, type TasksBackend } from "../data/tasks/types";
import { RELEASE_HASH_WORDS, resetTaskActs } from "../room/useTaskActs";
import { TaskScreen } from "../screens/TaskScreen";
import { makeActions, makeState, Providers } from "./harness";

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), canGoBack: () => true, back: jest.fn(), replace: jest.fn() }),
  useLocalSearchParams: () => ({}),
  useFocusEffect: (cb: () => void) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require("react").useEffect(cb, [cb]);
  },
}));
jest.mock("../components/room/ArtifactLink", () => ({ ArtifactLink: ({ children }: { children: unknown }) => children }));
jest.mock("../components/RequireRoom", () => ({ RequireRoom: ({ children }: { children: unknown }) => children }));
jest.mock("../data/placesData", () => ({ useShelf: () => ({ status: "ready", items: [], failedRooms: 0, ensure: jest.fn(), refresh: jest.fn() }) }));

const seed = buildDemoRoom(Date.parse("2026-12-09T09:00:00"));
const artifacts = Object.fromEntries(seed.artifacts.map((a) => [a.summary.id, a.summary]));
const versions = Object.fromEntries(seed.artifacts.map((a) => [a.summary.id, a.versions]));
const SENTENCE = "This version of the app cannot accept a result safely. Update the app, then accept it.";

function Shell({ backend, children }: { backend: TasksBackend; children: ReactNode }) {
  return (
    <Providers state={makeState({ artifacts, versions, roomId: "demo-main", roomName: "Main" })} actions={makeActions()}>
      <TasksScope backend={backend}>{children}</TasksScope>
    </Providers>
  );
}
const idOf = (b: TasksBackend, title: string) => {
  let id = "";
  b.watchList(null, (l) => (id = l.find((x) => x.title === title)!.id))();
  return id;
};
const pageOf = (b: TasksBackend, id: string) => {
  let p: TaskPage | null = null;
  b.watchPage(id, (x) => (p = x))();
  return p as TaskPage | null;
};
const TITLE = "Quarterly taxes checklist";

beforeEach(() => resetTaskActs());

describe("the adapter sends the hash it is given and shows the server's refusal", () => {
  const mutation = jest.fn();
  const client = { query: jest.fn(), mutation, watchQuery: jest.fn() };
  const live = createLiveTasks(client as never, "TOK");
  const ok = { taskId: "tasks:1", status: "done", waitReason: null, deduped: false };
  beforeEach(() => mutation.mockReset());

  it("tasks:acceptResult gets the session, ids, content hash and release hash, exactly", async () => {
    mutation.mockResolvedValueOnce(ok);
    await live.acceptResult("tasks:1", "CONTENT", "c-1", "RELEASE");
    const [ref, args] = mutation.mock.calls[0]!;
    expect([getFunctionName(ref), args]).toEqual(["tasks:acceptResult", { sessionToken: "TOK", clientId: "c-1", taskId: "tasks:1", contentHash: "CONTENT", releaseHash: "RELEASE" }]);
  });

  it("an empty release list still carries the hash the page served (the server hashes the empty list too)", async () => {
    mutation.mockResolvedValueOnce(ok);
    const emptyListHash = "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945";
    await live.acceptResult("tasks:1", "CONTENT", "c-2", emptyListHash);
    expect(mutation.mock.calls[0]![1]).toMatchObject({ releaseHash: emptyListHash });
  });

  it("RELEASE_HASH_REQUIRED comes back as its code and the server's sentence, with nothing else of the request", async () => {
    mutation.mockRejectedValueOnce({ data: { code: "RELEASE_HASH_REQUIRED", message: SENTENCE }, cause: "TOK" });
    const e = await live.acceptResult("tasks:1", "CONTENT", "c-3", undefined).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(TaskError);
    expect(e).toMatchObject({ code: "RELEASE_HASH_REQUIRED", message: SENTENCE });
    expect(mutation.mock.calls[0]![1]).not.toHaveProperty("releaseHash");
    expect((e as TaskError & { cause?: unknown }).cause).toBeUndefined();
  });
});

describe("Accept on the screen", () => {
  const open = async (b: TasksBackend) => {
    await render(
      <Shell backend={b}>
        <TaskScreen id={idOf(b, TITLE)} />
      </Shell>,
    );
  };

  it("an empty release list sends the hash the page gave, never none at all", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "review" });
    const id = idOf(b, TITLE);
    b.demo!.setRelease(id, []);
    const page = pageOf(b, id)!;
    expect(page.releaseOnAccept).toEqual([]);
    expect(page.releaseHash).toEqual(expect.any(String));
    const accept = jest.fn(b.acceptResult);
    await open({ ...b, acceptResult: accept });
    await fireEvent.press(screen.getByLabelText("Accept the result"));
    await waitFor(() => expect(screen.getByText("Done.")).toBeTruthy());
    expect(accept).toHaveBeenCalledTimes(1);
    expect(accept).toHaveBeenCalledWith(id, page.task.result!.contentHash, expect.stringMatching(/^app-accept-/), page.releaseHash);
  });

  it("the reader's \"As written\" view accepts the same bytes: the hash sent is the page's, in both views", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "review" });
    const id = idOf(b, TITLE);
    const page = pageOf(b, id)!;
    const accept = jest.fn(b.acceptResult);
    await open({ ...b, acceptResult: accept });
    await fireEvent.press(screen.getByTestId("as-written-toggle"));
    expect(screen.getByTestId("as-written-text").props.children).toBe(page.task.result!.content);
    await fireEvent.press(screen.getByLabelText("Accept the result"));
    await waitFor(() => expect(accept).toHaveBeenCalledTimes(1));
    expect(accept).toHaveBeenCalledWith(id, page.task.result!.contentHash, expect.stringMatching(/^app-accept-/), page.releaseHash);
  });

  it("a page that came without a hash is refused with the sentence, and nothing is accepted", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "review" });
    const id = idOf(b, TITLE);
    const accept = jest.fn(b.acceptResult);
    const old: TasksBackend = {
      ...b,
      acceptResult: accept,
      watchPage: (tid, cb) => b.watchPage(tid, (p) => cb(p ? { ...p, releaseHash: undefined } : p)),
    };
    await open(old);
    await fireEvent.press(screen.getByLabelText("Accept the result"));
    await waitFor(() => expect(screen.getByText(SENTENCE)).toBeTruthy());
    expect(accept).toHaveBeenCalledWith(id, expect.any(String), expect.any(String), undefined);
    expect(pageOf(b, id)!.task.status).toBe("review");
    expect(RELEASE_HASH_WORDS).toBe(SENTENCE);
  });

  it("the demo refuses a missing hash only after the other checks, as the server does", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "review" });
    const id = idOf(b, TITLE);
    const page = pageOf(b, id)!;
    const refusal = async (p: Promise<unknown>) => ((await p.then(() => null, (x: unknown) => x)) as TaskError).code;
    expect(await refusal(b.acceptResult(id, "stale", "x1", undefined))).toBe("HASH_MISMATCH");
    expect(await refusal(b.acceptResult(id, page.task.result!.contentHash, "x2", undefined))).toBe("RELEASE_HASH_REQUIRED");
    expect(await refusal(b.acceptResult(id, page.task.result!.contentHash, "x3", "wrong"))).toBe("RELEASE_CHANGED");
    expect(pageOf(b, id)!.task.status).toBe("review");
  });
});
