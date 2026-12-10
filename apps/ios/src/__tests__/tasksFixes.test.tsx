// Ownership: The Tasks UI review fixes: one act per press (a shared in-flight lock and a clientId kept until the act settles), the create
// sheet locked after Create, Accept bound to text that loaded, Take it from here, the off state (existing tasks stay reachable), Ping and
// paste (exactly what is shown), skip asks first, the live mappers (drafts hidden, the card's steps), and every TB4 field on screen.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Alert, StyleSheet } from "react-native";
import SettingsRoute from "../../app/settings";
import { ArtifactCard } from "../components/room/ArtifactCard";
import { TaskRoomCard } from "../components/room/TaskRoomCard";
import { ShelfRow } from "../components/places/ShelfRow";
import { TaskShelfRow } from "../components/places/TaskShelfRow";
import { buildDemoRoom } from "../data/demoFixtures";
import { RoomsContext, type RoomsContextValue } from "../data/RoomsContext";
import { TodayDataProvider } from "../data/todayData";
import { createDemoTasks } from "../data/tasks/demo";
import { cardFromServer, createLiveTasks, listFromServer } from "../data/tasks/live";
import { TasksScope } from "../data/tasks/TasksContext";
import { TaskError, type TaskListItem, type TasksBackend } from "../data/tasks/types";
import { TaskNavContext } from "../room/taskNav";
import { cardPlan, gapWords, reachOf } from "../room/taskWords";
import { resetTaskActs } from "../room/useTaskActs";
import { NewTaskSheet } from "../screens/NewTaskSheet";
import { PlaygroundScreen } from "../screens/PlaygroundScreen";
import { TaskScreen } from "../screens/TaskScreen";
import { TodayScreen } from "../screens/TodayScreen";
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
jest.mock("../data/placesData", () => ({ useShelf: () => ({ status: "ready", items: [], failedRooms: 0, ensure: jest.fn(), refresh: jest.fn() }) }));

const seed = buildDemoRoom(Date.parse("2026-12-09T09:00:00"));
const artifacts = Object.fromEntries(seed.artifacts.map((a) => [a.summary.id, a.summary]));
const versions = Object.fromEntries(seed.artifacts.map((a) => [a.summary.id, a.versions]));

