// Ownership: The sign-in flow hook (review fixes #9-#11): nothing is sent after the owner left, the "finish signing in" step ends
// with the system sheet, and a sign-in on a different host than the server's own asks first even if the server forgot to say so.
import { act, renderHook } from "@testing-library/react-native";
import * as WebBrowser from "expo-web-browser";
import { useSignInFlow } from "../data/connections/useSignInFlow";
import type { ConnectionsBackend, StartSignInResult } from "../data/connections/types";

jest.mock("expo-web-browser", () => ({ openAuthSessionAsync: jest.fn(async () => ({ type: "cancel" })) }));

const open = WebBrowser.openAuthSessionAsync as jest.Mock;
const answer = (p: Partial<StartSignInResult> = {}): StartSignInResult => ({ authorizeUrl: "https://notes.example.com/auth?x=1", expiresAt: 1, signInHost: "notes.example.com", crossOrigin: false, needsConfirmation: false, ...p });
const backendOf = (startSignIn: jest.Mock) => ({ mode: "live", startSignIn }) as unknown as ConnectionsBackend;

beforeEach(() => open.mockClear());

describe("sign-in flow", () => {
  it("started after the screen went away, it sends nothing (no client secret leaves)", async () => {
    const startSignIn = jest.fn(async () => answer());
    const { result, unmount } = await renderHook(() => useSignInFlow(backendOf(startSignIn), false));
    await unmount();
    await act(async () => result.current.start("c1", "https://notes.example.com/mcp", { clientId: "id", clientSecret: "secret" }));
    expect(startSignIn).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("once the system sheet closes, the 'finish signing in' step is over", async () => {
    const startSignIn = jest.fn(async () => answer());
    const settled = jest.fn();
    const { result } = await renderHook(() => useSignInFlow(backendOf(startSignIn), false, settled));
    await act(async () => result.current.start("c1", "https://notes.example.com/mcp", {}));
    expect(open).toHaveBeenCalledTimes(1);
    expect(result.current.step.kind).toBe("idle");
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it("a different sign-in host asks first even when the server says it is not cross-site", async () => {
    const startSignIn = jest.fn(async () => answer({ signInHost: "login.other.example", authorizeUrl: "https://login.other.example/auth" }));
    const { result } = await renderHook(() => useSignInFlow(backendOf(startSignIn), false));
    await act(async () => result.current.start("c1", "https://notes.example.com/mcp", {}));
    expect(result.current.step).toMatchObject({ kind: "confirm", signInHost: "login.other.example", serverHost: "notes.example.com" });
    expect(open).not.toHaveBeenCalled();
    await act(async () => result.current.confirm());
    expect(open).toHaveBeenCalledTimes(1);
  });
});
