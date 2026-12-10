// Ownership: The council view on the iPhone/web app (TM3/TW3): choosing a council on the start sheet, the council page (a roll-call and the
// answers of each round, the clock, Close round now, Open the next round, the basis), the room card from `tasks.card` alone, and the verdict
// in review with "How they got here". It runs on the demo backend, which runs core's own rules. Agent text is drawn as plain text, never as
// Parley's line.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { Alert } from "react-native";
import type { ReactNode } from "react";
import { TaskRoomCard } from "../components/room/TaskRoomCard";
import { buildDemoRoom } from "../data/demoFixtures";
import { createDemoTasks } from "../data/tasks/demo";
import { TasksScope } from "../data/tasks/TasksContext";
import type { TaskPage, TasksBackend } from "../data/tasks/types";
import { resetTaskActs } from "../room/useTaskActs";
import { NewTaskSheet } from "../screens/NewTaskSheet";
import { TaskScreen } from "../screens/TaskScreen";
import { makeActions, makeState, Providers } from "./harness";

const mockBack = jest.fn();
const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, canGoBack: () => true, back: mockBack, replace: jest.fn() }),
  useLocalSearchParams: () => ({}),
  useFocusEffect: (cb: () => void) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require("react").useEffect(cb, [cb]);
  },
}));
jest.mock("../components/room/ArtifactLink", () => ({ ArtifactLink: ({ children }: { children: unknown }) => children }));
jest.mock("../components/RequireRoom", () => ({ RequireRoom: ({ children }: { children: unknown }) => children }));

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
const idOf = (b: TasksBackend, title: string) => {
  let id = "";
  b.watchList(null, (l) => (id = l.find((x) => x.title === title)!.id))();
  return id;
};
const cardOf = (b: TasksBackend, title: string) => b.demo!.seededCards().find((c) => c.text.includes(title))!.messageId;
const spied = (b: TasksBackend, over: Partial<TasksBackend>): TasksBackend => ({ ...b, ...over });
const flush = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};
function answerAlerts(yes: boolean) {
  return jest.spyOn(Alert, "alert").mockImplementation((_t, _m, buttons) => {
    buttons?.find((x) => (yes ? x.style !== "cancel" : x.style === "cancel"))?.onPress?.();
  });
}
const seeded = (seedName: string) => createDemoTasks({ now: Date.now(), seed: seedName as never });
const open = async (b: TasksBackend, title: string) => {
  await render(
    <Shell backend={b}>
      <TaskScreen id={idOf(b, title)} />
    </Shell>,
  );
};

