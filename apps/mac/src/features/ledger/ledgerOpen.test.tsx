// Ownership: B10 review — the ledger stays the ledger page however it was opened. Its own file, because `rememberLedger` keeps a
// module-level set that the other ledger tests fill through room settings.
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ui, uiActions } from "../../app/uiStore";
import type { DemoBackend } from "../../data/demo/demoBackend";
import { renderInRoom } from "../../test/renderRoom";
import { AppShell } from "../shell/AppShell";

vi.mock("sonner", () => {
  const toast = Object.assign(() => undefined, { error: () => undefined });
  return { toast, Toaster: () => null };
});
afterEach(() => ui.update((s) => ({ ...s, openArtifactId: null })));

describe("the ledger opened from anywhere but room settings", () => {
  it("is still the ledger page, with its switch, after the owner turns it off", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<AppShell />, "full");
    const id = (backend as DemoBackend).objects.ledgerOf("room-main")!;
    act(() => uiActions.openArtifact(id));
    await screen.findByTestId("ledger-page");
    await user.click(screen.getByRole("switch", { name: "Agents read the ledger" }));
    expect(await screen.findByText(/Off\. The rows stay here for you\./)).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("ledger-page")).toBeTruthy());
    expect(screen.getByRole("switch", { name: "Agents read the ledger" })).toBeTruthy();
  });
});
