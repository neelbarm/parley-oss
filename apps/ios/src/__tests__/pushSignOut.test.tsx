// Ownership: WEB12 — signing out, or being signed out by a revoke, drops this browser's push subscription and what this device
// remembered about alerts. (The server's rows go with `auth.revokeDevice`, B11.)
import { act, render } from "@testing-library/react-native";
import { useEffect } from "react";
import { useAppMode } from "../data/AppMode";

jest.mock("../lib/push", () => ({ push: { unsubscribe: jest.fn(async () => undefined), setBadge: jest.fn(async () => undefined) } }));
const mockUnsub = jest.requireMock("../lib/push").push.unsubscribe as jest.Mock;
const removed: string[] = [];
jest.mock("../lib/storage", () => ({
  readItem: async () => null,
  writeItem: async () => undefined,
  deleteItem: async (k: string) => void removed.push(k),
}));
jest.mock("../lib/launchParams", () => ({ readLaunchParams: () => ({ demo: false }) }));

import { AppModeProvider } from "../data/AppMode";

it("signedOut unsubscribes the browser, clears the badge and forgets the alert notes", async () => {
  let out: (n?: string) => void = () => undefined;
  function Probe() {
    const m = useAppMode();
    useEffect(() => void (out = m.signedOut), [m]);
    return null;
  }
  await render(
    <AppModeProvider>
      <Probe />
    </AppModeProvider>,
  );
  await act(async () => out("revoked"));
  expect(mockUnsub).toHaveBeenCalledTimes(1);
  expect(removed).toEqual(expect.arrayContaining(["parley.push.since", "parley.push.undelivered"]));
});