function Shell({ backend, children, extra }: { backend: TasksBackend; children: ReactNode; extra?: Partial<Parameters<typeof makeState>[0]> }) {
  return (
    <Providers state={makeState({ artifacts, versions, roomId: "demo-main", roomName: "Main", ...extra })} actions={makeActions()}>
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
/** Confirm dialogs on iPhone are the native Alert: answer them. */
function answerAlerts(yes: boolean) {
  return jest.spyOn(Alert, "alert").mockImplementation((_t, _m, buttons) => {
    const b = buttons?.find((x) => (yes ? x.style !== "cancel" : x.style === "cancel"));
    b?.onPress?.();
  });
}

beforeEach(() => {
  mockPush.mockClear();
  mockBack.mockClear();
  resetTaskActs();
});
afterEach(() => jest.restoreAllMocks());

// ---------------------------------------------------------------------------------------------- W-B1: one act per press

describe("one act per press", () => {
  it("a double tap on Give 12 more fires one act, and the button is busy while it is in flight", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "spent" });
    const sent: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const w = spied(b, {
      extend: async (id, kind, c) => {
        sent.push(c);
        await gate;
        return b.extend(id, kind, c);
      },
    });
    await render(
      <Shell backend={w}>
        <TaskRoomCard messageId={cardOf(b, "Flat")} />
      </Shell>,
    );
    const press = screen.getByLabelText("Give 12 more");
    await act(async () => {
      fireEvent.press(press);
      fireEvent.press(press);
    });
    expect(sent).toHaveLength(1);
    expect(screen.getByLabelText("Give 12 more").props.accessibilityState.busy).toBe(true);
    await act(async () => release());
    await waitFor(() => expect(screen.queryByLabelText("Give 12 more")).toBeNull());
    expect(sent).toHaveLength(1);
  });

  it("keeps the clientId when only the transport failed, and makes a new one after the server refused", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "spent" });
    const sent: string[] = [];
    const w = spied(b, {
      extend: async (id, kind, c) => {
        sent.push(c);
        if (sent.length === 1) throw new TaskError("That did not work. Check the connection and try again.", null);
        if (sent.length === 2) throw new TaskError("That is as far as it can go.", "CEILING");
        return b.extend(id, kind, c);
      },
    });
    await render(
      <Shell backend={w}>
        <TaskRoomCard messageId={cardOf(b, "Flat")} />
      </Shell>,
    );
    for (let i = 0; i < 3; i++) {
      await fireEvent.press(screen.getByLabelText("Give 12 more"));
      await flush();
    }
    expect(sent).toHaveLength(3);
    expect(sent[1]).toBe(sent[0]);
    expect(sent[2]).not.toBe(sent[1]);
  });

  it("the card and the page share one lock: Continue pressed on both at once fires one act", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "paused" });
    let calls = 0;
    const w = spied(b, {
      continueTask: async (id, c) => {
        calls++;
        return b.continueTask(id, c);
      },
    });
    await render(
      <Shell backend={w}>
        <TaskRoomCard messageId={cardOf(b, "Gym")} />
        <TaskScreen id={idOf(b, "Gym plan for spring")} />
      </Shell>,
    );
    const both = screen.getAllByLabelText("Continue");
    expect(both.length).toBeGreaterThanOrEqual(2);
    await act(async () => {
      both.forEach((x) => fireEvent.press(x));
    });
    expect(calls).toBe(1);
  });

  it("Wrap up now twice fires one act", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "spent" });
    let calls = 0;
    const w = spied(b, {
      wrapUp: async (id, c) => {
        calls++;
        return b.wrapUp(id, c);
      },
    });
    await render(
      <Shell backend={w}>
        <TaskScreen id={idOf(b, "Flat move paperwork")} />
      </Shell>,
    );
    const wrap = screen.getByLabelText("Wrap up now");
    await act(async () => {
      fireEvent.press(wrap);
      fireEvent.press(wrap);
    });
    expect(calls).toBe(1);
  });

  it("Return plus the arrow sends the dock's message once", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "running" });
    const ids: string[] = [];
    const w = spied(b, {
      post: async (id, text, to, c) => {
        ids.push(c);
        return b.post(id, text, to, c);
      },
    });
    await render(
      <Shell backend={w}>
        <TaskScreen id={idOf(b, "Lisbon in March")} />
      </Shell>,
    );
    await fireEvent.press(screen.getByLabelText("Thread"));
    await fireEvent.changeText(screen.getByLabelText("Message the task"), "Keep it under 1,500.");
    await act(async () => {
      fireEvent(screen.getByLabelText("Message the task"), "submitEditing");
      fireEvent.press(screen.getByLabelText("Send to the task"));
    });
    expect(ids).toHaveLength(1);
  });

  it("Add a step twice with the same text adds one step", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "running" });
    let adds = 0;
    const w = spied(b, {
      editBoard: async (id, edits, c) => {
        if (edits.some((e) => e.op === "add")) adds++;
        return b.editBoard(id, edits, c);
      },
    });
    await render(
      <Shell backend={w}>
        <TaskScreen id={idOf(b, "Lisbon in March")} />
      </Shell>,
    );
    await fireEvent.press(screen.getByLabelText("Add a step"));
    await fireEvent.changeText(screen.getByLabelText("New step"), "Pack for rain");
    const add = screen.getByLabelText("Add");
    await act(async () => {
      fireEvent.press(add);
      fireEvent.press(add);
    });
    expect(adds).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------- W-B2: the create sheet

