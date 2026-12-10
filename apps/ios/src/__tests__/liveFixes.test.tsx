// Ownership: Review fixes for the live-object screens on the demo backend (blur never reverts an agent, Undo goes to the version before the owner's act, the owner's words are kept, "Start a map" from any room, refusals have sentences, hit targets, focus). The live-object screens (maps, boards, lists) on the demo backend, which runs core's own engine: the Labs off state, creating, the
// outline and its keys, the board and the list, "Move to" and the keys that share it, Loose, proposals with picks, requests and their waiting
// line, Mark seen, Changes and the past (read-only, Restore), one act per press, and agent text drawn as plain text.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { StyleSheet } from "react-native";
import { createDemoLive } from "../data/live/demo";
import { LiveScope } from "../data/live/LiveContext";
import type { LiveBackend, LiveObjectView } from "../data/live/types";
import { resetLiveActs } from "../live/useLiveActs";
import { LiveScreen } from "../screens/LiveScreen";
import { NewLiveSheet, seedText, thoughtsFromMessages } from "../screens/NewLiveSheet";
import { makeActions, makeState, Providers } from "./harness";

const mockFocused: string[] = [];
// Records every row the screen hands keyboard focus to (the element's own `focus` is a DOM call jest cannot see).
jest.mock("../live/useLiveController", () => {
  const actual = jest.requireActual("../live/useLiveController");
  return {
    ...actual,
    useLiveController: (id: string) => {
      const c = actual.useLiveController(id);
      return { ...c, focusRow: (rid: string) => (mockFocused.push(rid), c.focusRow(rid)) };
    },
  };
});
const mockBack = jest.fn();
const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, canGoBack: () => true, back: mockBack, replace: mockReplace }),
  useLocalSearchParams: () => ({}),
}));
jest.mock("../components/RequireRoom", () => ({ RequireRoom: ({ children }: { children: unknown }) => children }));
jest.mock("../data/placesData", () => ({ invalidateShelf: jest.fn(), useShelf: () => ({ status: "ready", items: [], failedRooms: 0, ensure: jest.fn(), refresh: jest.fn() }) }));
// A menu is a native layer the jest host cannot open: draw every row of it as a button, labelled with the menu's name.
jest.mock("../components/ui/AppMenu", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { View, Pressable, Text } = require("react-native");
  const flat = (items: { id: string; title: string; children?: unknown[] }[]): { id: string; title: string }[] => items.flatMap((i) => (i.children ? flat(i.children as never) : [i]));
  return {
    AppMenu: ({ items, onSelect, children, longPress, accessibilityLabel }: { items: { id: string; title: string }[]; onSelect: (id: string) => void; children: unknown; longPress?: boolean; accessibilityLabel?: string }) =>
      React.createElement(
        View,
        null,
        children,
        longPress ? null : flat(items).map((i) => React.createElement(Pressable, { key: i.id, accessibilityLabel: `menu:${accessibilityLabel}:${i.title}`, onPress: () => onSelect(i.id) }, React.createElement(Text, null, i.title))),
      ),
  };
});

function Shell({ backend, children }: { backend: LiveBackend; children: ReactNode }) {
  return (
    <Providers state={makeState({ roomId: "demo-main", roomName: "Main" })} actions={makeActions()}>
      <LiveScope backend={backend}>{children}</LiveScope>
    </Providers>
  );
}
const seeded = (enabled = true) => createDemoLive({ seed: "all", enabled });
function head(b: LiveBackend, id: string): LiveObjectView {
  let v: LiveObjectView | null = null;
  b.watchObject(id, (x) => (v = x))();
  return v!;
}
const idOf = (b: LiveBackend, obj: string, text: string) => head(b, obj).doc.nodes.find((n) => n.text === text)!.id;
const textOf = (b: LiveBackend, obj: string, id: string) => head(b, obj).doc.nodes.find((n) => n.id === id)?.text;
const spy = (b: LiveBackend) => {
  const edit = jest.fn(b.edit);
  const restore = jest.fn(b.restore);
  const markSeen = jest.fn(b.markSeen);
  return { ...b, edit, restore, markSeen } as LiveBackend & { edit: jest.Mock; restore: jest.Mock; markSeen: jest.Mock };
};
async function open(b: LiveBackend, id: string) {
  await render(
    <Shell backend={b}>
      <LiveScreen id={id} />
    </Shell>,
  );
  await waitFor(() => expect(screen.queryByTestId("live-screen") ?? screen.queryByTestId("live-missing")).toBeTruthy());
}
const settle = async () => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
};
const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  await fireEvent.press(el);
  await settle();
};
const key = async (k: string, extra: Record<string, unknown> = {}) => {
  await fireEvent(screen.getByTestId("live-keys"), "keyDown", { key: k, preventDefault: jest.fn(), ...extra });
  await settle();
};

