// Ownership: TW3 review fixes (Opus): the council's pause names the round that had nobody, the sealed lines say what the agents can
// really read in each round, a pick is absent only when the council says so, the card's meter draws a paused or ended council truly,
// the clock says what happens when its time is up and stops ticking, the small buttons keep 44 pt targets apart, and the Playground
// row of a council shows its round instead of "No steps yet.".
import { act, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { councilThumb, TaskShelfRow } from "../components/places/TaskShelfRow";
import { Countdown, CouncilRounds } from "../components/tasks/CouncilPage";
import { buildDemoRoom } from "../data/demoFixtures";
import { createDemoTasks } from "../data/tasks/demo";
import { TasksScope } from "../data/tasks/TasksContext";
import type { TaskCardView, TaskListItem, TaskPage, TasksBackend } from "../data/tasks/types";
import { councilCardPlan } from "../room/councilCard";
import { councilBlock, picksOf, sealedLine } from "../room/councilWords";
import { resetTaskActs } from "../room/useTaskActs";
import { makeActions, makeState, Providers } from "./harness";

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), canGoBack: () => true, back: jest.fn(), replace: jest.fn() }),
  useLocalSearchParams: () => ({}),
  useFocusEffect: () => undefined,
}));

const seed = buildDemoRoom(Date.parse("2026-12-09T09:00:00"));
const artifacts = Object.fromEntries(seed.artifacts.map((a) => [a.summary.id, a.summary]));
const versions = Object.fromEntries(seed.artifacts.map((a) => [a.summary.id, a.versions]));

function Shell({ backend, children }: { backend: TasksBackend; children: ReactNode }) {
  return (
    <Providers state={makeState({ artifacts, versions, roomId: "demo-main", roomName: "Main" })} actions={makeActions()}>
      <TasksScope backend={backend}>{children}</TasksScope>
    </Providers>
  );
}

const listOf = (b: TasksBackend): TaskListItem[] => {
  let out: TaskListItem[] = [];
  b.watchList(null, (l) => (out = l))();
  return out;
};
const pageOf = (b: TasksBackend, id: string): TaskPage => {
  let page: TaskPage | null = null;
  b.watchPage(id, (p) => (page = p))();
  return page!;
};
const seeded = (s: string) => createDemoTasks({ now: Date.now(), seed: s as never });
const titled = (b: TasksBackend, title: string) => listOf(b).find((x) => x.title === title)!;

function renderRounds(b: TasksBackend, page: TaskPage) {
  return render(
    <Shell backend={b}>
      <CouncilRounds
        task={page.task}
        page={page}
        logRows={page.log}
        threadRows={page.thread}
        now={Date.now()}
        act={async () => true}
        actBusy={() => false}
        onClose={() => undefined}
        closing={false}
        onBasis={() => undefined}
        basisBusy={false}
        onPing={() => undefined}
        pingable={() => false}
        onReader={() => undefined}
        onOpenResult={() => undefined}
      />
    </Shell>,
  );
}

const card = (over: Partial<TaskCardView> & { council: TaskCardView["council"] }): TaskCardView => ({
  taskId: "t1",
  title: "Which NAS backup tool?",
  status: "running",
  waitReason: null,
  line: "No steps yet.",
  done: 0,
  total: 0,
  budget: { turnsMax: 7, turnsUsed: 2, writesMax: 6, writesUsed: 0, perAgentMax: 3 },
  deadlineAt: Date.now() + 3_600_000,
  steps: [],
  members: ["muse", "instinct", "duet"],
  ...over,
});
const council = (phase: 1 | 2 | 3, answered: number, expected: number, waitingForRound = false) => ({ phase, phaseEndsAt: Date.now() + 60_000, askEachRound: false, waitingForRound, answered, expected });

beforeEach(() => resetTaskActs());
afterEach(() => jest.useRealTimers());

