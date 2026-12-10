// Ownership: Reduce Motion follows the system setting live, without a restart.
import { act, render } from "@testing-library/react-native";
import { AccessibilityInfo } from "react-native";
import { ThemeProvider, useMotionPrefs } from "../theme/ThemeProvider";

let seen = false;
function Probe() {
  seen = useMotionPrefs().reduceMotion;
  return null;
}

describe("Reduce Motion", () => {
  it("reads the current setting and updates when the system toggles it", async () => {
    let listener: ((v: boolean) => void) | null = null;
    jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
    const remove = jest.fn();
    jest.spyOn(AccessibilityInfo, "addEventListener").mockImplementation(((name: string, cb: (v: boolean) => void) => {
      if (name === "reduceMotionChanged") listener = cb;
      return { remove };
    }) as never);
    await render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    await act(async () => undefined);
    expect(seen).toBe(true);
    await act(async () => listener?.(false));
    expect(seen).toBe(false);
    await act(async () => listener?.(true));
    expect(seen).toBe(true);
    jest.restoreAllMocks();
  });
});