describe("the create sheet", () => {
  async function refusedSheet(b: TasksBackend, from?: string) {
    await render(
      <Providers state={makeState({ messages: seed.messages.slice(0, 20), roomId: "demo-main" })} actions={makeActions()}>
        <TasksScope backend={b}>
          <NewTaskSheet {...(from ? { from } : {})} />
        </TasksScope>
      </Providers>,
    );
  }
  const full = async (b: TasksBackend) => {
    for (let i = 0; i < 3; i++) await b.start((await b.create({ title: "t", goal: "g", members: [{ participant: "duet" }, { participant: "muse" }], lead: "duet", turnsMax: 24, checkpointEvery: 8, deadlineMs: 3_600_000 * 24 }, null, `c${i}`)).taskId, `s${i}`);
  };

  it("locks the goal, the agents and the choices once the draft is made, so Start starts what is on screen", async () => {
    const b = createDemoTasks({ now: Date.now(), enabled: true });
    await full(b);
    const created: string[] = [];
    const started: string[] = [];
    const w = spied(b, {
      create: async (d, r, c) => {
        created.push(c);
        return b.create(d, r, c);
      },
      start: async (id, c) => {
        started.push(id);
        return b.start(id, c);
      },
    });
    await refusedSheet(w);
    await fireEvent.changeText(screen.getByLabelText("The goal"), "Plan the garden");
    await fireEvent.press(screen.getByLabelText("Start the task"));
    await waitFor(() => expect(screen.getByTestId("task-create-error")).toBeTruthy());
    expect(screen.getByTestId("task-locked")).toBeTruthy();
    expect(screen.getByLabelText("The goal").props.editable).toBe(false);
    expect(screen.getByLabelText("Budget: 36 turns").props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByLabelText("The goal"), "A different goal");
    await fireEvent.press(screen.getByLabelText("Budget: 36 turns"));
    expect(screen.getByTestId("task-meaning").props.children).toMatch(/They get 24 turns/);
    await fireEvent.press(screen.getByLabelText("Start the task"));
    await waitFor(() => expect(started).toHaveLength(2));
    expect(created).toHaveLength(1);
    expect(started[1]).toBe(started[0]);
  });

  it("a double tap on Start creates and starts one task", async () => {
    const b = createDemoTasks({ now: Date.now(), enabled: true });
    let created = 0;
    const w = spied(b, {
      create: async (d, r, c) => {
        created++;
        return b.create(d, r, c);
      },
    });
    await refusedSheet(w);
    await fireEvent.changeText(screen.getByLabelText("The goal"), "Plan the garden");
    const start = screen.getByLabelText("Start the task");
    await act(async () => {
      fireEvent.press(start);
      fireEvent.press(start);
    });
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(created).toBe(1);
  });

  it("has one way out (Cancel), not Done too", async () => {
    const b = createDemoTasks({ now: Date.now(), enabled: true });
    await refusedSheet(b);
    expect(screen.queryByLabelText("Done")).toBeNull();
    expect(screen.getByLabelText("Cancel")).toBeTruthy();
  });

  it("fills the goal from a message as plain text, without markdown marks", async () => {
    const b = createDemoTasks({ now: Date.now(), enabled: true });
    const m = { ...makeState().messages.find((x) => x.author === "instinct" && x.text)!, id: "md1", text: "Tidy **everything** in `~/Notes` and read [the plan](https://example.com/p)." };
    await render(
      <Providers state={makeState({ messages: [m], roomId: "demo-main" })} actions={makeActions()}>
        <TasksScope backend={b}>
          <NewTaskSheet from="md1" />
        </TasksScope>
      </Providers>,
    );
    expect(screen.getByLabelText("The goal").props.value).toBe("Tidy everything in ~/Notes and read the plan.");
  });
});

// ---------------------------------------------------------------------------------------------- Accept, Take it from here

describe("a result in review", () => {
  const open = async (b: TasksBackend) => {
    await render(
      <Shell backend={b}>
        <TaskScreen id={idOf(b, "Quarterly taxes checklist")} />
      </Shell>,
    );
  };

  it("Accept sends the hash the server gave with the text the owner read, once", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "review" });
    let page: Parameters<Parameters<TasksBackend["watchPage"]>[1]>[0] = null;
    b.watchPage(idOf(b, "Quarterly taxes checklist"), (p) => (page = p))();
    const sent: { hash: string; clientId: string }[] = [];
    const w = spied(b, {
      acceptResult: async (id, hash, c, rh) => {
        sent.push({ hash, clientId: c });
        return b.acceptResult(id, hash, c, rh);
      },
    });
    await open(w);
    const accept = screen.getByLabelText("Accept the result");
    await act(async () => {
      fireEvent.press(accept);
      fireEvent.press(accept);
    });
    await waitFor(() => expect(screen.getByText("Done.")).toBeTruthy());
    expect(sent).toHaveLength(1);
    expect(sent[0]!.hash).toBe(page!.task.result!.contentHash);
    expect(sent[0]!.clientId).toMatch(/^app-accept-/);
  });

  it("Accept is off while the result's text has not loaded", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "review" });
    let accepted = 0;
    const w = spied(b, {
      watchPage: (id, cb) => b.watchPage(id, (p) => cb(p ? { ...p, task: { ...p.task, result: p.task.result ? { ...p.task.result, content: null } : null } } : p)),
      acceptResult: async (id, h, c, rh) => {
        accepted++;
        return b.acceptResult(id, h, c, rh);
      },
    });
    await open(w);
    const accept = screen.getByLabelText("Accept the result");
    expect(accept.props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(accept);
    expect(accepted).toBe(0);
    expect(screen.getByTestId("accept-needs-text")).toBeTruthy();
  });

  it("Take it from here asks first, closes the task with the board, and offers the result card", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "review" });
    const alert = answerAlerts(false);
    await open(b);
    await fireEvent.press(screen.getByLabelText("Take it from here"));
    await flush();
    expect(alert).toHaveBeenCalled();
    expect(screen.getByTestId("task-result")).toBeTruthy();
    alert.mockRestore();
    answerAlerts(true);
    await fireEvent.press(screen.getByLabelText("Take it from here"));
    await waitFor(() => expect(screen.getByText("You took it from here. The board shows what was done.")).toBeTruthy());
    expect(screen.queryByTestId("task-result")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Open the result"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/artifact/[id]", params: { id: "reading-result" } });
  });
});

// ---------------------------------------------------------------------------------------------- skip, Ping, paste

