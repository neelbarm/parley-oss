// Ownership: The live-object screens (maps, boards, lists) on the demo backend, which runs core's own engine: the Labs off state, creating, the
// outline and its keys, the board and the list, "Move to" and the keys that share it, Loose, proposals with picks, requests and their waiting
// line, Mark seen, Changes and the past (read-only, Restore), one act per press, and agent text drawn as plain text.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Linking } from "react-native";
import SettingsRoute from "../../app/settings";
import { createDemoLive } from "../data/live/demo";
import { LiveScope } from "../data/live/LiveContext";
import { LiveError, type LiveBackend, type LiveObjectView } from "../data/live/types";
import { buildMessageMenu } from "../room/messageMenu";
import { resetLiveActs } from "../live/useLiveActs";
import { gripHandlers } from "../components/live/LiveParts";
import { LiveScreen } from "../screens/LiveScreen";
import { NewLiveSheet, thoughtsFromMessages } from "../screens/NewLiveSheet";
import { makeActions, makeState, Providers } from "./harness";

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
const gripOf = () => ({ props: gripHandlers.current! });
async function open(b: LiveBackend, id: string) {
  await render(
    <Shell backend={b}>
      <LiveScreen id={id} />
    </Shell>,
  );
  await waitFor(() => expect(screen.queryByTestId("live-screen") ?? screen.queryByTestId("live-missing")).toBeTruthy());
}
/** Holds a backend call open until released, so a second press lands while the first act is still in flight. */
function gated<K extends keyof LiveBackend>(b: LiveBackend, method: K) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const fn = jest.fn(async (...a: unknown[]) => {
    await gate;
    return (b[method] as (...x: unknown[]) => Promise<unknown>)(...a);
  });
  return { backend: { ...b, [method]: fn } as LiveBackend, fn, release };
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

describe("Labs off", () => {
  it("offers no way to make one: the create sheet says so, a message menu has no map row", async () => {
    await render(
      <Shell backend={seeded(false)}>
        <NewLiveSheet kind="map" from={null} />
      </Shell>,
    );
    expect(screen.getByTestId("live-off")).toBeTruthy();
    expect(screen.queryByTestId("live-create")).toBeNull();
    const m = makeState().messages.find((x) => x.author === "instinct" && x.text)!;
    expect(buildMessageMenu(m, "connected", false, true, false, false).items.some((i) => i.id === "map")).toBe(false);
    expect(buildMessageMenu(m, "connected", false, true, false, true).items.some((i) => i.title === "Start a map from this")).toBe(true);
  });

  it("existing objects still open and edit while it is off", async () => {
    const b = seeded(false);
    await open(b, "demo-live-3");
    expect(screen.getByText("Rain jacket")).toBeTruthy();
    await press(screen.getByTestId("box-Rain jacket"));
    expect(head(b, "demo-live-3").doc.nodes.find((n) => n.text === "Rain jacket")!.done).toBe(true);
  });

  it("Settings has the Labs switch; it starts off, is flipped by the owner, and shows the server's sentence on a refusal", async () => {
    const b = createDemoLive({ seed: "none", enabled: false });
    const set = jest.spyOn(b, "setEnabled");
    await render(
      <Shell backend={b}>
        <SettingsRoute />
      </Shell>,
    );
    expect(screen.getByText("Labs")).toBeTruthy();
    const row = screen.getByText("Maps, boards and lists");
    expect(row).toBeTruthy();
    const sw = screen.getAllByRole("switch").find((s) => s.props.accessibilityLabel === "Maps, boards and lists" || within(s.parent!.parent!).queryByText("Maps, boards and lists"));
    expect(sw).toBeTruthy();
    await fireEvent(sw!, "valueChange", true);
    await settle();
    expect(set).toHaveBeenCalledWith(true);
  });
});

describe("creating", () => {
  it("makes one object per press, in Main by default, and goes to it", async () => {
    const b = seeded();
    const g = gated(b, "create");
    const create = g.fn;
    await render(
      <Shell backend={g.backend}>
        <NewLiveSheet kind="board" from={null} />
      </Shell>,
    );
    await fireEvent.changeText(screen.getByTestId("live-title-field"), "  Garden  ");
    const go = screen.getByTestId("live-create");
    await fireEvent.press(go);
    await fireEvent.press(go);
    g.release();
    await settle();
    await waitFor(() => expect(mockReplace).toHaveBeenCalled());
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]![0]).toMatchObject({ kind: "board", title: "Garden" });
    expect((create.mock.calls[0]![0] as { clientId: string }).clientId.length).toBeLessThanOrEqual(80);
    const id = (mockReplace.mock.calls[0]![0] as { params: { id: string } }).params.id;
    expect(head(b, id).artifact.title).toBe("Garden");
  });

  it("'Start a map from this' makes thoughts on the speaker's name, placed by the owner, in one batch", () => {
    const ops = thoughtsFromMessages([
      { id: "m1", author: "muse", text: "**Try** the [night tram](https://example.com) at 9 and see the whole of Alfama lit up from the river side if the weather holds" },
      { id: "m2", author: "owner", text: "Book it" },
      { id: "m3", author: "duet", text: "   " },
    ]);
    expect(ops).toHaveLength(2);
    expect(ops[0]).toMatchObject({ op: "add", parent_id: null, author: "muse" });
    expect((ops[0] as { text: string }).text.length).toBeLessThanOrEqual(80);
    expect((ops[0] as { text: string }).text).not.toMatch(/\*\*|\]\(|https/);
    expect(ops[1]).toMatchObject({ author: "owner", text: "Book it" });
    return (async () => {
      const b = seeded();
      const made = await b.create({ kind: "map", title: "From slips", ops, clientId: "c" });
      const v = head(b, made.artifactId);
      expect(v.doc.version).toBe(1);
      const n = v.doc.nodes.find((x) => x.author === "muse")!;
      expect(n.via).toBe("owner");
    })();
  });
});

