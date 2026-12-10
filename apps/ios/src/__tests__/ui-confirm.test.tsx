// Ownership: UiProvider — iOS confirms use the native Alert and always resolve; toasts render.
import { act, render, screen } from "@testing-library/react-native";
import { Alert, Text, type AlertButton, type AlertOptions } from "react-native";
import { useUi, type ConfirmOptions } from "../components/ui/UiProvider";
import { makeActions, makeState, Providers } from "./harness";

let ui!: ReturnType<typeof useUi>;
function Grab() {
  ui = useUi();
  return <Text>host</Text>;
}

const OPTS: ConfirmOptions = { title: "Open example.com?", message: "Check it.", detail: "https://example.com/x", confirmLabel: "Open in browser" };

async function mount() {
  await render(
    <Providers state={makeState()} actions={makeActions()}>
      <Grab />
    </Providers>,
  );
}

describe("ui.confirm on iPhone", () => {
  let alertSpy: jest.SpyInstance;
  let buttons: AlertButton[] = [];
  let options: AlertOptions | undefined;
  beforeEach(() => {
    alertSpy = jest.spyOn(Alert, "alert").mockImplementation((_t, _m, b, o) => {
      buttons = b ?? [];
      options = o;
    });
  });
  afterEach(() => alertSpy.mockRestore());

  it("uses Alert.alert with the detail in the message and resolves true on the confirm button", async () => {
    await mount();
    let result: boolean | undefined;
    await act(async () => {
      void ui.confirm(OPTS).then((v) => (result = v));
    });
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy.mock.calls[0]![1]).toContain("https://example.com/x");
    await act(async () => buttons.find((b) => b.text === "Open in browser")!.onPress!());
    expect(result).toBe(true);
  });

  it("resolves false on Cancel and on dismiss", async () => {
    await mount();
    const results: boolean[] = [];
    await act(async () => {
      void ui.confirm(OPTS).then((v) => results.push(v));
    });
    await act(async () => buttons.find((b) => b.style === "cancel")!.onPress!());
    await act(async () => {
      void ui.confirm({ ...OPTS, destructive: true }).then((v) => results.push(v));
    });
    expect(buttons.find((b) => b.text === "Open in browser")!.style).toBe("default"); // never red (DESIGN-V4 §4.3)
    await act(async () => options!.onDismiss!());
    expect(results).toEqual([false, false]);
  });

  it("shows a toast", async () => {
    await mount();
    await act(async () => ui.toast("Copied"));
    expect(screen.getByText("Copied")).toBeTruthy();
  });
});
