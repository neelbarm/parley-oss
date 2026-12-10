// Ownership: Paste a reply — clipboard read only on tap, text shown for confirmation, posted as the agent only after yes;
// plus the roll-call labels and lights for connected vs ping-only agents.
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { MAX_MESSAGE_CHARS, type AskRollCallCell } from "@parley/core";
import * as Clipboard from "expo-clipboard";
import { Alert, Pressable, Text, type AlertButton } from "react-native";
import { cellLabel, lightFor, PingLine } from "../components/room/RollCall";
import { usePasteReply } from "../room/usePasteReply";
import { makeActions, makeState, Providers } from "./harness";

function Tap() {
  const paste = usePasteReply("dots");
  return (
    <Pressable accessibilityLabel="tap" onPress={() => void paste()}>
      <Text>tap</Text>
    </Pressable>
  );
}

describe("Paste a reply", () => {
  let buttons: AlertButton[] = [];
  let alertSpy: jest.SpyInstance;
  beforeEach(() => {
    buttons = [];
    alertSpy = jest.spyOn(Alert, "alert").mockImplementation((_t, _m, b) => void (buttons = b ?? []));
    (Clipboard.getStringAsync as jest.Mock).mockClear();
  });
  afterEach(() => alertSpy.mockRestore());

  const mount = async (actions = makeActions()) => {
    await render(
      <Providers state={makeState()} actions={actions}>
        <Tap />
        <PingLine handle="dots" />
      </Providers>,
    );
    return actions;
  };

  it("does not touch the clipboard until the owner taps", async () => {
    await mount();
    expect(Clipboard.getStringAsync).not.toHaveBeenCalled();
  });

  it("shows the text for confirmation, then posts it as Dots only on yes", async () => {
    await Clipboard.setStringAsync("  Dots says: 2 TB is plenty.  ");
    const actions = await mount();
    await act(async () => void fireEvent.press(screen.getByLabelText("tap")));
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy.mock.calls[0]![1]).toContain("Dots says: 2 TB is plenty.");
    expect(alertSpy.mock.calls[0]![1]).toContain("pasted by you");
    expect(actions.postAsAgent).not.toHaveBeenCalled();
    await act(async () => buttons.find((b) => b.text === "Post reply")!.onPress!());
    expect(actions.postAsAgent).toHaveBeenCalledWith("dots", "Dots says: 2 TB is plenty.", undefined);
    expect(screen.getByText("Posted, shown as pasted by you.")).toBeTruthy();
  });

  it("a paste from a roll-call's Ping line answers that Ask (askId), not whichever open Ask is newest", async () => {
    await Clipboard.setStringAsync("Dots: keep both.");
    const actions = makeActions();
    await render(
      <Providers state={makeState()} actions={actions}>
        <PingLine handle="dots" askId="ask1" />
      </Providers>,
    );
    await act(async () => void fireEvent.press(screen.getByLabelText("Paste Dots' reply")));
    await act(async () => buttons.find((b) => b.text === "Post reply")!.onPress!());
    expect(actions.postAsAgent).toHaveBeenCalledWith("dots", "Dots: keep both.", { askId: "ask1" });
  });

  it("hidden characters are removed before the confirm and before the post, and the confirm says so", async () => {
    await Clipboard.setStringAsync("Dots says:\u202E keep both.\u0007");
    const actions = await mount();
    await act(async () => void fireEvent.press(screen.getByLabelText("tap")));
    expect(alertSpy.mock.calls[0]![1]).toContain("Hidden characters were removed");
    expect(alertSpy.mock.calls[0]![1]).toContain("Dots says: keep both.");
    expect(alertSpy.mock.calls[0]![1]).not.toContain("\u202E");
    expect(alertSpy.mock.calls[0]![1]).not.toContain("\u0007");
    await act(async () => buttons.find((b) => b.text === "Post reply")!.onPress!());
    expect(actions.postAsAgent).toHaveBeenCalledWith("dots", "Dots says: keep both.", undefined);
  });

  it("posts nothing when the owner cancels, and says so plainly when the clipboard is empty or too long", async () => {
    await Clipboard.setStringAsync("a reply");
    const actions = await mount();
    await act(async () => void fireEvent.press(screen.getByLabelText("tap")));
    await act(async () => buttons.find((b) => b.style === "cancel")!.onPress!());
    expect(actions.postAsAgent).not.toHaveBeenCalled();

    await Clipboard.setStringAsync("   ");
    await act(async () => void fireEvent.press(screen.getByLabelText("tap")));
    expect(screen.getByText("Copy Dots' reply first, then tap Paste a reply.")).toBeTruthy();

    await Clipboard.setStringAsync("x".repeat(MAX_MESSAGE_CHARS + 1));
    await act(async () => void fireEvent.press(screen.getByLabelText("tap")));
    expect(screen.getByText("That reply is too long to post. Trim it and try again.")).toBeTruthy();
    expect(actions.postAsAgent).not.toHaveBeenCalled();
  });

  it("is honest when the post fails", async () => {
    await Clipboard.setStringAsync("a reply");
    const actions = makeActions();
    actions.postAsAgent.mockResolvedValue(false);
    await mount(actions);
    await act(async () => void fireEvent.press(screen.getByLabelText("tap")));
    await act(async () => buttons.find((b) => b.text === "Post reply")!.onPress!());
    expect(screen.getByText("Couldn't post it. Check the connection and try again.")).toBeTruthy();
  });
});

describe("roll-call cells", () => {
  const cell = (status: AskRollCallCell["status"]): AskRollCallCell => ({ handle: "muse", displayName: "Muse", status, answerMessageId: null, answerSeq: status === "answered" ? 11 : null, statusLabel: "x" });
  it("only a non-connected agent gets the ping ring; a connected one that has not answered is waiting", () => {
    expect(lightFor(cell("pending_ping"), "ping")).toBe("ping");
    expect(lightFor(cell("pending_ping"), "connected")).toBe("waiting");
    expect(lightFor(cell("answered"), "ping")).toBe("connected");
    expect(lightFor(cell("thinking"), "connected")).toBe("thinking");
  });
  it("speaks each state without message numbers", () => {
    expect(cellLabel(cell("answered"), "connected")).toBe("Muse: answered");
    expect(cellLabel(cell("pending_ping"), "connected")).toBe("Muse: waiting for its answer");
    expect(cellLabel(cell("pending_ping"), "paste")).toBe("Muse: waiting for a ping");
  });
});
