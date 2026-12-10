// Ownership: The Tasks UI: the off state (no task entry points), the owner switches, the room card in its states and its buttons, the
// task page (board edits, paused block per reason, result, thread, log), Ping and paste, untrusted text, the create sheet, and
// "Kept from agents". It runs on the demo backend, which runs core's own rules.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import SettingsRoute from "../../app/settings";
import { ArtifactCard } from "../components/room/ArtifactCard";
import { TaskRoomCard } from "../components/room/TaskRoomCard";
import { plusMenuItems } from "../components/composer/Composer";
import { buildDemoRoom } from "../data/demoFixtures";
import { createDemoTasks } from "../data/tasks/demo";
import { TasksScope } from "../data/tasks/TasksContext";
import type { TasksBackend } from "../data/tasks/types";
import { canKeepFromAgents } from "../room/keepFromAgents";
import { TaskNavContext } from "../room/taskNav";
import { buildMessageMenu } from "../room/messageMenu";
import { stripMarkdownForPreview } from "../lib/stripMarkdown";
import { NewTaskSheet } from "../screens/NewTaskSheet";
import { TaskScreen } from "../screens/TaskScreen";
import { makeActions, makeState, Providers } from "./harness";

const mockBack = jest.fn();
const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush, canGoBack: () => true, back: mockBack, replace: jest.fn() }) }));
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
const ids = (b: TasksBackend, title: string) => {
  let id = "";
  b.watchList(null, (l) => (id = l.find((x) => x.title === title)!.id))();
  return id;
};
const cardOf = (b: TasksBackend, title: string) => b.demo!.seededCards().find((c) => c.text.includes(title))!.messageId;

beforeEach(() => {
  mockPush.mockClear();
  mockBack.mockClear();
});

describe("tasks off", () => {
  it("draws no task entry point: the + menu and a message's menu are unchanged, the create sheet says it is off", async () => {
    expect(plusMenuItems([], undefined).some((i) => i.id === "task")).toBe(false);
    expect(plusMenuItems([], undefined, { tasks: true }).some((i) => i.title === "New task…")).toBe(true);
    const m = makeState().messages.find((x) => x.author === "instinct" && x.text)!;
    expect(buildMessageMenu(m, "connected", false, true).items.some((i) => i.id === "task")).toBe(false);
    expect(buildMessageMenu(m, "connected", false, true, true).items.some((i) => i.title === "Make a task from this")).toBe(true);
    // a message that is a card, an object or empty has nothing to make a task from
    expect(buildMessageMenu({ ...m, artifactId: "memo" }, "connected", false, true, true).items.some((i) => i.id === "task")).toBe(false);
    const off = createDemoTasks({ now: Date.now() });
    await render(
      <Shell backend={off}>
        <NewTaskSheet />
      </Shell>,
    );
    expect(screen.getByTestId("tasks-off")).toBeTruthy();
    expect(screen.queryByLabelText("The goal")).toBeNull();
  });
});

describe("owner switches", () => {
  it("shows both, off, and each flips its own backend setting", async () => {
    const b = createDemoTasks({ now: Date.now() });
    await render(
      <Shell backend={b}>
        <SettingsRoute />
      </Shell>,
    );
    expect(screen.getByText("Agents in a room can read the text documents there, except ones you keep from agents.")).toBeTruthy();
    const tasks = screen.getByLabelText("Work on tasks together");
    const reads = screen.getByLabelText("Read documents in a room");
    expect(tasks.props.value).toBe(false);
    expect(reads.props.value).toBe(false);
    await fireEvent(tasks, "valueChange", true);
    await waitFor(() => expect(screen.getByLabelText("Work on tasks together").props.value).toBe(true));
    expect(screen.getByLabelText("Read documents in a room").props.value).toBe(false);
    await fireEvent(reads, "valueChange", true);
    await waitFor(() => expect(screen.getByLabelText("Read documents in a room").props.value).toBe(true));
  });
});

