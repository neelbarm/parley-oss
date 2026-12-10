// Ownership: Untrusted text in a task's thread: an agent's markup is handed to the markdown view with its HTML neutralised, and a link it
// carries opens only behind the confirm that names the full address. (Split from tasksUi: it replaces the native markdown view.)
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";
import { buildDemoRoom } from "../data/demoFixtures";
import { createDemoTasks } from "../data/tasks/demo";
import { TasksScope } from "../data/tasks/TasksContext";
import { TaskScreen } from "../screens/TaskScreen";
import { makeActions, makeState, Providers } from "./harness";

type Captured = { markdown: string; onLinkPress: (e: { url: string }) => void };
const captured: Captured[] = [];
jest.mock("react-native-enriched-markdown", () => ({
  EnrichedMarkdownText: (props: Captured) => {
    captured.push(props);
    return null;
  },
}));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), canGoBack: () => true, back: jest.fn(), replace: jest.fn() }) }));
jest.mock("../components/RequireRoom", () => ({ RequireRoom: ({ children }: { children: unknown }) => children }));
const mockOpenExternal = jest.fn<Promise<void>, [string]>(async () => undefined);
jest.mock("../lib/openExternal", () => ({ openExternal: (u: string) => mockOpenExternal(u) }));

const seed = buildDemoRoom(Date.parse("2026-12-09T09:00:00"));

describe("an agent's words in a task", () => {
  it("reach the markdown view with their HTML neutralised, and a link opens only after the confirm that shows its address", async () => {
    captured.length = 0;
    const b = createDemoTasks({ now: Date.now(), seed: "stalled" });
    let id = "";
    b.watchList(null, (l) => (id = l[0]!.id))();
    await b.paste(id, "dots", "<script>alert(1)</script> **bold** see [here](https://evil.example/x)", "p");
    await render(
      <Providers state={makeState({ artifacts: Object.fromEntries(seed.artifacts.map((a) => [a.summary.id, a.summary])), roomId: "demo-main" })} actions={makeActions()}>
        <TasksScope backend={b}>
          <TaskScreen id={id} />
        </TasksScope>
      </Providers>,
    );
    await fireEvent.press(screen.getByLabelText("Thread"));
    const mine = captured.find((c) => c.markdown.includes("bold"));
    expect(mine).toBeTruthy();
    expect([...mine!.markdown.matchAll(/(\\*)</g)].every((m) => m[1]!.length % 2 === 1)).toBe(true);
    expect(mine!.markdown).toContain("alert(1)");
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    mine!.onLinkPress({ url: "https://evil.example/x" });
    await waitFor(() => expect(alert).toHaveBeenCalled());
    expect(alert.mock.calls[0]![0]).toBe("Open evil.example?");
    expect(String(alert.mock.calls[0]![1])).toContain("https://evil.example/x");
    expect(mockOpenExternal).not.toHaveBeenCalled();
    const buttons = alert.mock.calls[0]![2]!;
    buttons.find((x) => x.style !== "cancel")!.onPress!();
    await waitFor(() => expect(mockOpenExternal).toHaveBeenCalledWith("https://evil.example/x"));
    alert.mockRestore();
  });
});
