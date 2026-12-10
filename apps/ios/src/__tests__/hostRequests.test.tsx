// Ownership: Review fixes for asking Host — Compare runs once per Ask, nothing is requested offline, and an agent
// Maker's draft lands in the composer of the room that asked, under whatever the owner typed, never over it.
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { RoomAsk } from "@parley/core";
import { createRef, type ReactNode } from "react";
import { Pressable, Text } from "react-native";
import { Composer, type ComposerHandle } from "../components/composer/Composer";
import { RollCallCard } from "../components/room/RollCall";
import { RoomsContext, type RoomsContextValue } from "../data/RoomsContext";
import type { MakeOutcome, RoomActions } from "../data/types";
import { useHostRequests } from "../room/useHostRequests";
import { makeActions, makeState, Providers } from "./harness";

const agentDraft: MakeOutcome = { mode: "agent_required", target: "duet", displayName: "Duet", draftText: "@Duet please make a plan", topic: "make:plan" };

function roomsValue(current = "__main__"): RoomsContextValue & { drafts: Map<string, string> } {
  const drafts = new Map<string, string>();
  const value = {
    drafts,
    rooms: { status: "ready" as const, rooms: [], archived: [], currentKey: current, mainId: "r-main", totalUnread: 0, pendingSends: 0 },
    actions: {
      open: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      reorder: jest.fn(),
      archive: jest.fn(),
      unarchive: jest.fn(),
      draftFor: (k: string) => drafts.get(k) ?? "",
      setDraft: jest.fn((k: string, t: string) => void drafts.set(k, t)),
      appendDraft: jest.fn((k: string, t: string) => void drafts.set(k, drafts.has(k) ? `${drafts.get(k)}\n${t}` : t)),
      draftMetaFor: () => null,
      currentKey: jest.fn(() => current),
      canOpen: () => true,
    },
  };
  return value as unknown as RoomsContextValue & { drafts: Map<string, string> };
}

function Wrap({ children, actions, rooms, connection = "online" }: { children: ReactNode; actions: RoomActions; rooms: RoomsContextValue; connection?: "online" | "offline" }) {
  return (
    <Providers state={makeState({ connection })} actions={actions}>
      <RoomsContext.Provider value={rooms}>{children}</RoomsContext.Provider>
    </Providers>
  );
}

function Probe({ composer }: { composer: React.RefObject<ComposerHandle | null> }) {
  const r = useHostRequests(composer);
  return (
    <>
      <Pressable accessibilityLabel="compare" onPress={() => r.compare("ask1")}>
        <Text>compare</Text>
      </Pressable>
      <Pressable accessibilityLabel="make" onPress={() => r.make({ kind: "recipe", recipe: "plan", argument: "" })}>
        <Text>make</Text>
      </Pressable>
      <Text>{r.comparing.has("ask1") ? "comparing" : "idle"}</Text>
    </>
  );
}

const fakeComposer = () => ({ current: { seed: jest.fn(), focus: jest.fn(), seedDraft: jest.fn() } }) as unknown as React.RefObject<ComposerHandle | null> & { current: ComposerHandle };

describe("finding 2: Compare runs once", () => {
  it("a second tap while the first is still out does not start a second Host run", async () => {
    const actions = makeActions();
    let settle!: (o: MakeOutcome) => void;
    actions.compareAsk.mockReturnValue(new Promise<MakeOutcome>((r) => (settle = r)));
    await render(
      <Wrap actions={actions} rooms={roomsValue()}>
        <Probe composer={fakeComposer()} />
      </Wrap>,
    );
    await act(async () => {
      fireEvent.press(screen.getByLabelText("compare"));
      fireEvent.press(screen.getByLabelText("compare"));
    });
    expect(actions.compareAsk).toHaveBeenCalledTimes(1);
    expect(screen.getByText("comparing")).toBeTruthy();
    await act(async () => settle({ mode: "host" }));
    expect(screen.getByText("idle")).toBeTruthy();
  });

  const ask = (patch: Partial<RoomAsk> = {}): RoomAsk => ({
    id: "ask1",
    messageId: "m1",
    question: "Keep it?",
    targets: ["muse", "duet", "dots", "instinct"],
    answers: { muse: "a1", duet: "a2" },
    compareArtifactId: null,
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  });

  it("the roll-call hides Compare while a Host run for that Ask is live, or the tap is still being answered", async () => {
    const live = [{ id: "m9", author: "host" as const, phase: "thinking" as const, text: "", label: "is comparing the answers…", startedAt: 1, topic: "compare:ask1" }];
    const utils = await render(
      <Providers state={makeState({ live })} actions={makeActions()}>
        <RollCallCard ask={ask()} />
      </Providers>,
    );
    expect(screen.queryByLabelText("Compare answers")).toBeNull();
    await utils.rerender(
      <Providers state={makeState()} actions={makeActions()}>
        <RollCallCard ask={ask()} />
      </Providers>,
    );
    expect(screen.getByLabelText("Compare answers")).toBeTruthy();
    await utils.rerender(
      <Providers state={makeState()} actions={makeActions()}>
        <RollCallCard ask={ask()} comparing />
      </Providers>,
    );
    expect(screen.queryByLabelText("Compare answers")).toBeNull();
  });
});