beforeEach(() => {
  mockPush.mockClear();
  mockBack.mockClear();
  mockReplace.mockClear();
  resetLiveActs();
});


const flat = (el: { props: { style?: unknown } }) => StyleSheet.flatten(el.props.style as never) as { width?: number; height?: number; minWidth?: number; minHeight?: number };
/** The inline field of the row being edited: type, then blur (a tap elsewhere). */
const blur = async () => {
  await fireEvent(screen.getByTestId("inline-field"), "blur");
  await settle();
};

/** An object with one node an agent wrote (an agent's own words can be reworded by an agent; the owner's cannot). */
async function withAgentNode(kind: "map" | "board" | "list", text: string) {
  const b = spy(createDemoLive({ seed: "none", enabled: true }));
  const made = await b.create({ kind, title: "Fresh", clientId: "f1" });
  const id0 = made.artifactId;
  if (kind === "board") await b.edit(id0, 1, [{ op: "add", temp_id: "c", parent_id: null, text: "Doing" }], "col");
  const col = kind === "board" ? idOf(b, id0, "Doing") : null;
  await act(async () => b.demo!.agentBatch(id0, "muse", [{ op: "add", temp_id: "n", parent_id: col, text }]));
  b.edit.mockClear();
  return { b, id: id0, nodeId: idOf(b, id0, text) };
}

describe("blur never reverts an agent's words", () => {
  it.each([
    ["map", "Muse's thought"],
    ["list", "Muse's row"],
    ["board", "Muse's card"],
  ] as const)("an untouched %s field that an agent reworded meanwhile sends nothing", async (kind, text) => {
    const { b, id, nodeId } = await withAgentNode(kind, text);
    await open(b, id);
    await press(screen.getByTestId(`select-${text}`));
    await press(screen.getByLabelText(`menu:Actions for ${text}:${kind === "map" ? "Reword" : "Edit"}`));
    expect(screen.getByTestId("inline-field")).toBeTruthy();
    await act(async () => b.demo!.agentBatch(id, "muse", [{ op: "edit", id: nodeId, text: `${text}, sharper` }]));
    await blur();
    expect(b.edit).not.toHaveBeenCalled();
    expect(textOf(b, id, nodeId)).toBe(`${text}, sharper`);
  });

  it("a real change still goes", async () => {
    const { b, id, nodeId } = await withAgentNode("list", "Muse's row");
    await open(b, id);
    await press(screen.getByTestId("select-Muse's row"));
    await press(screen.getByLabelText("menu:Actions for Muse's row:Edit"));
    await fireEvent.changeText(screen.getByTestId("inline-field"), "My own words");
    await blur();
    expect(b.edit).toHaveBeenCalledTimes(1);
    expect(textOf(b, id, nodeId)).toBe("My own words");
  });
});

describe("Undo goes to the version before the owner's act", () => {
  it("never erases an agent's batch that landed before the owner's subscription showed it", async () => {
    const real = seeded();
    // The owner's screen is frozen at the head the owner saw; the server is not.
    let frozen = true;
    let push: ((v: LiveObjectView | null) => void) | null = null;
    const b = spy({
      ...real,
      watchObject: (id: string, cb: (v: LiveObjectView | null) => void) => {
        let first = true;
        push = cb;
        return real.watchObject(id, (v) => {
          if (first || !frozen) cb(v);
          first = false;
        });
      },
    } as LiveBackend);
    b.demo = real.demo;
    await open(b, "demo-live-1");
    const seen = head(real, "demo-live-1").doc.version;
    await act(async () => real.demo!.agentBatch("demo-live-1", "muse", [{ op: "add", temp_id: "z", parent_id: null, text: "Muse got here first" }]));
    expect(head(real, "demo-live-1").doc.version).toBe(seen + 1);
    await press(screen.getByTestId("select-Costs"));
    await press(screen.getByLabelText("menu:Actions for Costs:Remove"));
    const mine = head(real, "demo-live-1").doc.version;
    expect(mine).toBe(seen + 2);
    frozen = false;
    await act(async () => push!(head(real, "demo-live-1")));
    await settle();
    await press(screen.getByTestId("undo-button"));
    expect(b.restore).toHaveBeenCalledTimes(1);
    expect(b.restore.mock.calls[0]![1]).toBe(mine - 1);
    expect(head(real, "demo-live-1").doc.nodes.some((n) => n.text === "Muse got here first")).toBe(true);
    expect(head(real, "demo-live-1").doc.nodes.some((n) => n.text === "Costs")).toBe(true);
  });
});

