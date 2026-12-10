// Ownership: Composer behaviour — send gating, send + clear + haptic, mention picker completion, reply, slash hint.
import { fireEvent, render, screen } from "@testing-library/react-native";
import * as Haptics from "expo-haptics";
import { Composer, plusMenuItems } from "../components/composer/Composer";
import { makeActions, makeState, Providers } from "./harness";

async function setup(patch = {}) {
  const actions = makeActions();
  const onSent = jest.fn();
  const onClearReply = jest.fn();
  const utils = await render(
    <Providers state={makeState(patch)} actions={actions}>
      <Composer replyTo={null} onClearReply={onClearReply} onSent={onSent} onTypingChange={() => undefined} />
    </Providers>,
  );
  return { actions, onSent, utils };
}

describe("Composer", () => {
  it("keeps Send disabled for blank text and sends trimmed text with a light haptic", async () => {
    const { actions, onSent } = await setup();
    const send = screen.getByLabelText("Send");
    expect(send.props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.changeText(screen.getByLabelText("Message the room"), "  hello room  ");
    await fireEvent.press(screen.getByLabelText("Send"));
    expect(actions.send).toHaveBeenCalledWith("hello room", undefined);
    expect(onSent).toHaveBeenCalled();
    expect(Haptics.impactAsync).toHaveBeenCalled();
    expect(screen.getByLabelText("Message the room").props.value).toBe("");
  });

  it("opens the mention picker on @ and completes the handle", async () => {
    await setup();
    const input = screen.getByLabelText("Message the room");
    await fireEvent.changeText(input, "ask @mu");
    expect(screen.getByLabelText("Mention Muse")).toBeTruthy();
    expect(screen.queryByLabelText("Mention Duet")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Mention Muse"));
    expect(screen.getByLabelText("Message the room").props.value).toBe("ask @Muse ");
  });

  it("marks Ping-only agents honestly in the picker", async () => {
    await setup();
    await fireEvent.changeText(screen.getByLabelText("Message the room"), "@do");
    expect(screen.getByLabelText("Mention Dots, Ping only")).toBeTruthy();
  });

  it("explains /make before sending", async () => {
    await setup();
    await fireEvent.changeText(screen.getByLabelText("Message the room"), "/make decision memo");
    expect(screen.getByText("Decision memo. Host will make it.")).toBeTruthy();
  });

  it("gives the Blind switch a 44-point row target and makes the label toggle it", async () => {
    await setup();
    await fireEvent.changeText(screen.getByLabelText("Message the room"), "@everyone");
    const row = screen.getByTestId("blind-toggle-row");
    const rowStyle = Array.isArray(row.props.style) ? Object.assign({}, ...row.props.style) : row.props.style;
    expect(rowStyle.minHeight).toBeGreaterThanOrEqual(44);
    expect(screen.getByLabelText("Blind").props.accessibilityState).toMatchObject({ checked: false });
    await fireEvent.press(screen.getByText("Blind"));
    expect(screen.getByLabelText("Blind").props.accessibilityState).toMatchObject({ checked: true });
  });

  it("exposes Blind with switch accessibility semantics and checked state", async () => {
    await setup();
    await fireEvent.changeText(screen.getByLabelText("Message the room"), "@everyone");
    const blind = screen.getByLabelText("Blind");
    expect(blind.props.accessibilityRole).toBe("switch");
    expect(blind.props.accessibilityState).toMatchObject({ checked: false });
    await fireEvent.press(blind);
    expect(screen.getByLabelText("Blind").props.accessibilityState).toMatchObject({ checked: true });
  });

  it("the + menu offers Ping and Paste a reply for agents that can't hear the room, plus Add a file or photo", () => {
    const items = plusMenuItems([
      { handle: "duet", mode: "connected" },
      { handle: "dots", mode: "ping" },
      { handle: "host", mode: "connected" },
    ]);
    const titles = items.map((i) => i.title);
    expect(titles).toContain("Ping Dots…");
    expect(titles).toContain("Paste Dots' reply…");
    expect(titles).not.toContain("Paste Duet's reply…");
    expect(titles).toContain("Add a file or photo…");
    expect(items.find((i) => i.id === "add")!.children!.map((c) => c.title)).toEqual(["Photo library", "Files"]);
  });
});