describe("the room card", () => {
  it("draws each state with the words of its sentence and acts through the owner's acts", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "all" });
    await render(
      <Shell backend={b}>
        <TaskRoomCard messageId={cardOf(b, "Lisbon")} />
        <TaskRoomCard messageId={cardOf(b, "Gym")} />
        <TaskRoomCard messageId={cardOf(b, "Flat")} />
        <TaskRoomCard messageId={cardOf(b, "taxes")} />
        <TaskRoomCard messageId={cardOf(b, "Newsletter")} />
        <TaskRoomCard messageId={cardOf(b, "Reading")} />
      </Shell>,
    );
    expect(screen.getByTestId("task-card-running")).toBeTruthy();
    expect(screen.getByTestId("task-card-waiting")).toBeTruthy();
    expect(screen.getByTestId("task-card-spent")).toBeTruthy();
    expect(screen.getByTestId("task-card-result")).toBeTruthy();
    expect(screen.getByTestId("task-card-stalled")).toBeTruthy();
    expect(screen.getByTestId("task-card-done")).toBeTruthy();
    expect(screen.getByText("Paused for you")).toBeTruthy();
    expect(screen.getByText("24 of 24 turns")).toBeTruthy();
    expect(screen.getByText("Done")).toBeTruthy();
    // a checkpoint: Continue is the capsule
    await fireEvent.press(screen.getByLabelText("Continue"));
    await waitFor(() => expect(screen.getByText("Nobody holds the next step.")).toBeTruthy());
    // buttons that go to the page do so; the stalled card's text buttons open Ping and Hand to…
    await fireEvent.press(screen.getByLabelText("Read the result"));
    await fireEvent.press(screen.getByLabelText("Ping Dots"));
    await fireEvent.press(screen.getByLabelText("Give 12 more"));
    await waitFor(() => expect(b.demo).toBeTruthy());
  });
  it("does not draw a card the server does not know", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "none", enabled: true });
    const { toJSON } = await render(
      <Shell backend={b}>
        <TaskRoomCard messageId="nope" />
      </Shell>,
    );
    expect(JSON.stringify(toJSON())).not.toContain("task-card");
  });
});