describe("the owner's typed words survive a refusal or a vanished node", () => {
  it("a refused reword keeps the owner's text on screen with the server's sentence, Copy and Add as new", async () => {
    const real = seeded();
    const b = { ...real, edit: jest.fn(async () => ({ artifactId: "demo-live-1", version: 1, changed: false, summary: null, idMap: [], loose: [], results: [{ index: 0, op: "edit", route: "refused" as const, code: "INVALID_TEXT", reason: "text must be plain" }] })) } as LiveBackend;
    await open(b, "demo-live-1");
    await press(screen.getByTestId("select-Costs"));
    await press(screen.getByLabelText("menu:Actions for Costs:Reword"));
    await fireEvent.changeText(screen.getByTestId("inline-field"), "Costs, but nicer");
    await blur();
    const kept = screen.getByTestId("kept-words");
    expect(within(kept).getByTestId("kept-text").props.children).toBe("Costs, but nicer");
    expect(within(kept).getByText(/Text must be plain\. Your words are kept here\./)).toBeTruthy();
    expect(within(kept).getByTestId("kept-copy")).toBeTruthy();
    expect(within(kept).getByTestId("kept-add")).toBeTruthy();
  });

  it("a node removed while the owner types: the owner's words stay, the sentence says why, and Add as new puts them back under the old parent", async () => {
    const { b, id, nodeId } = await withAgentNode("map", "Muse's thought");
    const parent = head(b, id).doc.nodes.find((n) => n.id === nodeId)!.parentId;
    await open(b, id);
    await press(screen.getByTestId("select-Muse's thought"));
    await press(screen.getByLabelText("menu:Actions for Muse's thought:Reword"));
    await fireEvent.changeText(screen.getByTestId("inline-field"), "A better thought");
    await act(async () => b.demo!.agentBatch(id, "muse", [{ op: "remove", id: nodeId }]));
    await settle();
    // The row is gone under the field.
    expect(screen.queryByTestId("inline-field")).toBeNull();
    const kept = screen.getByTestId("kept-words");
    expect(within(kept).getByText("That was removed while you were typing. Your words are kept here.")).toBeTruthy();
    expect(within(kept).getByTestId("kept-text").props.children).toBe("A better thought");
    await press(within(kept).getByTestId("kept-add"));
    const n = head(b, id).doc.nodes.find((x) => x.text === "A better thought")!;
    expect(n).toBeTruthy();
    expect(n.parentId).toBe(parent);
    expect(screen.queryByTestId("kept-words")).toBeNull();
  });

  it("a reword the server refuses as gone (the owner's screen had not caught up) keeps the owner's words too", async () => {
    const real = seeded();
    const b = { ...real, edit: jest.fn(async () => ({ artifactId: "demo-live-1", version: 1, changed: false, summary: null, idMap: [], loose: [], results: [{ index: 0, op: "edit", route: "refused" as const, code: "GONE", reason: "that node no longer exists" }] })) } as LiveBackend;
    await open(b, "demo-live-1");
    await press(screen.getByTestId("select-Food"));
    await press(screen.getByLabelText("menu:Actions for Food:Reword"));
    await fireEvent.changeText(screen.getByTestId("inline-field"), "Food and drink");
    await fireEvent(screen.getByTestId("inline-field"), "submitEditing");
    await settle();
    expect(within(screen.getByTestId("kept-words")).getByText("That was removed while you were typing. Your words are kept here.")).toBeTruthy();
    expect(within(screen.getByTestId("kept-words")).getByTestId("kept-text").props.children).toBe("Food and drink");
  });

  it("a refused add from a draft row is kept as well", async () => {
    const real = seeded();
    const b = { ...real, edit: jest.fn(async () => ({ artifactId: "demo-live-3", version: 1, changed: false, summary: null, idMap: [], loose: [], results: [{ index: 0, op: "add", route: "refused" as const, code: "TEXT_TOO_LONG", reason: "text is longer than this kind allows" }] })) } as LiveBackend;
    await open(b, "demo-live-3");
    await press(screen.getByTestId("select-Rain jacket"));
    await key("Enter");
    await fireEvent.changeText(screen.getByTestId("inline-field"), "A very long thought");
    await fireEvent(screen.getByTestId("inline-field"), "submitEditing");
    await settle();
    expect(within(screen.getByTestId("kept-words")).getByText(/Text is longer than this kind allows\. Your words are kept here\./)).toBeTruthy();
    expect(within(screen.getByTestId("kept-words")).getByTestId("kept-text").props.children).toBe("A very long thought");
  });
});