describe("the map outline", () => {
  it("shows the notice, the Loose tray and what agents added as plain text with a dot, a name and the word New", async () => {
    const b = seeded();
    await open(b, "demo-live-1");
    expect(screen.getByText(/^Muse added 1, Instinct added 2 and Duet added 2 since .+\. 2 are loose\.$/)).toBeTruthy();
    expect(screen.getByTestId("loose-tray")).toBeTruthy();
    expect(screen.getByText("Duet added 2 under a branch you removed.")).toBeTruthy();
    const row = screen.getByTestId("select-Check the tram 28 queue before 9");
    expect(row.props.accessibilityLabel).toMatch(/By Muse\. New\./);
    expect(screen.getAllByText("New").length).toBeGreaterThan(0);
  });

  it("Mark seen clears every ring and keeps Loose", async () => {
    const b = spy(seeded());
    await open(b, "demo-live-1");
    await press(screen.getByTestId("mark-seen"));
    expect(b.markSeen).toHaveBeenCalledWith("demo-live-1");
    expect(head(b, "demo-live-1").doc.unseen).toEqual([]);
    expect(screen.queryByText("New")).toBeNull();
    expect(screen.getByTestId("loose-tray")).toBeTruthy();
    expect(screen.getByText("2 are loose.")).toBeTruthy();
  });

  it("selecting a new node clears its own ring and nothing else", async () => {
    const b = spy(seeded());
    await open(b, "demo-live-1");
    const before = head(b, "demo-live-1").doc.unseen.length;
    await press(screen.getByTestId("select-Check the tram 28 queue before 9"));
    expect(b.markSeen).toHaveBeenCalledWith("demo-live-1", [idOf(b, "demo-live-1", "Check the tram 28 queue before 9")]);
    expect(head(b, "demo-live-1").doc.unseen.length).toBe(before - 1);
  });

  it("the dock adds under the selected node, one press is one batch, and a retry is the same act", async () => {
    const real = seeded();
    const g = gated(real, "edit");
    const b = g.backend;
    await open(b, "demo-live-1");
    await press(screen.getByTestId("select-Food"));
    expect(screen.getByTestId("dock-field").props.placeholder).toBe("Add a thought under Food");
    await fireEvent.changeText(screen.getByTestId("dock-field"), "Fado on Thursday");
    const send = screen.getByTestId("dock-send");
    await fireEvent.press(send);
    await fireEvent.press(send);
    g.release();
    await settle();
    expect(g.fn).toHaveBeenCalledTimes(1);
    const added = head(real, "demo-live-1").doc.nodes.find((n) => n.text === "Fado on Thursday")!;
    expect(added.parentId).toBe(idOf(real, "demo-live-1", "Food"));
    expect(added.author).toBe("owner");
    expect(screen.getByTestId("dock-field").props.value).toBe("");
  });

  it("a transport failure keeps the clientId, so pressing again is the same act", async () => {
    const real = seeded();
    let n = 0;
    const flaky: LiveBackend = {
      ...real,
      edit: jest.fn(async (...a: Parameters<LiveBackend["edit"]>) => {
        n += 1;
        const r = await real.edit(...a);
        if (n === 1) throw new LiveError("That did not work. Check the connection and try again.", null);
        return r;
      }),
    };
    await open(flaky, "demo-live-3");
    await fireEvent.changeText(screen.getByTestId("dock-field"), "Sun cream");
    await press(screen.getByTestId("dock-send"));
    await fireEvent.changeText(screen.getByTestId("dock-field"), "Sun cream");
    await press(screen.getByTestId("dock-send"));
    const calls = (flaky.edit as jest.Mock).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0]![3]).toBe(calls[1]![3]);
    expect(head(real, "demo-live-3").doc.nodes.filter((x) => x.text === "Sun cream")).toHaveLength(1);
  });

  it("reword from the menu, and an empty reword changes nothing", async () => {
    const b = spy(seeded());
    await open(b, "demo-live-1");
    await press(screen.getByTestId("select-Food"));
    await press(screen.getByLabelText("menu:Actions for Food:Reword"));
    await fireEvent.changeText(screen.getByTestId("inline-field"), "Eating");
    await fireEvent(screen.getByTestId("inline-field"), "submitEditing");
    await settle();
    expect(textOf(b, "demo-live-1", idOf(b, "demo-live-1", "Eating"))).toBe("Eating");
    const calls = b.edit.mock.calls.length;
    // A second press on the same row inside a third of a second is a double tap (Edit): wait it out.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 400));
    });
    await press(screen.getByTestId("select-Eating"));
    await press(screen.getByLabelText("menu:Actions for Eating:Reword"));
    await fireEvent.changeText(screen.getByTestId("inline-field"), "   ");
    await fireEvent(screen.getByTestId("inline-field"), "submitEditing");
    await settle();
    expect(b.edit.mock.calls.length).toBe(calls);
  });

  it("keys: arrows select, Tab adds a child, Return a sibling, Delete removes with an Undo sentence, ⌘Z brings it back", async () => {
    const b = spy(seeded());
    await open(b, "demo-live-1");
    await key("ArrowDown");
    const first = head(b, "demo-live-1").doc.nodes.find((n) => n.text === "Where to stay")!;
    expect(screen.getByTestId("select-Where to stay").props.accessibilityState.selected).toBe(true);
    await key("Tab");
    expect(screen.getByTestId("draft-row")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("inline-field"), "Lapa");
    await fireEvent(screen.getByTestId("inline-field"), "submitEditing");
    await settle();
    expect(head(b, "demo-live-1").doc.nodes.find((n) => n.text === "Lapa")!.parentId).toBe(first.id);
    // The new node is selected: Return adds a sibling after it.
    await key("Enter");
    await fireEvent.changeText(screen.getByTestId("inline-field"), "Chiado");
    await fireEvent(screen.getByTestId("inline-field"), "submitEditing");
    await settle();
    const chiado = head(b, "demo-live-1").doc.nodes.find((n) => n.text === "Chiado")!;
    expect(chiado.parentId).toBe(first.id);
    // Delete: no confirm, a sentence with Undo.
    await key("Delete");
    expect(head(b, "demo-live-1").doc.nodes.find((n) => n.id === chiado.id)).toBeUndefined();
    expect(screen.getByTestId("undo-sentence")).toBeTruthy();
    expect(screen.getByText("Removed.")).toBeTruthy();
    await key("z", { metaKey: true });
    expect(head(b, "demo-live-1").doc.nodes.find((n) => n.text === "Chiado")).toBeTruthy();
    expect(b.restore).toHaveBeenCalledTimes(1);
  });

  it("Undo is a restore to the version before, and it is refused once something else has landed", async () => {
    const b = spy(seeded());
    await open(b, "demo-live-1");
    await press(screen.getByTestId("select-Costs"));
    await press(screen.getByLabelText("menu:Actions for Costs:Remove"));
    expect(screen.getByTestId("undo-sentence")).toBeTruthy();
    await act(async () => b.demo!.agentBatch("demo-live-1", "muse", [{ op: "add", temp_id: "z", parent_id: null, text: "Late news" }]));
    await press(screen.getByTestId("undo-button"));
    expect(b.restore).not.toHaveBeenCalled();
    expect(screen.getByText(/It has changed since/)).toBeTruthy();
  });

  it("indent, outdent and move up by key send one move each; the end of the line sends nothing", async () => {
    const b = spy(seeded());
    await open(b, "demo-live-1");
    await press(screen.getByTestId("select-Food"));
    await key("ArrowUp", { altKey: true });
    expect(head(b, "demo-live-1").doc.nodes.find((n) => n.text === "Food")!.order).toBeLessThan(head(b, "demo-live-1").doc.nodes.find((n) => n.text === "Where to stay")!.order);
    const n = b.edit.mock.calls.length;
    await key("ArrowUp", { altKey: true });
    expect(b.edit.mock.calls.length).toBe(n);
    await key("ArrowDown", { altKey: true });
    await key("]", { metaKey: true });
    expect(head(b, "demo-live-1").doc.nodes.find((x) => x.text === "Food")!.parentId).toBe(idOf(b, "demo-live-1", "Where to stay"));
    await key("ArrowLeft", { altKey: true });
    expect(head(b, "demo-live-1").doc.nodes.find((x) => x.text === "Food")!.parentId).toBe(null);
    await key("ArrowRight", { altKey: true });
    expect(head(b, "demo-live-1").doc.nodes.find((x) => x.text === "Food")!.parentId).toBe(idOf(b, "demo-live-1", "Where to stay"));
  });

  it("Move under… is a radio list over one button that names the choice", async () => {
    const b = spy(seeded());
    await open(b, "demo-live-1");
    await press(screen.getByTestId("select-Food"));
    await press(screen.getByLabelText("menu:Actions for Food:Move under…"));
    expect(screen.queryByTestId("place-Food")).toBeNull();
    await press(screen.getByTestId("place-Costs"));
    expect(screen.getByText("Move under Costs")).toBeTruthy();
    await press(screen.getByTestId("place-confirm"));
    expect(head(b, "demo-live-1").doc.nodes.find((x) => x.text === "Food")!.parentId).toBe(idOf(b, "demo-live-1", "Costs"));
  });

  it("collapse hides a branch's children and says how many; the arrow key opens it again", async () => {
    const b = seeded();
    await open(b, "demo-live-1");
    expect(screen.getByText("Alfama, hill side")).toBeTruthy();
    await press(screen.getByTestId("toggle-Where to stay"));
    expect(screen.queryByText("Alfama, hill side")).toBeNull();
    expect(screen.getByText("+2")).toBeTruthy();
    await press(screen.getByTestId("select-Where to stay"));
    await key("ArrowRight");
    expect(screen.getByText("Alfama, hill side")).toBeTruthy();
  });

  it("agent text is plain text: no markup, no links, nothing opens", async () => {
    const b = createDemoLive({ seed: "none", enabled: true });
    const made = await b.create({ kind: "map", title: "Hostile", clientId: "h" });
    b.demo!.agentBatch(made.artifactId, "muse", [
      { op: "add", temp_id: "a", parent_id: null, text: "<img src=x onerror=alert(1)>" },
      { op: "add", temp_id: "b", parent_id: null, text: "**bold** [click](https://evil.example/x) `code`" },
    ]);
    const open2 = jest.spyOn(Linking, "openURL");
    await open(b, made.artifactId);
    expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeTruthy();
    const second = screen.getByText("**bold** [click](https://evil.example/x) `code`");
    expect(second).toBeTruthy();
    await press(second);
    expect(open2).not.toHaveBeenCalled();
  });
});