describe("nobody answered round 1", () => {
  it("core opens round 2 with nobody to ask: the pause names round 1, not round 2, on the page and on the card", async () => {
    const b = createDemoTasks({ now: Date.now(), enabled: true });
    const made = await b.create({ type: "council", title: "Which NAS?", goal: "Which NAS backup tool?", members: [{ participant: "muse" }, { participant: "instinct" }], lead: "muse", turnsMax: 12, checkpointEvery: null, deadlineMs: 24 * 3_600_000 }, null, "c1");
    await b.start(made.taskId, "s1");
    await b.closeCouncilRound(made.taskId, "x1");
    const page = pageOf(b, made.taskId);
    // the state core leaves: round 2 is current and waits on the owner with nobody to ask
    expect(page.task).toMatchObject({ status: "waiting_owner", waitReason: "nobody" });
    expect(page.task.council!.phase).toBe(2);
    expect(councilBlock(page.task)!.title).toBe("Nobody answered round 1.");
    expect(councilBlock(page.task)!.sentence).toMatch(/round 2 has nobody to ask/i);
    await renderRounds(b, page);
    expect(screen.getByText("Nobody answered round 1.")).toBeTruthy();
    expect(screen.queryByText("Nobody answered round 2.")).toBeNull();
    expect(screen.getByLabelText("Open round 3")).toBeTruthy();
    const plan = councilCardPlan(card({ status: "waiting_owner", waitReason: "nobody", council: council(2, 0, 0) }), Date.now());
    expect(plan.model.now).toEqual([{ b: "Nobody answered round 1." }]);
  });
});

describe("the sealed lines say what the agents can read", () => {
  it("round one's answers: sealed while round 1 is open; read by the members under letters, without names, during round 2", () => {
    const one = pageOf(seeded("council-1"), titled(seeded("council-1"), "Which NAS backup tool?").id).task;
    expect(sealedLine(one, 1)).toBe("Sealed: no agent can read another's answer. You can read every answer.");
    const b2 = seeded("council-2");
    const two = pageOf(b2, titled(b2, "Rent or buy the camera").id).task;
    expect(sealedLine(two, 1)).toBe("In round 2 the members read these under letters, without names. You see the names.");
    expect(sealedLine(two, 2)).toBe("Sealed from the agents until round 3. You can read every answer.");
  });

  it("round 1's description does not claim nobody sees another answer until round 3", async () => {
    const b = seeded("council-2");
    await renderRounds(b, pageOf(b, titled(b, "Rent or buy the camera").id));
    expect(String(screen.getByTestId("round-what-1").props.children)).not.toMatch(/until round 3/);
    expect(screen.getByText("In round 2 the members read these under letters, without names. You see the names.")).toBeTruthy();
  });
});

describe("a pick is absent only when the council says so", () => {
  it("a member who answered round 1 is not named absent when its row is outside the loaded log page", () => {
    const b = seeded("council-review");
    const page = pageOf(b, titled(b, "Standing desk or not").id);
    // the log page is bounded: drop Muse's round-one row as if it were further back
    const log = page.log.filter((r) => !(r.actor === "muse" && r.phase === 1 && r.sealed));
    const muse = picksOf(page.task, log, page.thread).find((p) => p.handle === "muse")!;
    expect(muse.absent).toBe(false);
    expect(muse.line).toBeNull();
  });
});

describe("the card's round meter", () => {
  const meter = (c: TaskCardView) => councilCardPlan(c, Date.now()).model.steps;
  it("draws only the rounds that are over as done", () => {
    expect(meter(card({ council: council(2, 1, 2) }))).toEqual(["done", "doing", "todo"]);
    // the owner's tap: round 1 is over, round 2 not yet open
    expect(meter(card({ status: "waiting_owner", waitReason: "round", council: council(1, 3, 3, true) }))).toEqual(["done", "todo", "todo"]);
    // round 3 closed without the chair: the verdict is not done
    expect(meter(card({ status: "waiting_owner", waitReason: "nobody", council: council(3, 0, 1) }))).toEqual(["done", "done", "todo"]);
    // stopped or expired in round 1: nothing is done
    expect(meter(card({ status: "stopped", council: council(1, 1, 3) }))).toEqual(["todo", "todo", "todo"]);
    expect(meter(card({ status: "expired", council: council(2, 0, 2) }))).toEqual(["done", "todo", "todo"]);
    // a filed or accepted verdict: all three
    expect(meter(card({ status: "review", council: council(3, 1, 1) }))).toEqual(["done", "done", "done"]);
    expect(meter(card({ status: "done", council: council(3, 1, 1) }))).toEqual(["done", "done", "done"]);
  });
});