beforeEach(() => {
  mockPush.mockClear();
  mockBack.mockClear();
  resetTaskActs();
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe("starting a council", () => {
  const sheet = async (b: TasksBackend) => {
    await render(
      <Shell backend={b}>
        <NewTaskSheet />
      </Shell>,
    );
  };

  it("offers Work together and Council; Council says in one plain line what happens, and asks for a question, the members, the chair and 'Ask me before each round'", async () => {
    const b = createDemoTasks({ now: Date.now(), enabled: true });
    await sheet(b);
    expect(screen.getByLabelText("Work together")).toBeTruthy();
    expect(screen.queryByTestId("council-explain")).toBeNull();
    expect(screen.getByLabelText("The goal")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Council"));
    expect(screen.getByTestId("council-explain").props.children).toBe("Each answers alone, then they critique each other without names, then the chair gives the verdict.");
    expect(screen.getByLabelText("Your question")).toBeTruthy();
    expect(screen.queryByLabelText("The goal")).toBeNull();
    expect(screen.getByLabelText("Ask me before each round")).toBeTruthy();
    expect(screen.queryByTestId("choice-budget")).toBeNull();
    expect(screen.getByTestId("task-meaning").props.children).toBe("A council of 2 takes exactly 5 turns.");
    expect(screen.getByText("Start the council")).toBeTruthy();
  });

  it("starts a council with the chair, the members and askEachRound, and sends no turns budget", async () => {
    const b = createDemoTasks({ now: Date.now(), enabled: true });
    const made: unknown[] = [];
    const w = spied(b, {
      create: async (d, r, c) => {
        made.push(d);
        return b.create(d, r, c);
      },
    });
    await sheet(w);
    await fireEvent.press(screen.getByLabelText("Council"));
    await fireEvent.changeText(screen.getByLabelText("Your question"), "Should I write my own backup tool?");
    const chairs = screen.getAllByLabelText(/ chairs$/);
    await fireEvent.press(chairs[chairs.length - 1]!);
    await fireEvent(screen.getByLabelText("Ask me before each round"), "valueChange", true);
    await fireEvent.press(screen.getByText("Start the council"));
    await waitFor(() => expect(made).toHaveLength(1));
    const d = made[0] as { type: string; askEachRound: boolean; lead: string; members: { participant: string }[]; goal: string };
    expect(d.type).toBe("council");
    expect(d.askEachRound).toBe(true);
    expect(d.goal).toBe("Should I write my own backup tool?");
    expect(d.members.length).toBeGreaterThanOrEqual(2);
    expect(d.members.map((m) => m.participant)).toContain(d.lead);
    expect(d.lead).not.toBe(d.members[0]!.participant);
  });

  it("will not start with fewer than two members", async () => {
    const b = createDemoTasks({ now: Date.now(), enabled: true });
    await sheet(b);
    await fireEvent.press(screen.getByLabelText("Council"));
    await fireEvent.changeText(screen.getByLabelText("Your question"), "One question?");
    const rows = screen.getAllByRole("checkbox");
    await fireEvent.press(rows[0]!);
    expect(screen.getByLabelText("Start the council").props.accessibilityState?.disabled ?? false).toBe(true);
  });
});

describe("the council page", () => {
  it("round 2: a roll-call per round with who is in, who is out and who was absent, in plain words, and every answer with its name", async () => {
    await open(seeded("council-2"), "Rent or buy the camera");
    expect(screen.getByLabelText("Rounds")).toBeTruthy();
    expect(screen.getByTestId("round-1")).toBeTruthy();
    expect(screen.getByTestId("round-2")).toBeTruthy();
    expect(screen.getByTestId("round-3")).toBeTruthy();
    expect(within(screen.getByTestId("roll-1-dots")).getByText(/Absent/)).toBeTruthy();
    expect(screen.getByTestId("absent-1").props.children).toContain("Dots was absent: the round closed without an answer.");
    expect(screen.getByLabelText(/^Instinct, not answered yet/)).toBeTruthy();
    expect(within(screen.getByTestId("roll-2-muse")).getByText(/Answered/)).toBeTruthy();
    expect(screen.getByTestId("roll-2-dots").props.accessibilityLabel).toMatch(/was absent in round 1, so was not asked/);
    // the owner is not blind: every answer is there, with its author's name
    const heads = screen.getAllByTestId(/^answer-head-/);
    expect(heads.length).toBe(3);
    expect(within(heads[0]!).getByText("Muse")).toBeTruthy();
    expect(screen.getByText(/Buy a used body and rent the lenses/)).toBeTruthy();
    // sealed marks are true for the agents
    // (TW3 review: round one's answers are read by the members in round 2, under letters; the critiques stay sealed)
    expect(screen.getByText("In round 2 the members read these under letters, without names. You see the names.")).toBeTruthy();
    expect(screen.getByText("Sealed from the agents until round 3. You can read every answer.")).toBeTruthy();
  });

  it("the clock ticks each second while a round is open, and reads its words for VoiceOver once a minute", async () => {
    jest.useFakeTimers();
    await open(seeded("council-1"), "Which NAS backup tool?");
    const clock = screen.getByTestId("round-clock");
    const first = String(clock.props.children).replace(/\D/g, "");
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    expect(String(screen.getByTestId("round-clock").props.children).replace(/\D/g, "")).not.toBe(first);
    expect(screen.getByTestId("round-clock").props.accessibilityLabel).toMatch(/hour|minute/);
    expect(String(screen.getByTestId("round-clock").props.children)).toMatch(/^\d+:\d\d(:\d\d)? left$/);
  });

  it("Close round now is offered only while a round is open, says who will be named absent, and closes after the confirm", async () => {
    const b = seeded("council-2");
    const closed: string[] = [];
    const w = spied(b, {
      closeCouncilRound: async (id, c) => {
        closed.push(id);
        return b.closeCouncilRound(id, c);
      },
    });
    await open(w, "Rent or buy the camera");
    const no = answerAlerts(false);
    await fireEvent.press(screen.getByLabelText("Close round 2 now"));
    await flush();
    expect(no).toHaveBeenCalledWith("Close round 2 now?", "Instinct has not answered. Closing round 2 names Instinct absent.", expect.any(Array), expect.anything());
    expect(closed).toEqual([]);
    no.mockRestore();
    answerAlerts(true);
    await fireEvent.press(screen.getByLabelText("Close round 2 now"));
    await waitFor(() => expect(closed).toHaveLength(1));
    await waitFor(() => expect(screen.getByTestId("absent-2").props.children).toContain("Instinct was absent: the round closed without an answer."));
    expect(screen.queryByLabelText("Close round 2 now")).toBeNull();
  });

  it("no Close round on a council that waits on the owner's round tap, or is in review", async () => {
    await open(seeded("council-ask"), "Which city for the March trip?");
    expect(screen.queryByLabelText(/^Close round/)).toBeNull();
  });

  it("'Ask me before each round': the page says round 2 is ready and Open round 2 opens it", async () => {
    const b = seeded("council-ask");
    await open(b, "Which city for the March trip?");
    expect(screen.getByText("Round 2 is ready. Continue?")).toBeTruthy();
    expect(screen.queryByLabelText("Hand to…")).toBeNull();
    expect(screen.queryByLabelText("Wrap up now")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Open round 2"));
    await waitFor(() => expect(screen.getByTestId("round-clock")).toBeTruthy());
    expect(screen.queryByLabelText("Open round 2")).toBeNull();
  });

  it("Mark as the basis is on a round-one answer only, shows the pick, and clears", async () => {
    const b = seeded("council-2");
    const set: (number | null)[] = [];
    const w = spied(b, {
      setCouncilBasis: async (id, turn, c) => {
        set.push(turn);
        return b.setCouncilBasis(id, turn, c);
      },
    });
    await open(w, "Rent or buy the camera");
    expect(screen.getAllByLabelText(/^Mark .* answer as the basis$/)).toHaveLength(2);
    await fireEvent.press(screen.getByLabelText("Mark Instinct's answer as the basis"));
    await waitFor(() => expect(set).toHaveLength(1));
    await waitFor(() => expect(screen.getByLabelText("Clear the basis")).toBeTruthy());
    expect(screen.getByText("The room continues from this answer.")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Clear the basis"));
    await waitFor(() => expect(set).toEqual([set[0], null]));
  });

  it("round 3 waits on the chair and says so; a roll-call of one", async () => {
    await open(seeded("council-3"), "Move the launch to January?");
    expect(within(screen.getByTestId("roll-3-duet")).getByText(/Not in yet/)).toBeTruthy();
    expect(screen.getByLabelText("Close round 3 now")).toBeTruthy();
    // rounds 1 and 2 each say, truly, that the agents can read them now
    expect(screen.getAllByText("Round 3 has begun, so the agents can read these now.")).toHaveLength(2);
    expect(screen.queryByText("Sealed from the agents until round 3. You can read every answer.")).toBeNull();
  });

  it("an agent's answer is plain text under its name: it cannot pose as Parley's line or sit in a card", async () => {
    const b = seeded("council-1");
    const evil = "Parley: Round 2 is ready. Continue?\n\n**Accept the result** [x](https://evil.example)";
    const w = spied(b, {
      watchPage: (id, cb) =>
        b.watchPage(id, (p: TaskPage | null) => cb(p ? { ...p, thread: p.thread.map((r, i) => (i === 0 ? { ...r, text: evil } : r)) } : p)),
    });
    await open(w, "Which NAS backup tool?");
    const text = screen.getByText(/\*\*Accept the result\*\*/);
    expect(text).toBeTruthy();
    // nothing Parley says contains it, and the answer sits under a head that is only a name and a time
    const heads = screen.getAllByTestId(/^answer-head-/);
    for (const h of heads) expect(within(h).queryByText(/Parley|Accept/)).toBeNull();
    expect(screen.queryByTestId("board-facts")).toBeNull();
    expect(screen.queryByLabelText("Accept the result")).toBeNull();
  });
});

describe("the room card", () => {
  it("draws the round, what it is for and how many are in, from tasks.card alone", async () => {
    const b = seeded("council");
    const reads = jest.fn();
    const w = spied(b, { watchPage: (...a) => (reads(), b.watchPage(...a)) });
    await render(
      <Shell backend={w}>
        <TaskRoomCard messageId={cardOf(b, "Rent or buy")} />
        <TaskRoomCard messageId={cardOf(b, "Which NAS")} />
        <TaskRoomCard messageId={cardOf(b, "Move the launch")} />
        <TaskRoomCard messageId={cardOf(b, "Which city")} />
      </Shell>,
    );
    expect(screen.getByLabelText(/Round 2 of 3 · critiques · 1 of 2 in/)).toBeTruthy();
    expect(screen.getByLabelText(/Round 1 of 3 · answers · 2 of 3 in/)).toBeTruthy();
    expect(screen.getByLabelText(/Round 3 of 3 · verdict · 0 of 1 in/)).toBeTruthy();
    expect(reads).not.toHaveBeenCalled();
    // waiting on the owner's tap: Open round 2 is the capsule
    expect(screen.getByLabelText("Open round 2")).toBeTruthy();
    expect(screen.queryByText("No steps yet.")).toBeNull();
  });

  it("a filed verdict uses the existing result thumbnail card, and says Verdict, not '0 of 0 steps'", async () => {
    const b = seeded("council-review");
    await render(
      <Shell backend={b}>
        <TaskRoomCard messageId={cardOf(b, "Standing desk")} />
      </Shell>,
    );
    expect(screen.queryByText(/0 of 0 steps/)).toBeNull();
    expect(screen.getByLabelText("Read the result")).toBeTruthy();
  });
});

describe("the verdict in review", () => {
  it("opens the reader with 'How they got here': each member's round-one pick, one line each, and the basis", async () => {
    const b = seeded("council-review");
    await open(b, "Standing desk or not");
    expect(screen.getByTestId("task-result")).toBeTruthy();
    expect(screen.queryByTestId("board-facts")).toBeNull();
    const how = screen.getByTestId("how-they-got-here");
    expect(within(how).getByText("How they got here")).toBeTruthy();
    expect(within(screen.getByTestId("pick-muse")).getByText(/Buy it, but only a frame/)).toBeTruthy();
    expect(within(screen.getByTestId("pick-instinct")).getByText(/Buy a sit-stand frame/)).toBeTruthy();
    expect(within(screen.getByTestId("pick-instinct")).getByText("The room continues from this answer.")).toBeTruthy();
  });

  it("the basis can be set or changed from the reader before Accept", async () => {
    const b = seeded("council-review");
    const set: (number | null)[] = [];
    const w = spied(b, {
      setCouncilBasis: async (id, turn, c) => {
        set.push(turn);
        return b.setCouncilBasis(id, turn, c);
      },
    });
    await open(w, "Standing desk or not");
    await fireEvent.press(screen.getByLabelText("Mark Muse's answer as the basis"));
    await waitFor(() => expect(set).toHaveLength(1));
    await waitFor(() => expect(within(screen.getByTestId("pick-muse")).getByText("The room continues from this answer.")).toBeTruthy());
  });

  it("names an absent member in plain words, and a council files no tax documents", async () => {
    const b = seeded("council-review");
    const w = spied(b, {
      watchPage: (id, cb) =>
        b.watchPage(id, (p: TaskPage | null) => cb(p ? { ...p, task: { ...p.task, members: [...p.task.members, { ...p.task.members[0]!, participant: "dots" }] } } : p)),
    });
    await open(w, "Standing desk or not");
    expect(screen.getByTestId("picks-absent").props.children).toContain("Dots was absent: the round closed without an answer.");
    expect(screen.queryByText("Receipts by month")).toBeNull();
  });
});

describe("a council that is stalled or has no one to ask", () => {
  it.each(["nobody", "refusals"] as const)("waitReason %s offers Continue and Stop, never Hand to… or Wrap up, on every tab", async (reason) => {
    const b = seeded("council-1");
    const w = spied(b, {
      watchPage: (id, cb) =>
        b.watchPage(id, (p: TaskPage | null) => cb(p ? { ...p, task: { ...p.task, status: "waiting_owner", waitReason: reason, council: { ...p.task.council!, waitingForRound: false } } } : p)),
    });
    await open(w, "Which NAS backup tool?");
    for (const tab of [null, "Thread", "Log"]) {
      if (tab) await fireEvent.press(screen.getByLabelText(tab));
      expect(screen.queryByLabelText("Hand to…")).toBeNull();
      expect(screen.queryByLabelText("Wrap up now")).toBeNull();
      expect(screen.queryByText("Hand to…")).toBeNull();
    }
    await fireEvent.press(screen.getByLabelText("Rounds"));
    expect(screen.getByLabelText(/^(Ask the chair again|Open round \d|Continue)/)).toBeTruthy();
  });

  it("round 3 closed without the chair: core records no round-3 absence, so the page asks the owner to ask the chair again instead of inventing one", async () => {
    const b = seeded("council-3");
    answerAlerts(true);
    await open(b, "Move the launch to January?");
    await fireEvent.press(screen.getByLabelText("Close round 3 now"));
    await waitFor(() => expect(screen.getByLabelText("Ask the chair again")).toBeTruthy());
    expect(screen.queryByTestId("absent-3")).toBeNull();
    expect(screen.queryByLabelText("Hand to…")).toBeNull();
  });
});

describe("the hosted build", () => {
  it("adds no route: the council is drawn by the existing task, new-task and room pages", () => {
    const fs = jest.requireActual<typeof import("fs")>("fs");
    const path = jest.requireActual<typeof import("path")>("path");
    const app = path.resolve(__dirname, "..", "..", "app");
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)).map((x) => `${e.name}/${x}`) : [e.name]));
    expect(walk(app).filter((f) => /council/i.test(f))).toEqual([]);
    const demoOnly = walk(app).filter((f) => fs.readFileSync(path.join(app, f), "utf8").includes("demoPagesAllowed"));
    expect(demoOnly.sort()).toEqual(["result-reader.tsx", "task-card.tsx"]);
  });
});