describe("skip, Ping and paste", () => {
  it("skip from a wait line asks first; Cancel skips nothing and the confirm skips at once", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "stalled" });
    const edits: string[] = [];
    const w = spied(b, {
      editBoard: async (id, e, c) => {
        edits.push(e.map((x) => x.op).join());
        return b.editBoard(id, e, c);
      },
    });
    await render(
      <Shell backend={w}>
        <TaskScreen id={idOf(b, "Newsletter draft")} />
      </Shell>,
    );
    const no = answerAlerts(false);
    await fireEvent.press(screen.getByLabelText("Skip the step"));
    await flush();
    expect(no).toHaveBeenCalledWith("Skip step 3?", expect.any(String), expect.any(Array), expect.anything());
    expect(edits).toEqual([]);
    no.mockRestore();
    answerAlerts(true);
    await fireEvent.press(screen.getByLabelText("Skip the step"));
    await waitFor(() => expect(edits).toEqual(["skip"]));
  });

  it("shows the whole ping text in a scroll view, and files exactly what is in the paste box", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "stalled" });
    const long = Array.from({ length: 80 }, (_, i) => `Line ${i + 1} of what Dots needs to read.`).join("\n");
    const pasted: string[] = [];
    const w = spied(b, {
      pingText: async () => ({ text: long, hasTurn: true }),
      paste: async (id, p, text, c) => {
        pasted.push(text);
        return b.paste(id, p, text, c);
      },
    });
    await render(
      <Shell backend={w}>
        <TaskScreen id={idOf(b, "Newsletter draft")} flags={{ ping: true }} />
      </Shell>,
    );
    await waitFor(() => expect(screen.getByTestId("ping-text").props.children).toBe(long));
    expect(screen.getByTestId("ping-text").props.numberOfLines).toBeUndefined();
    expect(screen.getByTestId("ping-scroll")).toBeTruthy();
    const reply = "  First line\n\nSecond line  ";
    await fireEvent.changeText(screen.getByLabelText("Dots's reply"), reply);
    await fireEvent.press(screen.getByLabelText("File it as Dots's reply"));
    await waitFor(() => expect(pasted).toEqual([reply]));
  });

  it("refuses hidden characters in a paste with a sentence, and files nothing", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "stalled" });
    let pasted = 0;
    const w = spied(b, {
      paste: async (id, p, t, c) => {
        pasted++;
        return b.paste(id, p, t, c);
      },
    });
    await render(
      <Shell backend={w}>
        <TaskScreen id={idOf(b, "Newsletter draft")} flags={{ ping: true }} />
      </Shell>,
    );
    await fireEvent.changeText(screen.getByLabelText("Dots's reply"), "Looks fine‮evil");
    expect(screen.getByTestId("paste-hidden").props.children).toBe("This has hidden characters. Paste it as plain text.");
    expect(screen.getByLabelText("File it as Dots's reply").props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByLabelText("File it as Dots's reply"));
    expect(pasted).toBe(0);
  });

  it("refuses to copy a ping with hidden characters, in words", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "stalled" });
    const w = spied(b, { pingText: async () => ({ text: "Do this​ now", hasTurn: true }) });
    await render(
      <Shell backend={w}>
        <TaskScreen id={idOf(b, "Newsletter draft")} flags={{ ping: true }} />
      </Shell>,
    );
    await waitFor(() => expect(screen.getByTestId("ping-hidden")).toBeTruthy());
    expect(screen.getByLabelText("Copy the ping").props.accessibilityState.disabled).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------- tasks switched off