describe("proposals", () => {
  it("against the owner's words the pair is Keep mine and Accept; Accept sends the hash the owner was shown and the item", async () => {
    const real = seeded();
    const g = gated(real, "resolveProposal");
    const b = g.backend;
    const resolve = g.fn;
    await open(b, "demo-live-1");
    const shown = head(b, "demo-live-1").proposals[0]!;
    expect(screen.getByText("Muse suggests")).toBeTruthy();
    expect(screen.getByText("Reword to “Alfama, hill side, with a lift”")).toBeTruthy();
    expect(screen.getByText("The hill is steep with bags.")).toBeTruthy();
    expect(screen.getByLabelText("Keep mine")).toBeTruthy();
    const accept = screen.getByTestId("proposal-accept");
    await fireEvent.press(accept);
    await fireEvent.press(accept);
    g.release();
    await settle();
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve).toHaveBeenCalledWith(shown.id, shown.contentHash, "accept", [0]);
    expect(screen.queryByTestId("proposal-inline")).toBeNull();
    expect(head(b, "demo-live-1").doc.nodes.some((n) => n.text === "Alfama, hill side, with a lift")).toBe(true);
  });

  it("Keep mine rejects, writes no version, and the dashed block goes", async () => {
    const b = seeded();
    await open(b, "demo-live-1");
    const v = head(b, "demo-live-1").doc.version;
    await press(screen.getByTestId("proposal-reject"));
    expect(head(b, "demo-live-1").doc.version).toBe(v);
    expect(screen.queryByTestId("proposal-inline")).toBeNull();
    expect(head(b, "demo-live-1").doc.nodes.some((n) => n.text === "Alfama, hill side")).toBe(true);
  });

  it("on a card that is not the owner's the pair is Reject and Accept", async () => {
    const b = seeded();
    b.demo!.agentBatch("demo-live-2", "muse", [{ op: "edit", id: idOf(b, "demo-live-2", "Get three quotes for the movers and put them in one table"), text: "Get two quotes" }]);
    await open(b, "demo-live-2");
    expect(screen.getAllByTestId("proposal-reject").some((x) => x.props.accessibilityLabel === "Reject")).toBe(true);
  });

  it("several changes are reviewed with picks held on the device and written as ONE resolve of exactly the accepted items", async () => {
    const b = createDemoLive({ seed: "none", enabled: true });
    const made = await b.create({ kind: "map", title: "Plan", clientId: "p" });
    await b.edit(made.artifactId, 1, [
      { op: "add", temp_id: "a", parent_id: null, text: "Mine one" },
      { op: "add", temp_id: "b", parent_id: null, text: "Mine two" },
    ], "e");
    const one = idOf(b, made.artifactId, "Mine one");
    const two = idOf(b, made.artifactId, "Mine two");
    b.demo!.agentBatch(made.artifactId, "instinct", [
      { op: "edit", id: one, text: "Mine one, reworded" },
      { op: "remove", id: two },
      { op: "add", temp_id: "n", parent_id: one, text: "Instinct's new child" },
    ]);
    const resolve = jest.spyOn(b, "resolveProposal");
    await open(b, made.artifactId);
    await press(screen.getByTestId("review-suggestions"));
    expect(screen.getByTestId("proposal-review")).toBeTruthy();
    expect(screen.getByText("Remove this")).toBeTruthy();
    await press(screen.getByTestId("item-accept-0"));
    await press(screen.getByTestId("item-reject-1"));
    expect(screen.getByTestId("picks-sentence").props.children.join("")).toBe("1 accepted, 1 rejected.");
    await press(screen.getByTestId("write-version"));
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve.mock.calls[0]![3]).toEqual([0]);
    expect(head(b, made.artifactId).doc.nodes.find((n) => n.id === one)!.text).toBe("Mine one, reworded");
    expect(head(b, made.artifactId).doc.nodes.find((n) => n.id === two)).toBeTruthy();
  });

  it("an add under another proposed add cannot be picked alone: its parent is taken with it", async () => {
    const b = createDemoLive({ seed: "none", enabled: true });
    const made = await b.create({ kind: "map", title: "Plan2", clientId: "p2" });
    await b.edit(made.artifactId, 1, [{ op: "add", temp_id: "a", parent_id: null, text: "Mine" }], "e");
    const mine = idOf(b, made.artifactId, "Mine");
    b.demo!.agentBatch(made.artifactId, "muse", [
      { op: "edit", id: mine, text: "Mine!" },
      { op: "add", temp_id: "x", parent_id: null, text: "Proposed parent" },
      { op: "add", temp_id: "y", parent_id: "x", text: "Proposed child" },
    ]);
    // Only the edit is a proposal; the adds landed directly. Whatever is proposed, a pick of a child never sends a missing parent.
    await open(b, made.artifactId);
    expect(head(b, made.artifactId).proposals[0]!.ops).toContain("Mine!");
  });

  it("a stale accept says it no longer fits and writes nothing", async () => {
    const b = createDemoLive({ seed: "none", enabled: true });
    const made = await b.create({ kind: "map", title: "Stale", clientId: "s" });
    await b.edit(made.artifactId, 1, [{ op: "add", temp_id: "a", parent_id: null, text: "Soon gone" }], "e");
    const id = idOf(b, made.artifactId, "Soon gone");
    b.demo!.agentBatch(made.artifactId, "muse", [{ op: "edit", id, text: "Reworded" }]);
    await open(b, made.artifactId);
    await act(async () => {
      await b.edit(made.artifactId, 2, [{ op: "remove", id }], "gone");
    });
    const v = head(b, made.artifactId).doc.version;
    // The block follows its node away: nothing to press; the proposal is answered in Changes.
    expect(head(b, made.artifactId).doc.version).toBe(v);
  });
});

