// Ownership: Sheets are solid surface 1 with no glass.
import { render, screen } from "@testing-library/react-native";
import { Text } from "react-native";
import { Sheet } from "../components/ui/Sheet";
import { THEMES } from "../theme/theme";
import { makeActions, makeState, Providers } from "./harness";

jest.mock("expo-router", () => ({ useRouter: () => ({ canGoBack: () => true, back: jest.fn(), replace: jest.fn() }) }));

describe("Sheet surface", () => {
  it("is solid surface 1, never glass", async () => {
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <Sheet title="Settings">
          <Text>x</Text>
        </Sheet>
      </Providers>,
    );
    const bg = (screen.getByTestId("sheet-root").props as { style: { backgroundColor?: string } }).style.backgroundColor;
    expect([THEMES.dark.c.s1, THEMES.light.c.s1]).toContain(bg);
  });
});