describe("tasks switched off", () => {
  it("still draws the card and the page of an existing task and its buttons; paste says it is off", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "stalled", enabled: false });
    await render(
      <Shell backend={b}>
        <TaskRoomCard messageId={cardOf(b, "Newsletter")} />
      </Shell>,
    );
    expect(screen.getByTestId("task-card-stalled")).toBeTruthy();
    expect(screen.getByLabelText("Ping Dots")).toBeTruthy();
    const gym = createDemoTasks({ now: Date.now(), seed: "paused", enabled: false });
    await render(
      <Shell backend={gym}>
        <TaskScreen id={idOf(gym, "Gym plan for spring")} />
      </Shell>,
    );
    expect(screen.getByLabelText("Stop the task")).toBeTruthy();
    expect(screen.getByLabelText("Continue")).toBeTruthy();
  });

  it("hides the paste box while off but still shows the ping to copy", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "stalled", enabled: false });
    await render(
      <Shell backend={b}>
        <TaskScreen id={idOf(b, "Newsletter draft")} flags={{ ping: true }} />
      </Shell>,
    );
    await waitFor(() => expect(screen.getByTestId("ping-text").props.children).toMatch(/Parley task/));
    expect(screen.queryByLabelText("Dots's reply")).toBeNull();
    expect(screen.getByTestId("paste-off")).toBeTruthy();
    expect(screen.getByLabelText("Copy the ping")).toBeTruthy();
  });

  it("the Playground still lists the tasks and Today still asks about them; New task is not offered", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "paused", enabled: false });
    const rooms = { rooms: { status: "ready", rooms: [{ id: "demo-main", slug: "main", name: "Main", purpose: null, members: ["muse", "host"], paused: false, order: 0, unreadCount: 0, unreadCapped: false, lastMessage: null }], archived: [], currentKey: "__main__", mainId: "demo-main", totalUnread: 0, pendingSends: 0 }, actions: { open: jest.fn(), canOpen: () => true, currentKey: () => "__main__", reorder: jest.fn(), appendDraft: jest.fn(), draftFor: () => "", setDraft: jest.fn() } } as unknown as RoomsContextValue;
    await render(
      <Shell backend={b}>
        <RoomsContext.Provider value={rooms}>
          <TodayDataProvider>
            <TodayScreen />
          </TodayDataProvider>
        </RoomsContext.Provider>
      </Shell>,
    );
    expect(screen.getByTestId(`need-task-${idOf(b, "Gym plan for spring")}`)).toBeTruthy();
    await render(
      <Shell backend={b}>
        <RoomsContext.Provider value={rooms}>
          <PlaygroundScreen />
        </RoomsContext.Provider>
      </Shell>,
    );
    expect(screen.getByLabelText("Tasks")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Tasks"));
    expect(screen.getByTestId("task-shelf")).toBeTruthy();
    expect(screen.getByText("Gym plan for spring")).toBeTruthy();
  });

  it("Settings says what off means for running tasks", async () => {
    const b = createDemoTasks({ now: Date.now() });
    await render(
      <Shell backend={b}>
        <SettingsRoute />
      </Shell>,
    );
    expect(screen.getByText(/While this is off, agents can't take task turns; tasks already running wait until you turn it back on\./)).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------------------------- Today and the page

describe("Today and the page", () => {
  const roomsValue = (open: jest.Mock) =>
    ({ rooms: { status: "ready", rooms: [{ id: "demo-main", slug: "main", name: "Main", purpose: null, members: ["muse", "host"], paused: false, order: 0, unreadCount: 0, unreadCapped: false, lastMessage: null }], archived: [], currentKey: "__main__", mainId: "demo-main", totalUnread: 0, pendingSends: 0 }, actions: { open, canOpen: () => true, currentKey: () => "__main__", reorder: jest.fn(), appendDraft: jest.fn(), draftFor: () => "", setDraft: jest.fn() } }) as unknown as RoomsContextValue;

  it("a task row says where and when, and opening it switches to the task's room first", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "stalled" });
    const open = jest.fn();
    await render(
      <Shell backend={b}>
        <RoomsContext.Provider value={roomsValue(open)}>
          <TodayDataProvider>
            <TodayScreen />
          </TodayDataProvider>
        </RoomsContext.Provider>
      </Shell>,
    );
    const row = screen.getByTestId(`need-task-${idOf(b, "Newsletter draft")}`);
    expect(screen.getByText(/^Task in Main, /)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(/Newsletter draft/));
    await fireEvent.press(screen.getByLabelText("Ping Dots"));
    expect(open).toHaveBeenCalledWith("demo-main");
    expect(mockPush).toHaveBeenCalled();
    expect(row).toBeTruthy();
  });

  it("a pause where nobody holds the next step leads with Hand to… on Today as on the page", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "paused" });
    await b.continueTask(idOf(b, "Gym plan for spring"), "c1");
    await render(
      <Shell backend={b}>
        <RoomsContext.Provider value={roomsValue(jest.fn())}>
          <TodayDataProvider>
            <TodayScreen />
          </TodayDataProvider>
        </RoomsContext.Provider>
      </Shell>,
    );
    await fireEvent.press(screen.getByLabelText(/Nobody holds the next step/));
    expect(screen.getByLabelText("Hand to…")).toBeTruthy();
    expect(screen.getByLabelText("Continue")).toBeTruthy();
  });

  it("names the card's sentence for VoiceOver, not only its title", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "running" });
    await render(
      <Shell backend={b}>
        <TaskRoomCard messageId={cardOf(b, "Lisbon")} />
      </Shell>,
    );
    expect(screen.getByLabelText(/^Open task: Lisbon in March\. 2 of 6 steps\. .*Muse/)).toBeTruthy();
  });

  it("draws the message's own line when the server no longer has the task", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "none", enabled: true });
    await render(
      <Shell backend={b}>
        <TaskRoomCard messageId="gone" fallback="Task: Old errand" />
      </Shell>,
    );
    expect(screen.getByText("Task: Old errand. This task is no longer kept.")).toBeTruthy();
  });

  it("the dock's picker and the card's dots button reach 44", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "running" });
    await render(
      <Shell backend={b}>
        <TaskScreen id={idOf(b, "Lisbon in March")} />
      </Shell>,
    );
    await fireEvent.press(screen.getByLabelText("Thread"));
    const picker = screen.getByLabelText("Who the message is to");
    expect(StyleSheet.flatten(picker.props.style)).toMatchObject({ padding: 10, margin: -10 });
    await render(
      <Shell backend={b} extra={{ artifacts: { ...artifacts, config: { ...artifacts.config!, ownerOnly: false } } }}>
        <ArtifactCard artifactId="config" />
      </Shell>,
    );
    await waitFor(() => expect(StyleSheet.flatten(screen.getByLabelText("restic config: actions").props.style)).toMatchObject({ padding: 7, margin: -7 }));
  });

  it("Hand to rows are buttons, not unchecked radios, and say how each member is reached", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "stalled" });
    await render(
      <Shell backend={b}>
        <TaskScreen id={idOf(b, "Newsletter draft")} flags={{ hand: true }} />
      </Shell>,
    );
    expect(screen.getByLabelText("Duet. Checks in about once an hour").props.accessibilityRole).toBe("button");
    expect(screen.getByLabelText("Dots. Reached by Ping")).toBeTruthy();
  });

  it("the thread names the outcome under its own slip, once", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "running" });
    await render(
      <Shell backend={b}>
        <TaskScreen id={idOf(b, "Lisbon in March")} />
      </Shell>,
    );
    await fireEvent.press(screen.getByLabelText("Thread"));
    const outcomes = screen.getAllByTestId("thread-outcome").map((n) => n.props.children);
    expect(outcomes).toEqual(["Instinct handed step 2 to Duet.", "Duet handed step 4 to Muse."]);
    expect(screen.queryAllByText("Duet handed step 4 to Muse.")).toHaveLength(1);
  });

  it("the wait line says how often the member checks in from the server's own figure, and nothing when it has none", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "running" });
    const withGap = (gap: number | null) =>
      spied(b, { watchPage: (id, cb) => b.watchPage(id, (p) => cb(p ? { ...p, memberInfo: p.memberInfo!.map((m) => (m.participant === "muse" ? { ...m, usualGapMs: gap } : m)) } : p)) });
    await render(
      <Shell backend={withGap(20 * 60_000)}>
        <TaskScreen id={idOf(b, "Lisbon in March")} />
      </Shell>,
    );
    expect(screen.getByText(/Waiting on Muse since .* It usually checks in about every 20 minutes\./)).toBeTruthy();
    await render(
      <Shell backend={withGap(null)}>
        <TaskScreen id={idOf(b, "Lisbon in March")} />
      </Shell>,
    );
    expect(within(screen.getByTestId("wait-muse")).getByText(/Waiting on Muse since/)).toBeTruthy();
    expect(within(screen.getByTestId("wait-muse")).queryByText(/usually checks in/)).toBeNull();
  });

  it("stamps the page as seen once for a change, and not when nothing changed", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "all" });
    const seen: string[] = [];
    const w = spied(b, {
      markSeen: async (id) => {
        seen.push(id);
        return b.markSeen(id);
      },
    });
    await render(
      <Shell backend={w}>
        <TaskScreen id={idOf(b, "Gym plan for spring")} />
      </Shell>,
    );
    await waitFor(() => expect(seen).toEqual([idOf(b, "Gym plan for spring")]));
    await flush();
    expect(seen).toHaveLength(1);
    await render(
      <Shell backend={w}>
        <TaskScreen id={idOf(b, "Reading list for December")} />
      </Shell>,
    );
    await flush();
    expect(seen).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------- TB4 on the card and the shelf