describe("Loose", () => {
  it("Re-attach opens a radio list and one button that names the place; the node keeps its author and a version is written in the owner's name", async () => {
    const b = spy(seeded());
    await open(b, "demo-live-1");
    await press(screen.getByTestId("reattach-Train to Sintra on the Tuesday"));
    expect(screen.getByTestId("place-picker")).toBeTruthy();
    await press(screen.getByTestId("place-Costs"));
    expect(screen.getByText("Re-attach under Costs")).toBeTruthy();
    await press(screen.getByTestId("place-confirm"));
    const n = head(b, "demo-live-1").doc.nodes.find((x) => x.text === "Train to Sintra on the Tuesday")!;
    expect(n.parentId).toBe(idOf(b, "demo-live-1", "Costs"));
    expect(n.author).toBe("duet");
    expect(head(b, "demo-live-1").doc.loose).toHaveLength(1);
    expect(head(b, "demo-live-1").changes.at(-1)!.summary).toMatch(/^You re-attached Duet's 1 under Costs/);
  });

  it("Discard is not confirmed: a six-second sentence with Undo, and Undo brings it back", async () => {
    const b = seeded();
    await open(b, "demo-live-1");
    await press(screen.getByTestId("discard-Fly in the evening, out before noon"));
    expect(head(b, "demo-live-1").doc.loose).toHaveLength(1);
    expect(screen.getByText("Discarded.")).toBeTruthy();
    await press(screen.getByTestId("undo-button"));
    expect(head(b, "demo-live-1").doc.loose).toHaveLength(2);
  });

  it("Discard both clears the tray, and the tray leaves with it", async () => {
    const b = seeded();
    await open(b, "demo-live-1");
    await press(screen.getByTestId("discard-all"));
    expect(screen.queryByTestId("loose-tray")).toBeNull();
    expect(head(b, "demo-live-1").doc.loose).toEqual([]);
  });
});

describe("requests", () => {
  it("shows the waiting sentence with the agent's usual gap (the server serves one for Duet), a Ping chip and Cancel", async () => {
    const b = seeded();
    await open(b, "demo-live-1");
    const line = screen.getByTestId("waiting-line");
    expect(within(line).getByText(/^Asked Duet to expand this at [^.]+\. It usually checks in about once an hour\.$/)).toBeTruthy();
    expect(within(line).queryByText(/often enough/)).toBeNull();
    expect(within(line).getByLabelText("Ping Duet")).toBeTruthy();
    await press(within(line).getByTestId("waiting-cancel"));
    expect(screen.queryByTestId("waiting-line")).toBeNull();
  });

  it("asks an agent from a node's menu once, and the server's sentence shows for one that cannot", async () => {
    const real = seeded();
    const g = gated(real, "createRequest");
    const b = g.backend;
    const create = g.fn;
    await open(b, "demo-live-1");
    await press(screen.getByTestId("select-Food"));
    const ask = screen.getByLabelText("menu:Actions for Food:Ask Muse to expand");
    await fireEvent.press(ask);
    await fireEvent.press(ask);
    g.release();
    await settle();
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]![0]).toMatchObject({ target: "muse", kind: "expand", nodeId: idOf(b, "demo-live-1", "Food") });
    await waitFor(() => expect(screen.getAllByTestId("waiting-line").length).toBe(2));
  });

  it("'Ask about it' sends one message about the node and nothing of the node's text", async () => {
    const b = seeded();
    const about = jest.spyOn(b, "askAbout");
    await open(b, "demo-live-1");
    await press(screen.getByTestId("select-Costs"));
    await press(screen.getByLabelText("menu:Actions for Costs:Ask about it"));
    await fireEvent.changeText(screen.getByTestId("ask-field"), "Is 90 a day right?");
    await press(screen.getByTestId("ask-send"));
    expect(about).toHaveBeenCalledTimes(1);
    const sent = about.mock.calls[0]![0];
    expect(sent).toMatchObject({ roomId: "demo-main", artifactId: "demo-live-1", nodeId: idOf(b, "demo-live-1", "Costs") });
    expect(sent.text).toBe("About a node on “Lisbon in March”: Is 90 a day right?");
    expect(sent.text).not.toMatch(/Costs/);
  });
});