describe("finding 1: nothing is requested offline", () => {
  it("Compare answers is disabled and says why; the hook asks nothing of the server", async () => {
    const actions = makeActions();
    await render(
      <Providers state={makeState({ connection: "offline" })} actions={actions}>
        <RollCallCard ask={{ id: "ask1", messageId: "m1", question: "q", targets: ["muse", "duet"], answers: { muse: "a1", duet: "a2" }, compareArtifactId: null, createdAt: 1, updatedAt: 1 }} onCompare={jest.fn()} />
      </Providers>,
    );
    expect(screen.getByText("You're offline. Try again when you're back.")).toBeTruthy();
    expect(screen.getByLabelText("Compare answers").props.accessibilityState).toMatchObject({ disabled: true });
  });

  it("the hook refuses Make and Compare offline with one sentence", async () => {
    const actions = makeActions();
    await render(
      <Wrap actions={actions} rooms={roomsValue()} connection="offline">
        <Probe composer={fakeComposer()} />
      </Wrap>,
    );
    await act(async () => {
      fireEvent.press(screen.getByLabelText("compare"));
      fireEvent.press(screen.getByLabelText("make"));
    });
    expect(actions.compareAsk).not.toHaveBeenCalled();
    expect(actions.make).not.toHaveBeenCalled();
    expect(screen.getByText("You're offline. Try again when you're back.")).toBeTruthy();
  });

  it("an offline /make keeps the owner's words, disables Send and does not call Make", async () => {
    const actions = makeActions();
    await render(
      <Wrap actions={actions} rooms={roomsValue()} connection="offline">
        <Composer replyTo={null} onClearReply={() => undefined} onSent={() => undefined} onTypingChange={() => undefined} />
      </Wrap>,
    );
    await fireEvent.changeText(screen.getByLabelText("Message the room"), "/make plan");
    expect(screen.getByLabelText("Send").props.accessibilityState).toMatchObject({ disabled: true });
    await act(async () => fireEvent.press(screen.getByLabelText("Send")));
    expect(actions.make).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Message the room").props.value).toBe("/make plan");
    expect(screen.getAllByText("You're offline. Try again when you're back.").length).toBeGreaterThan(0);
  });
});