describe("the TB4 fields", () => {
  it("a finished task's card links to its result and opens the normal viewer", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "done" });
    const openArtifact = jest.fn();
    await render(
      <Shell backend={b}>
        <TaskNavContext.Provider value={{ openTask: jest.fn(), newTask: jest.fn(), openArtifact }}>
          <TaskRoomCard messageId={cardOf(b, "Reading")} />
        </TaskNavContext.Provider>
      </Shell>,
    );
    await fireEvent.press(screen.getByLabelText("Open the result: Reading list for December, the result"));
    expect(openArtifact).toHaveBeenCalledWith("reading-result");
  });

  it("the shelf row draws the list's own steps and a changed dot only for a task that moved since the owner looked", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "all" });
    let list: TaskListItem[] = [];
    b.watchList(null, (l) => (list = l))();
    const gym = list.find((x) => x.title === "Gym plan for spring")!;
    const reading = list.find((x) => x.title === "Reading list for December")!;
    expect(gym.changed).toBe(true);
    expect(reading.changed).toBe(false);
    expect(gym.steps![0]).toMatchObject({ id: "s1", text: expect.any(String) });
    const row = (item: TaskListItem) => (
      <Shell backend={b}>
        <TaskShelfRow item={item} roomName="Main" last onOpen={jest.fn()} />
      </Shell>
    );
    await render(row(gym));
    expect(screen.getByTestId("task-changed")).toBeTruthy();
    expect(screen.getByLabelText(/changed since you looked/)).toBeTruthy();
    await render(row(reading));
    expect(screen.queryAllByTestId("task-changed")).toHaveLength(0);
  });

  it("the kept mark comes from the summary's ownerOnly with no read per document, and follows a change without remounting", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "running" });
    const noRead = spied(b, {
      keepFromAgents: async () => {
        throw new Error("should not read");
      },
      watchKept: () => {
        throw new Error("should not watch");
      },
    });
    await render(
      <Shell backend={noRead} extra={{ artifacts: { ...artifacts, memo: { ...artifacts.memo!, ownerOnly: true } } }}>
        <ArtifactCard artifactId="memo" />
      </Shell>,
    );
    expect(screen.getAllByText(/kept from agents/).length).toBeGreaterThan(0);
    await render(
      <Shell backend={b}>
        <ArtifactCard artifactId="runs" />
      </Shell>,
    );
    await flush();
    expect(screen.queryAllByText(/kept from agents/)).toHaveLength(0);
    await act(async () => void (await b.setKeepFromAgents("runs", true)));
    await waitFor(() => expect(screen.queryAllByText(/kept from agents/).length).toBeGreaterThan(0));
  });

  it("how often a member checks in, in words", () => {
    expect(gapWords(60 * 60_000)).toBe("about once an hour");
    expect(gapWords(20 * 60_000)).toBe("about every 20 minutes");
    expect(gapWords(3 * 3_600_000)).toBe("about every 3 hours");
    expect(gapWords(2 * 86_400_000)).toBe("about once a day");
    expect(reachOf({ mode: "ping", usualGapMs: null }, false)).toEqual({ pingOnly: true, gap: null });
    expect(reachOf({ mode: "poller", usualGapMs: 30 * 60_000 }, false)).toEqual({ pingOnly: false, gap: "about every 30 minutes" });
    expect(reachOf({ mode: "poller", usualGapMs: null }, false)).toEqual({ pingOnly: false, gap: null });
    expect(reachOf(undefined, true)).toEqual({ pingOnly: true, gap: null });
  });
});