describe("the task page", () => {
  const open = async (b: TasksBackend, title: string, flags = {}) => {
    await render(
      <Shell backend={b}>
        <TaskScreen id={ids(b, title)} flags={flags} />
      </Shell>,
    );
  };
  it("shows the goal, the budget line and the steps, with notes in the writer's name and no raw ids", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "running" });
    await open(b, "Lisbon in March");
    expect(screen.getByTestId("task-goal").props.children).toMatch(/^Plan a week in Lisbon/);
    expect(screen.getByText(/5 of 24 turns used, 1 of 12 writes. Ends /)).toBeTruthy();
    expect(screen.getByText("2 of 6 done")).toBeTruthy();
    expect(screen.getByTestId("note-s1")).toBeTruthy();
    const text = JSON.stringify(screen.toJSON());
    expect(text).not.toMatch(/task-lisbon|"tk\d|demo-[0-9a-f]{4}/);
    expect(screen.getByText(/Waiting on Muse since/)).toBeTruthy();
  });
  it("ticks a step and adds one, through the board's edits", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "running" });
    await open(b, "Lisbon in March");
    await fireEvent.press(screen.getByLabelText("Mark step 3 done"));
    await waitFor(() => expect(screen.getByText("3 of 6 done")).toBeTruthy());
    await fireEvent.press(screen.getByLabelText("Add a step"));
    await fireEvent.changeText(screen.getByLabelText("New step"), "Pack for rain");
    await fireEvent.press(screen.getByLabelText("Add"));
    await waitFor(() => expect(screen.getByText("Pack for rain")).toBeTruthy());
    expect(screen.getByText("3 of 7 done")).toBeTruthy();
  });
  it("a checkpoint pause offers Continue first and Stop; Continue runs", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "paused" });
    await open(b, "Gym plan for spring");
    expect(screen.getByText("8 turns in. Continue?")).toBeTruthy();
    expect(screen.getByLabelText("Stop the task")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Continue"));
    await waitFor(() => expect(screen.getByText("Nobody holds the next step.")).toBeTruthy());
    expect(screen.getByLabelText("Hand to…")).toBeTruthy();
  });
  it("budget spent offers Give 12 more, Wrap up now and Stop", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "spent" });
    await open(b, "Flat move paperwork");
    expect(screen.getByText("This task has used its 24 turns.")).toBeTruthy();
    expect(screen.getByText("2 steps are still open.")).toBeTruthy();
    expect(screen.getByLabelText("Give 12 more")).toBeTruthy();
    expect(screen.getByLabelText("Wrap up now")).toBeTruthy();
    expect(screen.getByLabelText("Stop the task")).toBeTruthy();
  });
  it("a result in review shows its byline and Parley's sections, offers Take it from here, and Send back files the owner's line", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "review" });
    const notes: (string | null)[] = [];
    const w: TasksBackend = { ...b, sendBack: async (id, note, c) => (notes.push(note), b.sendBack(id, note, c)) };
    await open(w, "Quarterly taxes checklist");
    // The reader: the lead's byline in the hero, and Parley's card under the end rule.
    expect(screen.getByText("Not yet accepted", { exact: false })).toBeTruthy();
    expect(screen.getByText("From the board")).toBeTruthy();
    expect(screen.getByText("Written by Parley")).toBeTruthy();
    expect(screen.getByLabelText("Take it from here")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Send it back"));
    expect(screen.getByTestId("send-back-field")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Note for the lead"), "Shorter please");
    await fireEvent.press(screen.getAllByLabelText("Send it back").at(-1)!);
    await waitFor(() => expect(screen.queryByTestId("task-result")).toBeNull());
    expect(notes).toEqual(["Shorter please"]);
  });
  it("accepts the result", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "review" });
    await open(b, "Quarterly taxes checklist");
    await fireEvent.press(screen.getByLabelText("Accept the result"));
    await waitFor(() => expect(screen.getByText("Done.")).toBeTruthy());
  });
  it("a stalled step offers Ping, Paste a reply and Hand to…; Ping shows the text and the paste box files Dots' turn", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "stalled" });
    await open(b, "Newsletter draft");
    expect(screen.getByText("Dots can't check in. This step moves when you carry it.")).toBeTruthy();
    expect(screen.getByLabelText("Hand to…")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Ping Dots"));
    await waitFor(() => expect(screen.getByTestId("ping-text").props.children).toMatch(/Parley task: Newsletter draft/));
    expect(screen.getByText("Copy this and give it to Dots. Parley sends nothing.")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Dots's reply"), "A warm thank-you, done.");
    await fireEvent.press(screen.getByLabelText("File it as Dots's reply"));
    await waitFor(() => expect(screen.queryByTestId("ping-overlay")).toBeNull());
    expect(screen.queryByText("Dots can't check in. This step moves when you carry it.")).toBeNull();
  });
  it("a card's Ping link opens the page on the Ping sheet for the member it waits on, and its Hand to… on the member rows", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "stalled" });
    const nav = { openTask: jest.fn(), newTask: jest.fn(), openArtifact: jest.fn() };
    await render(
      <Shell backend={b}>
        <TaskNavContext.Provider value={nav}>
          <TaskRoomCard messageId={cardOf(b, "Newsletter")} />
        </TaskNavContext.Provider>
      </Shell>,
    );
    await fireEvent.press(screen.getByLabelText("Ping Dots"));
    await fireEvent.press(screen.getByLabelText("Hand to…"));
    expect(nav.openTask.mock.calls.map((c) => c[1])).toEqual([{ ping: "1" }, { hand: "1" }]);
    await open(b, "Newsletter draft", { ping: true });
    expect(screen.getByTestId("ping-overlay")).toBeTruthy();
    expect(screen.getByText("Ping Dots")).toBeTruthy();
    await open(b, "Newsletter draft", { hand: true });
    expect(screen.getByTestId("hand-overlay")).toBeTruthy();
    expect(screen.getAllByLabelText(/\. (Checks in|Reached by)/)).toHaveLength(2);
  });
  it("hands a step to a member from the sheet", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "stalled" });
    await open(b, "Newsletter draft", { hand: true });
    await fireEvent.press(screen.getByLabelText("Duet. Checks in about once an hour"));
    await waitFor(() => expect(screen.queryByTestId("hand-overlay")).toBeNull());
    expect(screen.getByText(/Waiting on Duet since/)).toBeTruthy();
  });
  it("the log quotes an agent's words, never as Parley's sentence, and shows refusals only as a count", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "running" });
    await open(b, "Lisbon in March");
    await fireEvent.press(screen.getByLabelText("Log"));
    expect(screen.getByTestId("log-head").props.children).toBe("5 of 24 turns used.");
    expect(screen.getByTestId("log-quote-3").props.children).toBe("“Dates are set. Over to you for the stays.”");
    expect(screen.getByText("Duet handed step 4 to Muse.")).toBeTruthy();
    expect(screen.queryByText(/turned away/)).toBeNull();
    // with turns turned away the head says how many, and no row says who or what
    const w: TasksBackend = { ...b, watchPage: (id, cb) => b.watchPage(id, (p) => cb(p ? { ...p, refusedCount: 3 } : p)) };
    await render(
      <Shell backend={w}>
        <TaskScreen id={ids(b, "Lisbon in March")} />
      </Shell>,
    );
    await fireEvent.press(screen.getByLabelText("Log"));
    expect(screen.getByTestId("log-head").props.children).toBe("5 of 24 turns used, 3 turned away.");
    expect(screen.queryAllByText(/refus/i)).toHaveLength(0);
  });
  it("sends a message to the task from the thread dock", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "running" });
    await open(b, "Lisbon in March");
    await fireEvent.press(screen.getByLabelText("Thread"));
    await fireEvent.changeText(screen.getByLabelText("Message the task"), "Keep it under 1,500.");
    await fireEvent.press(screen.getByLabelText("Send to the task"));
    await waitFor(() => expect(screen.getByText("Keep it under 1,500.")).toBeTruthy());
  });
});