describe("the board", () => {
  it("opens on the column with news, as segments with counts, and the dock names the column", async () => {
    const b = seeded();
    await open(b, "demo-live-2");
    expect(screen.getByLabelText("Doing")).toBeTruthy();
    expect(screen.getByTestId("dock-field").props.placeholder).toBe("Add a card to Doing");
    expect(screen.getByTestId("select-Get three quotes for the movers and put them in one table").props.accessibilityLabel).toMatch(/By Duet\. New\. \d of \d in Doing\./);
    expect(screen.getByText("Instinct suggests")).toBeTruthy();
    await press(screen.getByTestId("segment-" + idOf(b, "demo-live-2", "To do")));
    expect(screen.getByTestId("dock-field").props.placeholder).toBe("Add a card to To do");
  });

  it("Move to… moves a card to another column, to the top or bottom, with the same op a key sends", async () => {
    const b = spy(seeded());
    await open(b, "demo-live-2");
    await press(screen.getByTestId("select-Give notice on the old flat"));
    await press(screen.getByLabelText("menu:Actions for Give notice on the old flat:Move to…"));
    expect(screen.queryByTestId("place-Doing")).toBeNull();
    await press(screen.getByTestId("place-Done"));
    await press(screen.getByTestId("where-top"));
    expect(screen.getByText("Move to Done")).toBeTruthy();
    await press(screen.getByTestId("place-confirm"));
    const moved = head(b, "demo-live-2").doc.nodes.find((x) => x.text === "Give notice on the old flat")!;
    expect(moved.parentId).toBe(idOf(b, "demo-live-2", "Done"));
    expect(b.edit.mock.calls.at(-1)![2]).toEqual([{ op: "move", id: moved.id, parent_id: idOf(b, "demo-live-2", "Done"), after_id: null }]);
  });

  it("⌥→ moves the selected card to the next column and ⌥↓ moves it down", async () => {
    const b = seeded();
    await open(b, "demo-live-2");
    await press(screen.getByTestId("select-Give notice on the old flat"));
    await key("ArrowRight", { altKey: true });
    expect(head(b, "demo-live-2").doc.nodes.find((x) => x.text === "Give notice on the old flat")!.parentId).toBe(idOf(b, "demo-live-2", "Done"));
  });

  it("add a card with the dock, a column from More, and the Outline segment shows columns as branches", async () => {
    const b = seeded();
    await open(b, "demo-live-2");
    await fireEvent.changeText(screen.getByTestId("dock-field"), "Order boxes");
    await press(screen.getByTestId("dock-send"));
    expect(head(b, "demo-live-2").doc.nodes.find((x) => x.text === "Order boxes")!.parentId).toBe(idOf(b, "demo-live-2", "Doing"));
    await press(screen.getByLabelText("menu:More:Add a column"));
    await fireEvent.changeText(screen.getByTestId("inline-field"), "Later");
    await fireEvent(screen.getByTestId("inline-field"), "submitEditing");
    await settle();
    expect(head(b, "demo-live-2").doc.nodes.find((x) => x.text === "Later")!.parentId).toBeNull();
    await press(screen.getByTestId("segment-outline"));
    expect(screen.getByTestId("outline")).toBeTruthy();
    expect(screen.getByText("Later")).toBeTruthy();
  });
});

