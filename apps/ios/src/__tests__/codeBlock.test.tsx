// Ownership: Code block accessibility — VoiceOver reads the code itself, and the Copy action confirms with a toast.
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import * as Clipboard from "expo-clipboard";
import { CodeBlock } from "../components/markdown/CodeBlock";
import { makeActions, makeState, Providers } from "./harness";

describe("CodeBlock", () => {
  it("puts the code in its accessibility label, and the Copy action copies and toasts", async () => {
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <CodeBlock code={"echo hi"} info="sh" />
      </Providers>,
    );
    const block = screen.getByLabelText("Code, sh. echo hi");
    await act(async () => fireEvent(block, "accessibilityAction", { nativeEvent: { actionName: "copy" } }));
    expect(await Clipboard.getStringAsync()).toBe("echo hi");
    expect(screen.getByText("Code copied")).toBeTruthy();
  });
});
