// Ownership: FINISH on iPhone and the web, against the demo backend (core's own rules) and the live mappers: the create sheet's "Done
// when" lines (add a line, at most 5, sent trimmed, none sent when empty, not offered for a council), the card's quiet chip, the reader's
// finish line in three states (icon plus word, the agent's note plain and labelled as its own), the Send-back prefill, the live reads,
// and the demo seeds staying off on the hosted build.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { taskSendBackPrefill } from "@parley/core";
import { getFunctionName } from "convex/server";
import type { ReactNode } from "react";
import { Dimensions } from "react-native";
import { TaskRoomCard } from "../components/room/TaskRoomCard";
import { createDemoTasks } from "../data/tasks/demo";
import { cardFromServer, createLiveTasks, pageFromServer } from "../data/tasks/live";
import { TasksScope } from "../data/tasks/TasksContext";
import type { TaskPage, TasksBackend } from "../data/tasks/types";
import { NewTaskSheet } from "../screens/NewTaskSheet";
import { TaskScreen } from "../screens/TaskScreen";
import { makeActions, makeState, Providers } from "./harness";

const mockBack = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), canGoBack: () => true, back: mockBack, replace: jest.fn() }) }));
jest.mock("../components/room/ArtifactLink", () => ({ ArtifactLink: ({ children }: { children: unknown }) => children }));
jest.mock("../components/ui/AppMenu", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { View, Pressable, Text } = require("react-native");
  return {
    AppMenu: ({ items, onSelect, children, accessibilityLabel }: { items: { id: string; title: string }[]; onSelect: (id: string) => void; children: unknown; accessibilityLabel?: string }) =>
      React.createElement(View, null, children, items.map((i) => React.createElement(Pressable, { key: i.id, accessibilityLabel: `menu:${accessibilityLabel}:${i.title}`, onPress: () => onSelect(i.id) }, React.createElement(Text, null, i.title)))),
  };
});
jest.mock("../components/RequireRoom", () => ({ RequireRoom: ({ children }: { children: unknown }) => children }));

function Shell({ backend, children }: { backend: TasksBackend; children: ReactNode }) {
  return (
    <Providers state={makeState({ roomId: "demo-main", roomName: "Main" })} actions={makeActions()}>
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
  b.watchPage(id, (v) => (p = v))();
  return p!;
};
const cardOf = (b: TasksBackend, title: string) => b.demo!.seededCards().find((c) => c.text.includes(title))!.messageId;

describe("the create sheet's Done when", () => {
  const open = async () => {
    const b = createDemoTasks({ now: Date.now(), enabled: true });
    const sent: unknown[] = [];
    const w: TasksBackend = { ...b, create: async (d, r, c) => (sent.push(d), b.create(d, r, c)) };
    await render(
      <Shell backend={w}>
        <NewTaskSheet />
      </Shell>,
    );
    await fireEvent.changeText(screen.getByLabelText("The goal"), "Plan the spring garden.");
    return { sent };
  };

  it("adds short lines one at a time, at most five, and sends them trimmed with blanks left out", async () => {
    const { sent } = await open();
    expect(screen.getByText("Done when")).toBeTruthy();
    expect(screen.getByText("Up to 5 short lines. The agents check the result against them.")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Add a line"));
    await fireEvent.changeText(screen.getByLabelText("Done when, line 1"), "  Under 200 euros ");
    await fireEvent.press(screen.getByLabelText("Add a line"));
    await fireEvent.press(screen.getByLabelText("Add a line"));
    await fireEvent.changeText(screen.getByLabelText("Done when, line 3"), "Shade plants only");
    await fireEvent.press(screen.getByLabelText("Add a line"));
    await fireEvent.press(screen.getByLabelText("Add a line"));
    expect(screen.getByLabelText("Done when, line 5")).toBeTruthy();
    expect(screen.queryByLabelText("Add a line")).toBeNull();
    expect(screen.getByLabelText("Done when, line 1").props.maxLength).toBe(140);
    await fireEvent.press(screen.getByLabelText("Remove line 5"));
    expect(screen.queryByLabelText("Done when, line 5")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Start the task"));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect((sent[0] as { doneWhen?: string[] }).doneWhen).toEqual(["Under 200 euros", "Shade plants only"]);
  });

  it("Next on a written line adds the next one; on a blank or the fifth line the return key puts the keyboard away", async () => {
    await open();
    await fireEvent.press(screen.getByLabelText("Add a line"));
    expect(screen.getByLabelText("Done when, line 1").props.blurOnSubmit).toBe(true);
    await fireEvent.changeText(screen.getByLabelText("Done when, line 1"), "Under 200 euros");
    expect(screen.getByLabelText("Done when, line 1").props.blurOnSubmit).toBe(false);
    await fireEvent(screen.getByLabelText("Done when, line 1"), "submitEditing");
    expect(screen.getByLabelText("Done when, line 2")).toBeTruthy();
    for (const n of [2, 3, 4]) {
      await fireEvent.changeText(screen.getByLabelText(`Done when, line ${n}`), `Line ${n}`);
      await fireEvent(screen.getByLabelText(`Done when, line ${n}`), "submitEditing");
    }
    await fireEvent.changeText(screen.getByLabelText("Done when, line 5"), "Line 5");
    expect(screen.getByLabelText("Done when, line 5").props.blurOnSubmit).toBe(true);
    expect(screen.getByLabelText("Done when, line 5").props.returnKeyType).toBe("done");
  });

  it("sends no doneWhen at all when the owner wrote none", async () => {
    const { sent } = await open();
    await fireEvent.press(screen.getByLabelText("Start the task"));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect("doneWhen" in (sent[0] as object)).toBe(false);
  });

  it("a line with hidden characters says so and keeps Start off", async () => {
    await open();
    await fireEvent.press(screen.getByLabelText("Add a line"));
    await fireEvent.changeText(screen.getByLabelText("Done when, line 1"), "Under‮ budget");
    expect(screen.getByTestId("done-when-hidden")).toBeTruthy();
    expect(screen.getByLabelText("Start the task").props.accessibilityState.disabled).toBe(true);
  });

  it("is not offered for a council", async () => {
    await open();
    await fireEvent.press(screen.getByLabelText("Council"));
    expect(screen.queryByText("Done when")).toBeNull();
    expect(screen.queryByLabelText("Add a line")).toBeNull();
  });
});

describe("the room card's chip", () => {
  it("a finish line shows a quiet 'met of total done' chip, in words; no line, no chip", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "all" });
    await render(
      <Shell backend={b}>
        <TaskRoomCard messageId={cardOf(b, "taxes")} />
        <TaskRoomCard messageId={cardOf(b, "Lisbon")} />
      </Shell>,
    );
    const chips = screen.getAllByTestId("finish-chip");
    expect(chips).toHaveLength(1);
    expect(chips[0]!.props.accessibilityLabel).toBe("Done when: 1 of 3 done");
    expect(screen.getByText("1 of 3 done")).toBeTruthy();
  });
});

