// Ownership: tests for the pairing screen — busy state always clears, Keychain read errors are visible with Retry.
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PairingScreen } from "./PairingScreen";

describe("PairingScreen", () => {
  it("clears the busy state and shows an error when pairing throws", async () => {
    const user = userEvent.setup();
    const onPair = vi.fn().mockRejectedValue(new Error("boom"));
    render(<PairingScreen onPair={onPair} />);
    await user.type(screen.getByLabelText("Setup code"), "abc");
    const button = screen.getByRole("button", { name: "Pair this Mac" });
    await user.click(button);
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect((screen.getByRole("button", { name: "Pair this Mac" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows the Keychain notice with a Retry that calls back", async () => {
    const user = userEvent.setup();
    const retry = vi.fn();
    render(<PairingScreen onPair={async () => ({ ok: true })} notice="Couldn't read this Mac's Keychain." onRetryKeychain={retry} />);
    expect(screen.getByRole("alert").textContent).toContain("Keychain");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