describe("the clock once its time is up", () => {
  it("rounds 1 and 2: Parley closes the round itself; round 3: says the chair still owes the verdict; and it stops ticking", async () => {
    jest.useFakeTimers();
    const b = seeded("council-1");
    const started = jest.spyOn(global, "setInterval");
    const cleared = jest.spyOn(global, "clearInterval");
    await render(
      <Shell backend={b}>
        <Countdown endsAt={Date.now() + 1500} phase={2} />
      </Shell>,
    );
    const clockIds = started.mock.results.filter((r, i) => started.mock.calls[i]![1] === 1000).map((r) => r.value);
    expect(clockIds).toHaveLength(1);
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    expect(screen.getByTestId("round-clock-over").props.children).toBe("The round's time is up. Parley closes it in a moment.");
    // its one interval is cleared once the time is up
    expect(cleared.mock.calls.map((c) => c[0])).toContain(clockIds[0]);
    started.mockRestore();
    cleared.mockRestore();
    await render(
      <Shell backend={b}>
        <Countdown endsAt={Date.now() - 1000} phase={3} />
      </Shell>,
    );
    expect(screen.getByTestId("round-clock-over").props.children).toBe("No time is left on this round's clock. The chair still owes the verdict.");
  });
});

describe("44 pt targets", () => {
  it("roll-call rows are 44 pt, and an answer's Show all and Mark as the basis each sit in their own 44 pt band", async () => {
    const b = seeded("council-2");
    const page = pageOf(b, titled(b, "Rent or buy the camera").id);
    // a long round-one answer: Show all and Mark as the basis are both under it
    await renderRounds(b, { ...page, thread: page.thread.map((r, i) => (i === 0 ? { ...r, text: r.text.repeat(4) } : r)) });
    const flat = (s: unknown) => Object.assign({}, ...[s].flat(3).filter(Boolean)) as { minHeight?: number };
    expect(flat(screen.getByTestId("roll-1-muse").props.style).minHeight).toBeGreaterThanOrEqual(44);
    // Muse's round-one answer is long: both of its controls are present
    const first = screen.getAllByTestId(/^answer-\d+$/)[0]!.props.testID.replace("answer-", "");
    expect(flat(screen.getByTestId(`show-all-${first}`).props.style).minHeight).toBeGreaterThanOrEqual(44);
    expect(flat(screen.getByTestId(`basis-row-${first}`).props.style).minHeight).toBeGreaterThanOrEqual(44);
  });
});

describe("the Playground row of a council", () => {
  it("shows the round from tasks.list, never 'No steps yet.', and falls back to 'Council' on an older server", async () => {
    const b = seeded("council");
    const camera = titled(b, "Rent or buy the camera");
    expect(camera.council).toEqual({ phase: 2, waitingForRound: false });
    const row = (item: TaskListItem) => (
      <Shell backend={b}>
        <TaskShelfRow item={item} roomName="Main" last onOpen={jest.fn()} />
      </Shell>
    );
    await render(row(camera));
    expect(screen.getByText("Council, round 2 of 3")).toBeTruthy();
    expect(screen.queryByText("No steps yet.")).toBeNull();
    expect(screen.queryByText(/steps/)).toBeNull();
    await render(row(titled(b, "Which city for the March trip?")));
    expect(screen.getByText("Council, round 2 is ready")).toBeTruthy();
    // the miniature is the three rounds: round 1 closed for the owner's tap is done
    expect(councilThumb(titled(b, "Which city for the March trip?"))).toEqual(["done", "todo", "todo"]);
    expect(councilThumb(camera)).toEqual(["done", "doing", "todo"]);
    await render(row(titled(b, "Standing desk or not")));
    expect(screen.getByText("Verdict")).toBeTruthy();
    const { council: _gone, ...older } = camera;
    void _gone;
    await render(row(older));
    expect(screen.getByText("Council")).toBeTruthy();
    expect(screen.queryByText("No steps yet.")).toBeNull();
  });
});