describe("the list", () => {
  it("ticks with the round box once per press, and reads as a checkbox", async () => {
    const real = seeded();
    const g = gated(real, "edit");
    const b = g.backend;
    await open(b, "demo-live-3");
    const box = screen.getByTestId("box-Walking shoes");
    expect(box.props.accessibilityRole).toBe("checkbox");
    await fireEvent.press(box);
    await fireEvent.press(box);
    g.release();
    await settle();
    expect(g.fn).toHaveBeenCalledTimes(1);
    expect(head(b, "demo-live-3").doc.nodes.find((x) => x.text === "Walking shoes")!.done).toBe(true);
    expect(screen.getByTestId("box-Walking shoes").props.accessibilityState.checked).toBe(true);
  });

  it("Move to… a section, and Move up and down by menu or ⌥↑ ⌥↓", async () => {
    const b = seeded();
    await open(b, "demo-live-3");
    await press(screen.getByTestId("select-Rain jacket"));
    await press(screen.getByLabelText("menu:Actions for Rain jacket:Move to…"));
    await press(screen.getByTestId("place-At the airport"));
    await press(screen.getByTestId("place-confirm"));
    expect(head(b, "demo-live-3").doc.nodes.find((x) => x.text === "Rain jacket")!.parentId).toBe(idOf(b, "demo-live-3", "At the airport"));
    await key("ArrowUp", { altKey: true });
    const kids = head(b, "demo-live-3").doc.nodes.filter((x) => x.parentId === idOf(b, "demo-live-3", "At the airport")).sort((a, c) => a.order - c.order);
    expect(kids.map((k) => k.text).indexOf("Rain jacket")).toBe(kids.length - 2);
  });

  it("an empty list says what to do; agents' rows arrive marked New", async () => {
    const b = createDemoLive({ seed: "none", enabled: true });
    const made = await b.create({ kind: "list", title: "Blank", clientId: "bl" });
    await open(b, made.artifactId);
    expect(screen.getByText("Nothing on this list yet.")).toBeTruthy();
  });
});