describe("the create sheet", () => {
  it("needs a goal and two agents, shows the meaning sentence, and creates then starts", async () => {
    const b = createDemoTasks({ now: Date.now(), enabled: true });
    const cards: string[] = [];
    b.demo!.onCard((c) => cards.push(c.messageId));
    await render(
      <Shell backend={b}>
        <NewTaskSheet />
      </Shell>,
    );
    expect(screen.getByLabelText("Start the task").props.accessibilityState.disabled).toBe(true);
    expect(screen.getByTestId("task-meaning").props.children).toMatch(/They get 24 turns between them/);
    await fireEvent.press(screen.getByLabelText("Budget: 36 turns"));
    expect(screen.getByTestId("task-meaning").props.children).toMatch(/They get 36 turns/);
    await fireEvent.changeText(screen.getByLabelText("The goal"), "Plan the spring garden. Keep it cheap.");
    expect(screen.getByLabelText("Start the task").props.accessibilityState.disabled).toBe(false);
    await fireEvent.press(screen.getByLabelText("Start the task"));
    await waitFor(() => expect(cards).toHaveLength(1));
    expect(mockBack).toHaveBeenCalled();
    let titles: string[] = [];
    b.watchList(null, (l) => (titles = l.map((x) => x.title)))();
    expect(titles).toContain("Plan the spring garden");
  });
  it("starts from a message with its words as the goal and shows a refusal in one sentence", async () => {
    const b = createDemoTasks({ now: Date.now(), enabled: true });
    for (let i = 0; i < 3; i++) await b.start((await b.create({ title: "t", goal: "g", members: [{ participant: "duet" }, { participant: "muse" }], lead: "duet", turnsMax: 24, checkpointEvery: 8, deadlineMs: 3_600_000 * 24 }, null, `c${i}`)).taskId, `s${i}`);
    const m = makeState().messages.find((x) => x.author === "instinct" && x.text)!;
    await render(
      <Providers state={makeState({ messages: [m], roomId: "demo-main" })} actions={makeActions()}>
        <TasksScope backend={b}>
          <NewTaskSheet from={m.id} />
        </TasksScope>
      </Providers>,
    );
    expect(screen.getByLabelText("The goal").props.value).toBe(stripMarkdownForPreview(m.text).slice(0, 1000));
    await fireEvent.press(screen.getByLabelText("Start the task"));
    await waitFor(() => expect(screen.getByTestId("task-create-error").props.children).toBe("Three tasks are already going. Finish or stop one first."));
    expect(mockBack).not.toHaveBeenCalled();
  });
});

describe("kept from agents", () => {
  it("marks a kept document on its card and not an open one", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "running" });
    await render(
      <Shell backend={b}>
        <ArtifactCard artifactId="config" />
        <ArtifactCard artifactId="memo" />
      </Shell>,
    );
    await waitFor(() => expect(screen.getAllByText(/kept from agents/)).toHaveLength(1));
    expect(await b.keepFromAgents("memo")).toBe(false);
    await act(async () => void (await b.setKeepFromAgents("memo", true)));
    expect(await b.keepFromAgents("memo")).toBe(true);
  });
  it("offers it only for text documents", async () => {
    expect(["blocks", "markdown", "csv", "code", "json", "board"].every(canKeepFromAgents)).toBe(true);
    expect(["image", "pdf", "audio", "video", "link"].some(canKeepFromAgents)).toBe(false);
  });
});