// ---------------------------------------------------------------------------------------------- the live mappers

describe("the live backend", () => {
  const room = "rooms:1";
  function stub(results: Record<string, unknown>) {
    const mutation = jest.fn(async () => ({ taskId: "tasks:1", status: "done", waitReason: null, deduped: false }));
    const client = {
      query: jest.fn(),
      mutation,
      watchQuery: jest.fn((_q: unknown, args: Record<string, unknown>) => {
        const key = "limit" in args ? "list" : "messageId" in args ? "card" : "artifactId" in args ? "kept" : "other";
        return { localQueryResult: () => results[key], onUpdate: () => () => undefined };
      }),
    };
    return { client, mutation };
  }
  const item = (status: string, title: string) => ({ id: `tasks:${title}`, roomId: room, title, type: "work", status, waitReason: null, members: [], lead: "duet", summary: "", budget: { turnsMax: 24, turnsUsed: 0, writesMax: 12, writesUsed: 0, perAgentMax: 10 }, deadlineAt: 1, updatedAt: 1, endedAt: null, resultArtifactId: null, steps: [], ownerSeenAt: null, changed: true });

  it("never lists a draft (a refused Start leaves one)", () => {
    const rows = listFromServer([item("draft", "orphan"), item("running", "real")] as never);
    expect(rows.map((r) => r.title)).toEqual(["real"]);
    const { client } = stub({ list: [item("draft", "orphan"), item("waiting_owner", "paused")] });
    let seen: TaskListItem[] = [];
    createLiveTasks(client as never, "tok").watchList(null, (l) => (seen = l))();
    expect(seen.map((r) => r.title)).toEqual(["paused"]);
  });

  it("draws the card from the server's steps, holder, members and stalled ticket", () => {
    const card = cardFromServer({
      taskId: "tasks:1",
      title: "Trip",
      status: "running",
      waitReason: null,
      line: "Duet has step 3.",
      done: 1,
      total: 3,
      budget: { turnsMax: 24, turnsUsed: 4, writesMax: 12, writesUsed: 0, perAgentMax: 10 },
      deadlineAt: Date.now() + 3_600_000,
      resultArtifactId: null,
      steps: [
        { id: "s1", status: "done" },
        { id: "s2", status: "skipped" },
        { id: "s3", status: "doing" },
        { id: "s4", status: "blocked" },
      ],
      members: ["duet", "dots"],
      holder: "dots",
      resultAt: null,
      stalled: { participant: "dots", since: Date.now() - 3_600_000 },
    });
    expect(card.steps).toEqual(["done", "doing", "todo"]);
    expect(card.taskId).toBe("tasks:1");
    const plan = cardPlan(card, Date.now());
    expect(plan.model.state).toBe("stalled");
    expect(plan.model.members?.map((m) => m.handle)).toEqual(["duet", "dots"]);
    expect(plan.model.steps).toEqual(["done", "doing", "todo"]);
  });

  it("sends take over and mark seen with the session and the ids, and a failed stamp is harmless", async () => {
    const { client, mutation } = stub({});
    const live = createLiveTasks(client as never, "tok");
    await live.takeOver("tasks:9", "c-1");
    expect(mutation).toHaveBeenCalledWith(expect.anything(), { sessionToken: "tok", clientId: "c-1", taskId: "tasks:9" });
    await live.markSeen("tasks:9");
    expect(mutation).toHaveBeenLastCalledWith(expect.anything(), { sessionToken: "tok", taskId: "tasks:9" });
    mutation.mockRejectedValueOnce(new Error("offline"));
    await expect(live.markSeen("tasks:9")).resolves.toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------- what Accept shares (build db16eb6)

describe("what Accept also shares with the room", () => {
  const open = async (b: TasksBackend) => {
    await render(
      <Shell backend={b}>
        <TaskScreen id={idOf(b, "Quarterly taxes checklist")} />
      </Shell>,
    );
  };

  it("lists each document with its kind and author under the result, and Accept sends the releaseHash it was shown", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "review" });
    let page: Parameters<Parameters<TasksBackend["watchPage"]>[1]>[0] = null;
    b.watchPage(idOf(b, "Quarterly taxes checklist"), (p) => (page = p))();
    expect(page!.releaseOnAccept).toHaveLength(2);
    const sent: (string | undefined)[] = [];
    const w = spied(b, {
      acceptResult: async (id, hash, c, rh) => {
        sent.push(rh);
        return b.acceptResult(id, hash, c, rh);
      },
    });
    await open(w);
    expect(screen.getByText("Accepting also shares these with the room:")).toBeTruthy();
    expect(screen.getByLabelText("Receipts by month, csv, by Muse")).toBeTruthy();
    expect(screen.getByLabelText("Deductions checklist, blocks, by Instinct")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Accept the result"));
    await waitFor(() => expect(screen.getByText("Done.")).toBeTruthy());
    expect(sent).toEqual([page!.releaseHash]);
  });

  it("when the list changed after the owner looked, Accept is refused with one calm sentence and nothing is accepted", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "review" });
    await open(b);
    const id = idOf(b, "Quarterly taxes checklist");
    // The page the owner is looking at carries the old hash; the list then changes underneath it.
    const stale = spied(b, { acceptResult: (tid, hash, c, rh) => (b.demo!.setRelease(id, [{ artifactId: "rel-9", title: "Late file", kind: "pdf", author: "duet" }]), b.acceptResult(tid, hash, c, rh)) });
    await render(
      <Shell backend={stale}>
        <TaskScreen id={id} />
      </Shell>,
    );
    await fireEvent.press(screen.getAllByLabelText("Accept the result").at(-1)!);
    await waitFor(() => expect(screen.getByText("What Accept shares changed. Look again.")).toBeTruthy());
    let page: Parameters<Parameters<TasksBackend["watchPage"]>[1]>[0] = null;
    b.watchPage(id, (p) => (page = p))();
    expect(page!.task.status).toBe("review");
  });

  it("an empty list is not drawn", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "review" });
    b.demo!.setRelease(idOf(b, "Quarterly taxes checklist"), []);
    await open(b);
    expect(screen.queryByText("Accepting also shares these with the room:")).toBeNull();
    expect(screen.queryByTestId("release-list")).toBeNull();
  });

  it("a result card's author reads Parley wherever it shows, not You", async () => {
    await render(
      <Shell backend={createDemoTasks({ now: Date.now() })}>
        <ShelfRow last item={{ key: "k", id: "a", roomId: "r", roomName: "Main", title: "Taxes: result", kind: "blocks", author: "owner", contributors: ["owner"], updatedAt: Date.now(), version: 1, preview: null, resultCard: true }} onOpen={jest.fn()} />
      </Shell>,
    );
    expect(screen.getByText("Parley")).toBeTruthy();
    expect(screen.queryByText("You")).toBeNull();
  });
});