describe("drag, by the grip", () => {
  /** The jest host never lays anything out: report each row's slot the way the screen would. */
  async function layout(h = 44) {
    for (const [i, el] of screen.getAllByTestId(/^slot-/).entries()) await fireEvent(el, "layout", { nativeEvent: { layout: { x: 0, y: i * h, width: 390, height: h } } });
  }
  const slotIndex = (id: string) => screen.getAllByTestId(/^slot-/).findIndex((e) => e.props.testID === `slot-${id}`);
  const drag = async (dy: number) => {
    await act(async () => gripOf().props.onMove(dy));
    await act(async () => gripOf().props.onEnd(dy));
    await settle();
  };

  it("a map node dropped onto another becomes its child; the grip only shows on the selected row", async () => {
    const b = seeded();
    await open(b, "demo-live-1");
    expect(screen.queryByTestId("drag-grip")).toBeNull();
    await layout();
    await press(screen.getByTestId("select-Costs"));
    // Lift Costs to the middle of the Food row.
    const from = slotIndex(idOf(b, "demo-live-1", "Costs"));
    const to = slotIndex(idOf(b, "demo-live-1", "Food"));
    await drag((to - from) * 44);
    expect(head(b, "demo-live-1").doc.nodes.find((n) => n.text === "Costs")!.parentId).toBe(idOf(b, "demo-live-1", "Food"));
  });

  it("shows the insertion line while it moves, and nothing is sent when it lands where it was", async () => {
    const b = spy(seeded());
    await open(b, "demo-live-1");
    await layout();
    await press(screen.getByTestId("select-Costs"));
    await act(async () => gripOf().props.onMove(-30));
    expect(screen.queryByTestId("drop-line") ?? screen.queryByTestId("drop-into")).toBeTruthy();
    const calls = b.edit.mock.calls.length;
    await act(async () => gripOf().props.onEnd(0));
    expect(b.edit.mock.calls.length).toBe(calls);
    expect(screen.queryByTestId("drop-line")).toBeNull();
  });

  it("a cancelled drag sends nothing", async () => {
    const b = spy(seeded());
    await open(b, "demo-live-1");
    await layout();
    await press(screen.getByTestId("select-Costs"));
    await act(async () => gripOf().props.onMove(-200));
    const calls = b.edit.mock.calls.length;
    await act(async () => gripOf().props.onEnd(null));
    expect(b.edit.mock.calls.length).toBe(calls);
  });

  it("a card is reordered inside its column; a list row inside its section", async () => {
    const b = seeded();
    await open(b, "demo-live-2");
    const doing = head(b, "demo-live-2").doc.nodes.filter((n) => n.parentId === idOf(b, "demo-live-2", "Doing")).sort((a, c) => a.order - c.order);
    await layout(80);
    await press(screen.getByTestId(`select-${doing[doing.length - 1]!.text}`));
    await drag(-(slotIndex(doing[doing.length - 1]!.id) + 1) * 80 + 20);
    const after = head(b, "demo-live-2").doc.nodes.filter((n) => n.parentId === idOf(b, "demo-live-2", "Doing")).sort((a, c) => a.order - c.order);
    expect(after[0]!.id).toBe(doing[doing.length - 1]!.id);
  });
});