describe("the reader's finish line", () => {
  const openReview = async (w?: (b: TasksBackend) => TasksBackend) => {
    const b = createDemoTasks({ now: Date.now(), seed: "review" });
    const backend = w ? w(b) : b;
    await render(
      <Shell backend={backend}>
        <TaskScreen id={idOf(b, "Quarterly taxes checklist")} />
      </Shell>,
    );
    return b;
  };

  it("on iPhone the dock shows one line by default, the count and the first line not met, and opens in place", async () => {
    await openReview();
    const summary = screen.getByTestId("finish-summary");
    expect(summary.props.accessibilityLabel).toBe("Done when: 1 of 3 done · Not met: The payment reference for each transfer");
    expect(summary.props.accessibilityState).toMatchObject({ expanded: false });
    expect(screen.queryByTestId("finish-row-1")).toBeNull();
    await fireEvent.press(summary);
    expect(screen.getByTestId("finish-summary").props.accessibilityState).toMatchObject({ expanded: true });
    expect(screen.getByTestId("finish-row-1")).toBeTruthy();
    // Opened, the owner's lines are whole, never cut to two lines.
    expect(screen.getByText("The payment reference for each transfer").props.numberOfLines).toBeUndefined();
    // Five long lines with notes would push the buttons off a 393 x 852 screen: the open list scrolls inside 40% of the window.
    const rows = screen.getByTestId("finish-rows");
    const flat = [rows.props.style].flat(3).reduce((a: Record<string, unknown>, x: unknown) => ({ ...a, ...(x as object) }), {});
    expect(typeof flat.maxHeight).toBe("number");
    expect(flat.maxHeight as number).toBeLessThanOrEqual(Math.round(Dimensions.get("window").height * 0.4));
    await fireEvent.press(screen.getByTestId("finish-summary"));
    expect(screen.queryByTestId("finish-row-1")).toBeNull();
  });

  it("each item is Met, Not met or Not checked: an icon and a word, the owner's words, and the agent's note plain and labelled as its own", async () => {
    await openReview();
    await fireEvent.press(screen.getByTestId("finish-summary"));
    const rows = [1, 2, 3].map((n) => screen.getByTestId(`finish-row-${n}`));
    expect(rows.map((r) => r.props.accessibilityLabel)).toEqual([
      "Met: Both payments worked out, with the dates",
      "Not met: The payment reference for each transfer",
      "Not checked: A note on what changes next quarter",
    ]);
    expect(screen.getByText("Met")).toBeTruthy();
    expect(screen.getByText("Not met")).toBeTruthy();
    expect(screen.getByText("Not checked")).toBeTruthy();
    expect(screen.getAllByTestId("finish-icon")).toHaveLength(3);
    const notes = screen.getAllByTestId("finish-note");
    expect(notes).toHaveLength(2);
    expect(screen.getAllByText("Duet's note:")).toHaveLength(2);
    expect(screen.getByText("Duet's note: Only one reference is in the table.")).toBeTruthy();
    expect(screen.getByText("Duet checked these. Read the result to be sure.")).toBeTruthy();
    expect(screen.getByLabelText("Accept the result").props.accessibilityState?.disabled).toBeFalsy();
  });

  it("Send it back starts with the items not met and not checked, which the owner can change", async () => {
    const notes: (string | null)[] = [];
    const b = await openReview((b) => ({ ...b, sendBack: async (id, note, c) => (notes.push(note), b.sendBack(id, note, c)) }));
    const p = pageOf(b, idOf(b, "Quarterly taxes checklist"));
    const expected = taskSendBackPrefill(p.task.doneWhen, p.task.result!.checks);
    expect(expected).toBe("Not met yet: “The payment reference for each transfer”. Not checked: “A note on what changes next quarter”.");
    await fireEvent.press(screen.getByLabelText("Send it back"));
    expect(screen.getByLabelText("Note for the lead").props.value).toBe(expected);
    await fireEvent.changeText(screen.getByLabelText("Note for the lead"), `${expected} Thanks.`);
    await fireEvent.press(screen.getAllByLabelText("Send it back").at(-1)!);
    await waitFor(() => expect(notes).toEqual([`${expected} Thanks.`]));
  });
});

