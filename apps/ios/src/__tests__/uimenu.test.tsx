// Ownership: UiProvider menu — items stay reachable by VoiceOver (backdrop is a sibling, not an ancestor) and a selection runs
// once, after the Modal has dismissed, so a screen it pushes is not dropped.
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Text } from "react-native";
import { useUi } from "../components/ui/UiProvider";
import { makeActions, makeState, Providers } from "./harness";

let ui!: ReturnType<typeof useUi>;
function Grab() {
  ui = useUi();
  return <Text>host</Text>;
}

describe("UiProvider menu", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("does not wrap the menu in the Close backdrop, and runs onSelect once after dismiss", async () => {
    const onSelect = jest.fn();
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <Grab />
      </Providers>,
    );
    await act(async () => ui.openMenu({ items: [{ id: "invite", title: "Invite an agent" }], anchor: { x: 10, y: 700, width: 44, height: 44 }, onSelect, placement: "above-left" }));
    const backdrop = screen.getByLabelText("Close menu");
    const row = screen.getByLabelText("Invite an agent");
    expect(backdrop.props.accessible).not.toBe(false);
    // The row is not inside the backdrop: pressing the backdrop must not be able to swallow it for accessibility.
    expect(backdrop.children.length).toBe(0);
    await fireEvent.press(row);
    expect(onSelect).not.toHaveBeenCalled();
    await act(async () => jest.advanceTimersByTime(200));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith("invite");
    await act(async () => jest.advanceTimersByTime(500));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});