describe("Start a map from this", () => {
  const msgs = (text: string, extra: object = {}) => [{ id: "m1", author: "muse", text, ...extra }];
  it("cuts at 80 on a code-point boundary: a URL, CJK text and emoji all fit the server's cap", async () => {
    const url = "https://example.com/" + "a".repeat(200);
    const cjk = "这是一个很长的句子".repeat(20);
    const emoji = "\u{1F600}".repeat(60);
    for (const text of [url, cjk, emoji, "word ".repeat(40)]) {
      const out = (thoughtsFromMessages(msgs(text))[0] as { text: string }).text;
      expect(out.length).toBeLessThanOrEqual(80);
      expect(out.endsWith("…")).toBe(true);
      // No lone surrogate left by the cut.
      expect(out).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    }
    expect(seedText("short")).toBe("short");
    expect(seedText("a".repeat(80))).toHaveLength(80);
    expect(seedText("a".repeat(81))).toHaveLength(80);
    const b = seeded();
    const ops = thoughtsFromMessages([...msgs(url), { id: "m2", author: "owner", text: cjk }, { id: "m3", author: "duet", text: emoji }]);
    const made = await b.create({ kind: "map", title: "From slips", ops, clientId: "c" });
    expect(made.results.filter((r) => r.route === "refused")).toEqual([]);
    expect(head(b, made.artifactId).doc.nodes).toHaveLength(3);
  });

  it("strips hidden characters from the thoughts", () => {
    expect((thoughtsFromMessages(msgs("hel\u202Elo\u200B world"))[0] as { text: string }).text).toBe("hello world");
  });

  it("is made in the room of the messages: the room cannot be changed, and the create goes there", async () => {
    const real = seeded();
    const create = jest.fn(real.create);
    const b = { ...real, create } as LiveBackend;
    const m = makeState().messages.find((x) => x.author === "instinct" && x.text)!;
    await render(
      <Providers state={makeState({ roomId: "wealth-room", roomName: "Wealth" })} actions={makeActions()}>
        <LiveScope backend={b}>
          <NewLiveSheet kind={null} from={m.id} />
        </LiveScope>
      </Providers>,
    );
    expect(screen.getByTestId("room-locked")).toBeTruthy();
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    await press(screen.getByTestId("live-create"));
    expect(create).toHaveBeenCalledTimes(1);
    // The message's own room, not the room the screen happens to be showing.
    expect(m.roomId).toBeTruthy();
    expect((create.mock.calls[0]![0] as { roomId: string }).roomId).toBe(m.roomId);
    expect(m.roomId).not.toBe("wealth-room");
    expect((create.mock.calls[0]![0] as { originMessageId: string }).originMessageId).toBe(m.id);
  });

  it("says how many messages could not be added", async () => {
    const real = seeded();
    const b = {
      ...real,
      create: jest.fn(async (i: Parameters<LiveBackend["create"]>[0]) => ({ ...(await real.create({ ...i, ops: undefined })), results: [{ index: 0, op: "add", route: "direct" as const }, { index: 1, op: "add", route: "refused" as const, code: "INVALID_TEXT", reason: "no" }] })),
    } as LiveBackend;
    const two = makeState().messages.filter((x) => x.text).slice(0, 2);
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <LiveScope backend={b}>
          <NewLiveSheet kind={null} from={two.map((x) => x.id).join(",")} />
        </LiveScope>
      </Providers>,
    );
    await press(screen.getByTestId("live-create"));
    expect(screen.getByText("1 of 2 messages could not be added.")).toBeTruthy();
  });
});

