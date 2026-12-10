// Ownership: Settings — Host's real spend today as "$1.42 of $2.00 today" in tabular sans over a plain meter (not Doto);
// the night switch keeps a visible thumb.
import { render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import SettingsRoute from "../../app/settings";
import { budgetLine, formatCents } from "../lib/format";
import { makeActions, makeState, Providers } from "./harness";

jest.mock("../components/RequireRoom", () => ({ RequireRoom: ({ children }: { children: unknown }) => children }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), canGoBack: () => true, back: jest.fn(), replace: jest.fn() }) }));

describe("budget line", () => {
  it("formats cents and the share of the cap", () => {
    expect(formatCents(142)).toBe("$1.42");
    expect(formatCents(0)).toBe("$0.00");
    expect(budgetLine(142, 200)).toEqual({ text: "$1.42 of $2.00 today", share: 0.71 });
    expect(budgetLine(500, 200).share).toBe(1);
    expect(budgetLine(10, 0).share).toBe(0);
  });
});

describe("Settings budget row", () => {
  it("shows the real spend in tabular sans, not Doto, with a meter filled to the share", async () => {
    await render(
      <Providers state={makeState({ hostSpend: { spentCents: 142, reservedCents: 0, capCents: 200 } })} actions={makeActions()}>
        <SettingsRoute />
      </Providers>,
    );
    const line = screen.getByTestId("host-budget");
    expect(line.props.children).toBe("$1.42 of $2.00 today");
    const style = StyleSheet.flatten(line.props.style);
    expect(style.fontVariant).toContain("tabular-nums");
    expect(String(style.fontFamily)).toMatch(/^Inter_/);
    expect(StyleSheet.flatten(screen.getByTestId("host-budget-fill").props.style).width).toBe("71%");
  });

  it("shows no budget row until the spend is known", async () => {
    await render(
      <Providers state={makeState({ hostSpend: null })} actions={makeActions()}>
        <SettingsRoute />
      </Providers>,
    );
    expect(screen.queryByTestId("host-budget")).toBeNull();
  });
});
