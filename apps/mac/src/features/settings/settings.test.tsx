// Ownership: tests for destructive/key-replacing confirms, error toasts, setup-screen secrecy, Done, Instinct link, sign-out.
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { uiActions } from "../../app/uiStore";
import { renderInRoom } from "../../test/renderRoom";
import { AgentSetup } from "./InviteAgents";
import { SettingsSheet } from "./Settings";

const toasts = vi.hoisted(() => ({ error: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => {
  const toast = Object.assign((m: string) => toasts.message(m), { error: toasts.error });
  return { toast, Toaster: () => null };
});
const opened = vi.hoisted(() => vi.fn());
vi.mock("../../platform/openLink", () => ({ openOrToast: opened }));

const writeText = vi.fn(async (_text: string) => undefined);
/** user-event installs its own clipboard stub in `setup()`, so ours goes in afterwards. */
function newUser() {
  const user = userEvent.setup();
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true, writable: true });
  return user;
}
afterEach(() => {
  toasts.error.mockReset();
  toasts.message.mockReset();
  writeText.mockClear();
  opened.mockReset();
  uiActions.closeSettings();
});

describe("Copy setup", () => {
  it("confirms before replacing a connected agent's key, with Cancel focused", async () => {
    const user = newUser();
    const { backend } = renderInRoom(<AgentSetup handle="duet" onDone={() => undefined} />);
    const create = vi.spyOn(backend, "createToken");
    await user.click(screen.getByRole("button", { name: /Copy setup/ }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Duet is connected. Replace its key? Duet will need the new setup.")).toBeTruthy();
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(create).not.toHaveBeenCalled(); // nothing revoked yet
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(create).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });

  it("replaces the key after confirming, shows 'Copied' and never shows the token", async () => {
    const user = newUser();
    const { backend, container } = renderInRoom(<AgentSetup handle="duet" onDone={() => undefined} />);
    const create = vi.spyOn(backend, "createToken");
    await user.click(screen.getByRole("button", { name: /Copy setup/ }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Replace key" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    await screen.findByText(/Copied/);
    expect(writeText).toHaveBeenCalledTimes(1);
    const copied = writeText.mock.calls[0]?.[0] ?? "";
    expect(copied).toContain("Authorization: Bearer");
    expect(container.textContent).not.toContain("parley_tok_DEMO");
    expect(document.body.textContent).not.toContain("parley_tok_DEMO");
  });

  it("falls back to a one-time reveal only when the clipboard write fails", async () => {
    const user = newUser();
    writeText.mockRejectedValueOnce(new Error("denied"));
    const { backend } = renderInRoom(<AgentSetup handle="duet" onDone={() => undefined} />);
    vi.spyOn(backend, "createToken");
    await user.click(screen.getByRole("button", { name: /Copy setup/ }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Replace key" }));
    await screen.findByText(/Shown once/);
    expect(document.querySelector(".setup-text")?.textContent).toContain("Authorization: Bearer");
    expect(screen.queryByText(/Copied/)).toBeNull();
  });

  it("has a single Done button that returns", async () => {
    const user = newUser();
    const onDone = vi.fn();
    renderInRoom(<AgentSetup handle="muse" onDone={onDone} />);
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("gives Instinct an 'Open Messages' button that opens sms: with no number", async () => {
    const user = newUser();
    renderInRoom(<AgentSetup handle="instinct" onDone={() => undefined} />);
    await user.click(screen.getByRole("button", { name: /Open Messages/ }));
    expect(opened).toHaveBeenCalledWith("sms:");
  });
});

describe("Revoke / sign out", () => {
  it("confirms a token revoke and toasts an error when it fails (no silent failure)", async () => {
    const user = newUser();
    const { backend } = renderInRoom(<SettingsSheet />);
    const revoke = vi.spyOn(backend, "revokeToken").mockRejectedValue(new Error("Server said no"));
    act(() => uiActions.openSettings("devices"));
    const buttons = await screen.findAllByRole("button", { name: "Revoke" });
    await user.click(buttons[0]!);
    const dialog = await screen.findByRole("alertdialog");
    expect(revoke).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith("Server said no"));
    expect(revoke).toHaveBeenCalledTimes(1);
  });

  it("cancelling a device sign-out revokes nothing", async () => {
    const user = newUser();
    const { backend } = renderInRoom(<SettingsSheet />);
    const revoke = vi.spyOn(backend, "revokeDevice");
    act(() => uiActions.openSettings("devices"));
    const signOuts = await screen.findAllByRole("button", { name: "Sign out" });
    await user.click(signOuts[0]!);
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }));
    expect(revoke).not.toHaveBeenCalled();
  });

  it("confirms a device sign-out and toasts when it fails", async () => {
    const user = newUser();
    const { backend } = renderInRoom(<SettingsSheet />);
    vi.spyOn(backend, "revokeDevice").mockRejectedValue(new Error("Offline"));
    act(() => uiActions.openSettings("devices"));
    await user.click((await screen.findAllByRole("button", { name: "Sign out" }))[0]!);
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith("Offline"));
  });

  it("offers 'Sign out of this Mac' in a live room: confirm, then revokes this device and ends the session", async () => {
    const user = newUser();
    const { backend } = renderInRoom(<SettingsSheet />);
    Object.defineProperty(backend, "mode", { value: "live" });
    const signOut = vi.spyOn(backend, "signOut").mockResolvedValue(undefined);
    act(() => uiActions.openSettings("devices"));
    await user.click(await screen.findByRole("button", { name: /Sign out of this Mac/ }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("new setup code");
    expect(signOut).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
  });

  it("hides 'Sign out of this Mac' in the demo room", async () => {
    renderInRoom(<SettingsSheet />);
    act(() => uiActions.openSettings("devices"));
    await screen.findAllByRole("button", { name: "Revoke" });
    expect(screen.queryByRole("button", { name: /Sign out of this Mac/ })).toBeNull();
  });
});