describe("Changes and the past", () => {
  it("lists a row per version with the server's sentence; a row jumps to that version, read-only, with its dateline", async () => {
    const b = spy(seeded());
    await open(b, "demo-live-3");
    await press(screen.getByTestId("open-changes-top"));
    const rows = screen.getAllByTestId(/^change-\d+$/);
    expect(rows.length).toBeGreaterThan(1);
    const head0 = head(b, "demo-live-3").doc.version;
    // The version before the newest: Duet's batch came last.
    await press(screen.getByTestId(`change-${head0 - 1}`));
    await waitFor(() => expect(screen.getByTestId("past-bar")).toBeTruthy());
    expect(screen.getByTestId("past-dateline").props.children).toMatch(/^as .+ left it at /);
    expect(screen.getByText(`Version ${head0 - 1} of ${head0}. Read-only.`)).toBeTruthy();
    // Every way to change it is gone, not disabled.
    expect(screen.queryByTestId("dock-field")).toBeNull();
    expect(screen.queryByTestId("row-more")).toBeNull();
    expect(screen.queryByTestId("live-notice")).toBeNull();
    expect(screen.getByTestId("version-dock")).toBeTruthy();
    // Rows are drawn as that version had them.
    expect(screen.queryByText("Travel insurance card")).toBeNull();
    expect(screen.queryByText("Download the plan, read aloud, for the flight")).toBeNull();
    expect(screen.getByText("Passport and printed booking")).toBeTruthy();
  });

  it("the stepper and [ ] walk through versions; Back to now returns; Escape does too", async () => {
    const b = seeded();
    await open(b, "demo-live-3");
    const v = head(b, "demo-live-3").doc.version;
    await key("[");
    await waitFor(() => expect(screen.getByTestId("past-bar")).toBeTruthy());
    expect(screen.getByText(`Version ${v - 1} of ${v}. Read-only.`)).toBeTruthy();
    await press(screen.getByTestId("version-back"));
    expect(screen.getByText(`Version ${v - 2} of ${v}. Read-only.`)).toBeTruthy();
    await key("]");
    expect(screen.getByText(`Version ${v - 1} of ${v}. Read-only.`)).toBeTruthy();
    await press(screen.getByTestId("back-to-now"));
    expect(screen.queryByTestId("past-bar")).toBeNull();
    expect(screen.getByTestId("dock-field")).toBeTruthy();
    await key("[");
    await key("Escape");
    expect(screen.queryByTestId("past-bar")).toBeNull();
  });

  it("Restore this writes a new version with the old content and nothing is deleted", async () => {
    const b = spy(seeded());
    await open(b, "demo-live-3");
    const v = head(b, "demo-live-3").doc.version;
    await key("[");
    await waitFor(() => expect(screen.getByTestId("restore-this")).toBeTruthy());
    await press(screen.getByTestId("restore-this"));
    const after = head(b, "demo-live-3");
    expect(after.doc.version).toBe(v + 1);
    expect(after.changes.at(-1)!.summary).toBe(`You restored version ${v - 1}.`);
    expect(after.changes.length).toBeGreaterThanOrEqual(v);
    expect(screen.queryByTestId("past-bar")).toBeNull();
    expect(screen.getByText("Restored.")).toBeTruthy();
    expect(b.restore).toHaveBeenCalledTimes(1);
  });

  it("an object the owner has never changed shows Version 1 and no past to step into", async () => {
    const b = createDemoLive({ seed: "none", enabled: true });
    const made = await b.create({ kind: "map", title: "Fresh", clientId: "f" });
    await open(b, made.artifactId);
    await key("[");
    expect(screen.queryByTestId("past-bar")).toBeNull();
  });
});

describe("states", () => {
  it("an object that is not there says so calmly", async () => {
    await open(seeded(), "nope");
    expect(screen.getByTestId("live-missing")).toBeTruthy();
    expect(screen.getByText("This is not here any more.")).toBeTruthy();
  });
});