describe("finding 3: a seeded draft never replaces the owner's words and never goes to the wrong room", () => {
  it("the agent Maker's draft from Compare goes to the composer while the owner is still in that room", async () => {
    const actions = makeActions();
    actions.compareAsk.mockResolvedValue(agentDraft);
    const composer = fakeComposer();
    const rooms = roomsValue();
    await render(
      <Wrap actions={actions} rooms={rooms}>
        <Probe composer={composer} />
      </Wrap>,
    );
    await act(async () => fireEvent.press(screen.getByLabelText("compare")));
    expect(composer.current.seedDraft).toHaveBeenCalledWith(agentDraft);
    expect(rooms.actions.appendDraft).not.toHaveBeenCalled();
  });

  it("if the owner has left the room when it arrives, the draft waits in that room's draft with its topic", async () => {
    const actions = makeActions();
    actions.make.mockResolvedValue(agentDraft);
    const rooms = roomsValue("r-health"); // now in Health; the request was made in Main
    const gone = { current: null } as React.RefObject<ComposerHandle | null>;
    await render(
      <Wrap actions={actions} rooms={rooms}>
        <Probe composer={gone} />
      </Wrap>,
    );
    await act(async () => fireEvent.press(screen.getByLabelText("make")));
    expect(rooms.actions.appendDraft).toHaveBeenCalledWith("__main__", "@Duet please make a plan", { topic: "make:plan", target: "duet" });
  });

  it("a composer room that changed under the request is not seeded either", async () => {
    const actions = makeActions();
    let settle!: (o: MakeOutcome) => void;
    actions.make.mockReturnValue(new Promise<MakeOutcome>((r) => (settle = r)));
    const rooms = roomsValue();
    const composer = fakeComposer();
    await render(
      <Wrap actions={actions} rooms={rooms}>
        <Probe composer={composer} />
      </Wrap>,
    );
    await act(async () => fireEvent.press(screen.getByLabelText("make")));
    (rooms.actions.currentKey as jest.Mock).mockReturnValue("r-health");
    await act(async () => settle(agentDraft));
    expect(composer.current.seedDraft).not.toHaveBeenCalled();
    expect(rooms.actions.appendDraft).toHaveBeenCalledWith("__main__", expect.any(String), expect.objectContaining({ topic: "make:plan" }));
  });

  async function mountComposer(actions: RoomActions, rooms = roomsValue()) {
    const ref = createRef<ComposerHandle>();
    const ui = await render(
      <Wrap actions={actions} rooms={rooms}>
        <Composer ref={ref} replyTo={null} onClearReply={() => undefined} onSent={() => undefined} onTypingChange={() => undefined} />
      </Wrap>,
    );
    return { ref, ui, rooms };
  }

  it("seeding (an approved card) adds under what the owner typed instead of replacing it", async () => {
    const { ref } = await mountComposer(makeActions());
    await fireEvent.changeText(screen.getByLabelText("Message the room"), "half a thought");
    await act(async () => ref.current!.seed("@everyone Keep it?"));
    expect(screen.getByLabelText("Message the room").props.value).toBe("half a thought\n@everyone Keep it?");
    // The same words again (a double tap) are not added twice.
    await act(async () => ref.current!.seed("@everyone Keep it?"));
    expect(screen.getByLabelText("Message the room").props.value).toBe("half a thought\n@everyone Keep it?");
  });

  it("the agent Maker's draft goes under the owner's typing and keeps its topic for the send", async () => {
    const actions = makeActions();
    const { ref } = await mountComposer(actions);
    await fireEvent.changeText(screen.getByLabelText("Message the room"), "also remind me");
    await act(async () => ref.current!.seedDraft(agentDraft as Extract<MakeOutcome, { mode: "agent_required" }>));
    expect(screen.getByLabelText("Message the room").props.value).toBe("also remind me\n@Duet please make a plan");
    await act(async () => fireEvent.press(screen.getByLabelText("Send")));
    expect(actions.send).toHaveBeenCalledWith("also remind me\n@Duet please make a plan", { topic: "make:plan" });
  });

  it("a failed /make puts the owner's request back only if the field is empty; words typed since stay on top", async () => {
    const actions = makeActions();
    let fail!: (e: Error) => void;
    actions.make.mockReturnValue(new Promise<MakeOutcome>((_r, j) => (fail = j)));
    await mountComposer(actions);
    await fireEvent.changeText(screen.getByLabelText("Message the room"), "/make plan");
    await act(async () => fireEvent.press(screen.getByLabelText("Send")));
    expect(screen.getByLabelText("Message the room").props.value).toBe("");
    await fireEvent.changeText(screen.getByLabelText("Message the room"), "new thought");
    await act(async () => fail(new Error("Couldn't make that. Try again.")));
    expect(screen.getByLabelText("Message the room").props.value).toBe("new thought\n/make plan");
  });

  it("a /make whose answer arrives after the owner left the room waits in that room's draft", async () => {
    const actions = makeActions();
    let settle!: (o: MakeOutcome) => void;
    actions.make.mockReturnValue(new Promise<MakeOutcome>((r) => (settle = r)));
    const { ui, rooms } = await mountComposer(actions);
    await fireEvent.changeText(screen.getByLabelText("Message the room"), "/make plan");
    await act(async () => fireEvent.press(screen.getByLabelText("Send")));
    await act(async () => ui.unmount());
    expect(actions.make).toHaveBeenCalled();
    await act(async () => settle(agentDraft));
    expect(rooms.actions.appendDraft).toHaveBeenCalledWith("__main__", "@Duet please make a plan", { topic: "make:plan", target: "duet" });
  });
});
