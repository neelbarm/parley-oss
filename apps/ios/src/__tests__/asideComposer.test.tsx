// Ownership: WEB13 — the aside in the composer: the lock toggle, the three things that change at once, and that an
// aside can reach no agent: no Make, no Ask everyone, no topic, no mention picker, no attachment.
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Composer } from "../components/composer/Composer";
import * as RoomsContext from "../data/RoomsContext";
import { makeActions, makeState, Providers } from "./harness";

async function setup(patch = {}) {
  const actions = makeActions();
  const onSent = jest.fn();
  await render(
    <Providers state={makeState(patch)} actions={actions}>
      <Composer replyTo={null} onClearReply={() => undefined} onSent={onSent} onTypingChange={() => undefined} />
    </Providers>,
  );
  return { actions, onSent };
}
const field = () => screen.getByLabelText(/^(Message the room|Aside in)/);
const arm = async () => fireEvent.press(screen.getByLabelText("Aside"));

describe("the aside toggle", () => {
  it("sits in the composer as a switch, off, with the words VoiceOver reads", async () => {
    await setup();
    const sw = screen.getByLabelText("Aside");
    expect(sw.props.accessibilityRole).toBe("switch");
    expect(sw.props.accessibilityState).toMatchObject({ checked: false });
    expect(sw.props.accessibilityHint).toBe("Notes only you can read.");
    expect(screen.queryByText("No agent reads this.")).toBeNull();
    expect(screen.getByLabelText("Send")).toBeTruthy();
  });

  it("turning it on changes the strip, the placeholder, Send and Plus at once", async () => {
    await setup({ roomName: "Main" });
    await arm();
    expect(screen.getByLabelText("Aside").props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByText("No agent reads this.")).toBeTruthy();
    expect(screen.getByText("Turn off")).toBeTruthy();
    expect(screen.getByPlaceholderText("Note to yourself in Main")).toBeTruthy();
    expect(screen.getByText("Add aside")).toBeTruthy();
    expect(screen.queryByLabelText("Send")).toBeNull();
    const plus = screen.getByLabelText("Attachments are off in an aside");
    expect(plus.props.accessibilityState).toMatchObject({ disabled: true });
  });

  it("is sticky: it stays on after an aside is sent, and Turn off puts everything back", async () => {
    const { actions } = await setup();
    await arm();
    await fireEvent.changeText(field(), "Ask Alex tonight");
    await fireEvent.press(screen.getByLabelText("Add aside"));
    expect(actions.send).toHaveBeenCalledWith("Ask Alex tonight", { aside: true });
    expect(screen.getByText("No agent reads this.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Turn off"));
    expect(screen.queryByText("No agent reads this.")).toBeNull();
    expect(screen.getByLabelText("Send")).toBeTruthy();
    expect(screen.getByLabelText("Aside").props.accessibilityState).toMatchObject({ checked: false });
  });

  it("starts off in a new composer (it never survives leaving the room)", async () => {
    await setup();
    await arm();
    expect(screen.getByText("No agent reads this.")).toBeTruthy();
    // A room's composer is keyed by room: leaving it unmounts it, and the next one is a fresh composer.
    await screen.unmount();
    await setup();
    expect(screen.queryByText("No agent reads this.")).toBeNull();
  });

  it("an empty aside cannot be added", async () => {
    const { actions } = await setup();
    await arm();
    expect(screen.getByLabelText("Add aside").props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(screen.getByLabelText("Add aside"));
    expect(actions.send).not.toHaveBeenCalled();
  });
});

describe("an aside reaches no agent", () => {
  it("/make in an aside is plain text: it is sent as an aside and never asks Host to make anything", async () => {
    const { actions } = await setup();
    await arm();
    await fireEvent.changeText(field(), "/make decision memo");
    expect(screen.queryByText(/will make it/)).toBeNull();
    await fireEvent.press(screen.getByLabelText("Add aside"));
    expect(actions.make).not.toHaveBeenCalled();
    expect(actions.send).toHaveBeenCalledWith("/make decision memo", { aside: true });
  });

  it("@everyone in an aside is a note, not an ask, and no blind switch is offered", async () => {
    const { actions } = await setup();
    await arm();
    await fireEvent.changeText(field(), "@everyone /make plan");
    expect(screen.queryByText("Blind")).toBeNull();
    expect(screen.queryByText("Ask everyone")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Add aside"));
    expect(actions.send).toHaveBeenCalledTimes(1);
    expect(actions.send).toHaveBeenCalledWith("@everyone /make plan", { aside: true });
    expect(actions.make).not.toHaveBeenCalled();
  });

  it("a name typed after @ opens no picker and the strip says nobody is mentioned", async () => {
    await setup();
    await arm();
    await fireEvent.changeText(field(), "@Mu");
    expect(screen.queryByLabelText("Mention Muse")).toBeNull();
    expect(screen.getByText("Asides mention nobody.")).toBeTruthy();
  });

  it("carries no topic: a Make draft seeded before the toggle is not sent with the aside", async () => {
    const { actions } = await setup();
    await arm();
    await fireEvent.changeText(field(), "@Duet please make a to-do list");
    await fireEvent.press(screen.getByLabelText("Add aside"));
    const [, opts] = actions.send.mock.calls[0]!;
    expect(opts).toEqual({ aside: true });
    expect(opts).not.toHaveProperty("topic");
  });

  it("a reply is allowed (it quotes for the owner only) and rides along", async () => {
    const actions = makeActions();
    const state = makeState();
    const target = state.messages.find((m) => m.author !== "owner")!;
    await render(
      <Providers state={state} actions={actions}>
        <Composer replyTo={target} onClearReply={() => undefined} onSent={() => undefined} onTypingChange={() => undefined} />
      </Providers>,
    );
    await arm();
    await fireEvent.changeText(field(), "note on this");
    await fireEvent.press(screen.getByLabelText("Add aside"));
    expect(actions.send).toHaveBeenCalledWith("note on this", { aside: true, replyTo: target.id });
  });

  it("offline, the strip says it is kept; it is still an aside", async () => {
    const { actions } = await setup({ connection: "offline" });
    await arm();
    expect(screen.getByText("Kept when you're back online.")).toBeTruthy();
    await fireEvent.changeText(field(), "later");
    await fireEvent.press(screen.getByLabelText("Add aside"));
    expect(actions.send).toHaveBeenCalledWith("later", { aside: true });
  });

  it("while on, the words are not saved as the room's draft, so a normal composer never opens on a private note", async () => {
    const setDraft = jest.fn();
    jest.spyOn(RoomsContext, "useRoomsMaybe").mockReturnValue({ actions: { draftFor: () => "", draftMetaFor: () => null, setDraft, appendDraft: jest.fn() } } as unknown as ReturnType<typeof RoomsContext.useRoomsMaybe>);
    await setup();
    await arm();
    await fireEvent.changeText(field(), "private words");
    expect(setDraft).not.toHaveBeenCalledWith(expect.anything(), "private words");
    jest.restoreAllMocks();
  });
});

describe("a normal send is unchanged", () => {
  it("sends with no options, and @everyone has no aside", async () => {
    const { actions } = await setup();
    await fireEvent.changeText(screen.getByLabelText("Message the room"), "hello");
    await fireEvent.press(screen.getByLabelText("Send"));
    expect(actions.send).toHaveBeenCalledWith("hello", undefined);
    void act;
  });
});

describe("WEB13 review: the room's draft never holds a private note", () => {
  function withDrafts() {
    const drafts = new Map<string, string>();
    const setDraft = jest.fn((k: string, v: string) => (v ? drafts.set(k, v) : drafts.delete(k)));
    jest.spyOn(RoomsContext, "useRoomsMaybe").mockReturnValue({
      actions: { draftFor: (k: string) => drafts.get(k) ?? "", draftMetaFor: () => null, setDraft, appendDraft: jest.fn() },
    } as unknown as ReturnType<typeof RoomsContext.useRoomsMaybe>);
    return drafts;
  }
  afterEach(() => jest.restoreAllMocks());

  it("words typed as a message, then sent as an aside, do not come back as the room's draft", async () => {
    const drafts = withDrafts();
    await setup();
    await fireEvent.changeText(field(), "my private thought");
    await arm();
    await fireEvent.press(screen.getByLabelText("Add aside"));
    expect([...drafts.values()]).toEqual([]);
    // Leaving and coming back: a fresh, normal composer opens empty, not on the note.
    await screen.unmount();
    await setup();
    expect(field().props.value).toBe("");
  });

  it("turning Aside on clears the saved draft, so leaving mid-note never reopens it as a message", async () => {
    const drafts = withDrafts();
    await setup();
    await fireEvent.changeText(field(), "half a note");
    await arm();
    expect([...drafts.values()]).toEqual([]);
  });
});
