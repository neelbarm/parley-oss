// Ownership: iPhone AppMenu — accessibility label reaches the trigger and a quick tap fires the open haptic.
import { fireEvent, render, screen } from "@testing-library/react-native";
import { Text, View } from "react-native";
import { AppMenu } from "../components/ui/AppMenu.ios";

jest.mock("@expo/ui/community/menu", () => ({
  MenuView: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock("expo-symbols", () => ({}));

const items = [{ id: "a", title: "A" }];
const evt = (x: number, y: number) => ({ nativeEvent: { pageX: x, pageY: y } });

describe("AppMenu (iPhone)", () => {
  it("passes accessibilityLabel through to the trigger", async () => {
    await render(
      <AppMenu items={items} onSelect={() => undefined} accessibilityLabel="Artifact actions">
        <Text>⋯</Text>
      </AppMenu>,
    );
    expect(screen.getByLabelText("Artifact actions")).toBeTruthy();
  });

  it("fires onOpen for a quick tap, not for a drag or a long-press menu", async () => {
    const onOpen = jest.fn();
    await render(
      <View testID="host">
        <AppMenu items={items} onSelect={() => undefined} onOpen={onOpen}>
          <View testID="trigger" />
        </AppMenu>
      </View>,
    );
    const trigger = screen.getByTestId("trigger");
    await fireEvent(trigger, "touchStart", evt(10, 10));
    await fireEvent(trigger, "touchEnd", evt(12, 11));
    expect(onOpen).toHaveBeenCalledTimes(1);
    await fireEvent(trigger, "touchStart", evt(10, 10));
    await fireEvent(trigger, "touchEnd", evt(10, 80));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("does not wrap or tap-haptic long-press menus", async () => {
    const onOpen = jest.fn();
    await render(
      <AppMenu items={items} onSelect={() => undefined} onOpen={onOpen} longPress>
        <View testID="bubble" />
      </AppMenu>,
    );
    await fireEvent(screen.getByTestId("bubble"), "touchStart", evt(1, 1));
    await fireEvent(screen.getByTestId("bubble"), "touchEnd", evt(1, 1));
    expect(onOpen).not.toHaveBeenCalled();
  });
});