describe("Send it back, a second time", () => {
  it("a note sent back is cleared, so the next result's Send it back starts from its own lines", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "review" });
    const id = idOf(b, "Quarterly taxes checklist");
    const first = pageOf(b, id);
    let push: ((p: TaskPage | null) => void) | null = null;
    const w: TasksBackend = { ...b, watchPage: (tid, cb) => ((push = cb), b.watchPage(tid, cb)) };
    await render(
      <Shell backend={w}>
        <TaskScreen id={id} />
      </Shell>,
    );
    await fireEvent.press(screen.getByLabelText("Send it back"));
    await fireEvent.press(screen.getAllByLabelText("Send it back").at(-1)!);
    await waitFor(() => expect(screen.queryByLabelText("Note for the lead")).toBeNull());
    // The lead files again: this time only line 3 is left.
    const checks = [{ n: 1, met: true }, { n: 2, met: true }];
    await act(async () => push!({ ...first, task: { ...first.task, status: "review", result: { ...first.task.result!, checks } } }));
    await fireEvent.press(screen.getByLabelText("Send it back"));
    expect(screen.getByLabelText("Note for the lead").props.value).toBe(taskSendBackPrefill(first.task.doneWhen, checks));
  });
});

describe("Send it back from the board view, a second time", () => {
  it("the board's note is cleared after sending too", async () => {
    const b = createDemoTasks({ now: Date.now(), seed: "review" });
    const id = idOf(b, "Quarterly taxes checklist");
    const first = pageOf(b, id);
    let push: ((p: TaskPage | null) => void) | null = null;
    const w: TasksBackend = { ...b, watchPage: (tid, cb) => ((push = cb), b.watchPage(tid, cb)) };
    await render(
      <Shell backend={w}>
        <TaskScreen id={id} />
      </Shell>,
    );
    await fireEvent.press(screen.getByLabelText("menu:More:Board, thread and log"));
    await fireEvent.press(screen.getByLabelText("Send it back"));
    expect(screen.getByLabelText("Note for the lead").props.value).toBe(taskSendBackPrefill(first.task.doneWhen, first.task.result!.checks));
    await fireEvent.press(screen.getAllByLabelText("Send it back").at(-1)!);
    await waitFor(() => expect(screen.queryByLabelText("Note for the lead")).toBeNull());
    const checks = [{ n: 1, met: true }, { n: 2, met: true }];
    await act(async () => push!({ ...first, task: { ...first.task, status: "review", result: { ...first.task.result!, checks } } }));
    await fireEvent.press(screen.getAllByLabelText("Send it back")[0]!);
    expect(screen.getByLabelText("Note for the lead").props.value).toBe(taskSendBackPrefill(first.task.doneWhen, checks));
  });
});