describe("a refused re-attach says why", () => {
  it("shows the server's sentence and leaves the node in the tray", async () => {
    const real = seeded();
    const b = { ...real, reattach: jest.fn(async () => ({ artifactId: "demo-live-1", version: 1, changed: false, summary: null, idMap: [], loose: [], results: [{ index: 0, op: "move", route: "refused" as const, code: "CAP_DEPTH", reason: "that is too deep for a map" }] })) } as LiveBackend;
    await open(b, "demo-live-1");
    await press(screen.getByTestId("reattach-Train to Sintra on the Tuesday"));
    await press(screen.getByTestId("place-Costs"));
    await press(screen.getByTestId("place-confirm"));
    expect(screen.getByText("That is too deep for a map.")).toBeTruthy();
    expect(head(b, "demo-live-1").doc.loose).toHaveLength(2);
  });
});

describe("hit targets are 44 px", () => {
  it("the header More, the row More, the grip, the list box and Ask an agent to start", async () => {
    const b = seeded();
    await open(b, "demo-live-1");
    const more = flat(screen.getByTestId("live-more"));
    expect(Math.min(more.width!, more.height!)).toBeGreaterThanOrEqual(44);
    await press(screen.getByTestId("select-Costs"));
    const rowMore = flat(screen.getByTestId("row-more"));
    expect(Math.min(rowMore.width!, rowMore.height!)).toBeGreaterThanOrEqual(44);
    const grip = flat(screen.getByTestId("drag-grip"));
    expect(Math.min(grip.width!, grip.height!)).toBeGreaterThanOrEqual(44);
  });
  it("the list checkbox and its row More", async () => {
    const b = seeded();
    await open(b, "demo-live-3");
    const box = flat(screen.getByTestId("box-Rain jacket"));
    expect(Math.min(box.width!, box.height!)).toBeGreaterThanOrEqual(44);
    await press(screen.getByTestId("select-Rain jacket"));
    const rowMore = flat(screen.getByTestId("row-more"));
    expect(Math.min(rowMore.width!, rowMore.height!)).toBeGreaterThanOrEqual(44);
  });
  it("the board card More and the empty map's start button", async () => {
    const fresh = await withAgentNode("board", "Muse's card");
    await open(fresh.b, fresh.id);
    await press(screen.getByTestId("select-Muse's card"));
    const rowMore = flat(screen.getByTestId("row-more"));
    expect(Math.min(rowMore.minWidth ?? rowMore.width!, rowMore.height!)).toBeGreaterThanOrEqual(44);
    const empty = createDemoLive({ seed: "none", enabled: true });
    const made = await empty.create({ kind: "map", title: "Empty", clientId: "e" });
    await open(empty, made.artifactId);
    expect(flat(screen.getByTestId("ask-start")).height).toBeGreaterThanOrEqual(44);
  });
});

describe("web keyboard focus", () => {
  it("after Delete the neighbour is selected and takes focus, and keys keep working", async () => {
    const b = spy(seeded());
    await open(b, "demo-live-1");
    mockFocused.length = 0;
    const rowsOf = () => screen.getAllByTestId(/^select-/);
    const selectedTexts = () => rowsOf().filter((r) => r.props.accessibilityState?.selected).map((r) => r.props.testID as string);
    await press(screen.getByTestId("select-Costs"));
    await key("Delete");
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });
    expect(head(b, "demo-live-1").doc.nodes.some((n) => n.text === "Costs")).toBe(false);
    // Selection moved to a neighbour that is still there, and it was handed focus.
    const sel = selectedTexts();
    expect(sel).toHaveLength(1);
    expect(sel[0]).not.toBe("select-Costs");
    expect(mockFocused.at(-1)).toBeTruthy();
    expect(rowsOf().find((r) => r.props.testID === sel[0])).toBeTruthy();
    // Keys still land on the neighbour.
    await key("ArrowUp");
    const after = selectedTexts();
    expect(after).toHaveLength(1);
    expect(after[0]).not.toBe(sel[0]);
  });
});
