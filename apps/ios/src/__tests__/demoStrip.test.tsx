// Ownership: Demo mode is unmistakable (B10 UI review, HANDOFF backlog 2026-12-09: the owner accepted two results in demo data without knowing it).
// Every screen in the demo carries Parley's own strip, "Demo — nothing here reaches your agents.", with "Pair this device"; a paired session never
// shows it. The strip is mounted for every route (sheets too) through the root Stack's `screenLayout`.
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { StyleSheet, Text } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { DemoFrame, DEMO_STRIP_TEXT, demoScreenLayout } from "../components/DemoStrip";
import { UiProvider } from "../components/ui/UiProvider";
import { AppModeProvider, useAppMode } from "../data/AppMode";
import { readSession } from "../data/session";
import { readLaunchParams } from "../lib/launchParams";
import { readItem } from "../lib/storage";
import { ThemeProvider } from "../theme/ThemeProvider";

const mockReplace = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ replace: mockReplace, push: jest.fn(), back: jest.fn(), canGoBack: () => false }) }));
jest.mock("../lib/storage", () => ({ readItem: jest.fn(async () => null), writeItem: jest.fn(async () => undefined), deleteItem: jest.fn(async () => undefined) }));
jest.mock("../lib/launchParams", () => ({ readLaunchParams: jest.fn(() => ({ demo: false, theme: null, demoState: null, room: null, fontScale: null })) }));
jest.mock("../data/session", () => ({
  CONVEX_URL: "https://example.convex.cloud",
  CONVEX_SITE_URL: "",
  readSession: jest.fn(async () => null),
  writeSession: jest.fn(async () => undefined),
  clearSession: jest.fn(async () => undefined),
}));
jest.mock("../data/convexApi", () => ({ api: {}, getConvexClient: () => null }));

const METRICS = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };
const SESSION = { sessionToken: "t", deviceId: "d" };

let mode = "";
function Screen() {
  const insets = useSafeAreaInsets();
  mode = useAppMode().mode.kind;
  return <Text testID="screen">{`top ${insets.top}`}</Text>;
}

async function draw(frame: (children: React.ReactNode) => React.ReactNode = (c) => <DemoFrame>{c}</DemoFrame>) {
  await render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider>
        <UiProvider>
          <AppModeProvider>{frame(<Screen />)}</AppModeProvider>
        </UiProvider>
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  await act(async () => undefined);
}

beforeEach(() => {
  mockReplace.mockClear();
  (readItem as jest.Mock).mockImplementation(async () => null);
  (readSession as jest.Mock).mockImplementation(async () => null);
  (readLaunchParams as jest.Mock).mockImplementation(() => ({ demo: false, theme: null, demoState: null, room: null, fontScale: null }));
});

describe("the demo strip", () => {
  it("demo (the stored flag, no paired session): every screen carries the strip in plain words, with Pair this device", async () => {
    (readItem as jest.Mock).mockImplementation(async (k: string) => (k === "parley.demo" ? "1" : null));
    await draw();
    expect(mode).toBe("demo");
    expect(screen.getByTestId("demo-strip")).toBeTruthy();
    expect(screen.getByText(DEMO_STRIP_TEXT)).toBeTruthy();
    expect(DEMO_STRIP_TEXT).toBe("Demo — nothing here reaches your agents.");
    expect(screen.getByLabelText("Pair this device")).toBeTruthy();
    expect(screen.getByTestId("screen")).toBeTruthy();
  });

  it("the strip takes the top inset, so the screen under it does not pad for the status bar twice", async () => {
    (readItem as jest.Mock).mockImplementation(async (k: string) => (k === "parley.demo" ? "1" : null));
    await draw();
    expect(screen.getByTestId("screen").props.children).toBe("top 0");
  });

  it("inside an iPhone form sheet it does not pad for a status bar the sheet is not under", async () => {
    (readItem as jest.Mock).mockImplementation(async (k: string) => (k === "parley.demo" ? "1" : null));
    await draw((c) => demoScreenLayout({ children: c, options: { presentation: "formSheet" } }));
    expect(StyleSheet.flatten(screen.getByTestId("demo-strip").props.style).paddingTop).toBe(8);
    await draw((c) => demoScreenLayout({ children: c, options: {} }));
    expect(StyleSheet.flatten(screen.getByTestId("demo-strip").props.style).paddingTop).toBe(47);
  });

  it("a paired session never shows it, and the screen keeps its own inset", async () => {
    (readSession as jest.Mock).mockImplementation(async () => SESSION);
    await draw();
    expect(mode).toBe("live");
    expect(screen.queryByTestId("demo-strip")).toBeNull();
    expect(screen.queryByText(DEMO_STRIP_TEXT)).toBeNull();
    expect(screen.getByTestId("screen").props.children).toBe("top 47");
  });

  it("Pair this device leaves the demo for pairing when this device has no session", async () => {
    (readItem as jest.Mock).mockImplementation(async (k: string) => (k === "parley.demo" ? "1" : null));
    await draw();
    await act(async () => fireEvent.press(screen.getByLabelText("Pair this device")));
    await act(async () => undefined);
    expect(mode).toBe("pair");
    expect(mockReplace).toHaveBeenCalledWith("/pair");
    expect(screen.queryByTestId("demo-strip")).toBeNull();
  });

  it("a demo forced by the preview URL over a paired session goes back to that session, not to pairing", async () => {
    (readLaunchParams as jest.Mock).mockImplementation(() => ({ demo: true, theme: null, demoState: "b10", room: null, fontScale: null }));
    (readSession as jest.Mock).mockImplementation(async () => SESSION);
    await draw();
    expect(mode).toBe("demo");
    await act(async () => fireEvent.press(screen.getByLabelText("Pair this device")));
    await act(async () => undefined);
    expect(mode).toBe("live");
    expect(mockReplace).toHaveBeenCalledWith("/");
    expect(screen.queryByTestId("demo-strip")).toBeNull();
  });

  it("is mounted for every route, sheets included, through the root Stack's screenLayout", () => {
    const src = readFileSync(join(__dirname, "..", "..", "app", "_layout.tsx"), "utf8");
    expect(src).toMatch(/<Stack[^>]*screenLayout=\{demoScreenLayout\}/);
    expect(src).toMatch(/import \{[^}]*demoScreenLayout[^}]*\} from "\.\.\/src\/components\/DemoStrip"/);
  });
});