describe("the live reads and the create call", () => {
  it("reads finish, doneWhen and checks tolerantly", () => {
    const base = { taskId: "tasks:1", title: "t", status: "review", waitReason: null, line: "", done: 0, total: 0, budget: {}, deadlineAt: 0, steps: [] };
    expect(cardFromServer({ ...base, finish: { total: 3, met: 1, unchecked: 1 } }).finish).toEqual({ total: 3, met: 1, unchecked: 1 });
    expect(cardFromServer({ ...base, finish: "garbled" }).finish).toBeNull();
    expect(cardFromServer(base).finish).toBeNull();
    const task = { id: "t", roomId: "r", status: "review", title: "T", steps: [], result: { contentHash: "h", by: "duet", at: 1, content: "x", checks: [{ n: 1, met: true }, { n: "x" }, { n: 2, met: false, note: "why" }] }, doneWhen: ["a", 7, "b"] };
    const p = pageFromServer({ task, log: [] } as never)!;
    expect(p.task.doneWhen).toEqual(["a", "b"]);
    expect(p.task.result!.checks).toEqual([{ n: 1, met: true }, { n: 2, met: false, note: "why" }]);
    const old = pageFromServer({ task: { ...task, doneWhen: undefined, result: { contentHash: "h", by: "duet", at: 1, content: "x" } }, log: [] } as never)!;
    expect(old.task.doneWhen).toEqual([]);
    expect(old.task.result!.checks).toEqual([]);
    expect(pageFromServer(null)).toBeNull();
  });

  it("sends doneWhen to tasks.create only when the owner wrote some", async () => {
    const mutation = jest.fn(async () => ({ taskId: "tasks:1", status: "draft", waitReason: null, deduped: false }));
    const live = createLiveTasks({ query: jest.fn(), mutation, watchQuery: jest.fn() } as never, "tok");
    const d = { title: "T", goal: "G", members: [{ participant: "duet" }, { participant: "muse" }], lead: "duet", turnsMax: 24, checkpointEvery: 8, deadlineMs: 86_400_000 };
    await live.create({ ...d, doneWhen: ["Under 200 euros"] }, null, "c1");
    await live.create({ ...d, doneWhen: [] }, null, "c2");
    await live.create(d, null, "c3");
    const calls = mutation.mock.calls as unknown as [never, Record<string, unknown>][];
    expect(getFunctionName(calls[0]![0])).toBe("tasks:create");
    expect(calls[0]![1].doneWhen).toEqual(["Under 200 euros"]);
    expect("doneWhen" in calls[1]![1]).toBe(false);
    expect("doneWhen" in calls[2]![1]).toBe(false);
  });
});

describe("the demo seeds", () => {
  it("the review seed covers all three states", () => {
    const b = createDemoTasks({ now: Date.now(), seed: "review" });
    const p = pageOf(b, idOf(b, "Quarterly taxes checklist"));
    expect(p.task.doneWhen).toHaveLength(3);
    expect(p.task.result!.checks!.map((c) => c.met)).toEqual([true, false]);
  });

  /** The task titles the app's one demo backend seeds from a web address, on the hosted build or the local preview. */
  const seededAt = (search: string, hosted: boolean): string[] => {
    (globalThis as { window?: unknown }).window = { location: { search } };
    if (hosted) process.env.EXPO_PUBLIC_PARLEY_HOSTED = "1";
    else delete process.env.EXPO_PUBLIC_PARLEY_HOSTED;
    let titles: string[] = ["unset"];
    try {
      jest.isolateModules(() => {
        /* eslint-disable @typescript-eslint/no-require-imports -- isolateModules needs a sync require to re-read the build flag */
        jest.doMock("../lib/launchParams", () => require("../lib/launchParams.web"));
        const demo = require("../data/tasks/demo") as typeof import("../data/tasks/demo");
        /* eslint-enable @typescript-eslint/no-require-imports */
        demo.resetDemoTasks();
        demo.getDemoTasks().watchList(null, (l) => (titles = l.map((x) => x.title)))();
      });
    } finally {
      delete (globalThis as { window?: unknown }).window;
      delete process.env.EXPO_PUBLIC_PARLEY_HOSTED;
    }
    return titles;
  };

  it("stay off on the hosted build: ?demo=1&state=tasks-review seeds nothing there, and the local preview still seeds it", () => {
    expect(seededAt("?demo=1&state=tasks-review", true)).toEqual([]);
    expect(seededAt("?demo=1&state=tasks-review", false)).toContain("Quarterly taxes checklist");
  });
});

void act;
