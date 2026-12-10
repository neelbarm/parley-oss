// Ownership: Settings → Alerts (MAC11): the groups and their words, quiet hours through the port, the previews
// switch, the badge sentence, and that a refusal puts the old value back in the server's words.
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { uiActions, ui } from "../../app/uiStore";
import { renderInRoom } from "../../test/renderRoom";
import { AlertsSection, minutesLabel } from "./AlertsSection";
import { SettingsSheet } from "./Settings";

const toasts = vi.hoisted(() => ({ error: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => {
  const toast = Object.assign((m: string) => toasts.message(m), { error: toasts.error });
  return { toast, Toaster: () => null };
});

afterEach(() => {
  toasts.error.mockReset();
  toasts.message.mockReset();
  uiActions.closeSettings();
  uiActions.setAlertPrefs({ previews: false, quietHours: null });
});

describe("Settings → Alerts", () => {
  it("is a row in the nav between Connections and Labs, and Appearance no longer holds the previews switch", async () => {
    const user = userEvent.setup();
    renderInRoom(<SettingsSheet />);
    act(() => uiActions.openSettings("appearance"));
    const nav = await screen.findByRole("navigation", { name: "Settings sections" });
    const labels = within(nav).getAllByRole("button").map((b) => b.textContent);
    expect(labels.indexOf("Alerts")).toBe(labels.indexOf("Connections") + 1);
    expect(labels.indexOf("Labs")).toBe(labels.indexOf("Alerts") + 1);
    expect(screen.queryByRole("switch", { name: "Show message previews" })).toBeNull();
    await user.click(within(nav).getByRole("button", { name: "Alerts" }));
    expect(await screen.findByRole("switch", { name: "Show message previews" })).toBeTruthy();
  });

  it("shows the groups in D3's order with D3's words", async () => {
    renderInRoom(<AlertsSection />);
    await screen.findByText("Quiet hours", { selector: "h3" });
    const headings = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual(["This Mac", "Quiet hours", "On the lock screen", "What alerts", "Dock badge"]);
    expect(screen.getByText("Banners and sounds")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Quiet hours" }).getAttribute("aria-checked")).toBe("true");
    expect((screen.getByRole("combobox", { name: "Quiet hours start" }) as HTMLSelectElement).selectedOptions[0]!.textContent).toBe("10:00 PM");
    expect((screen.getByRole("combobox", { name: "Quiet hours end" }) as HTMLSelectElement).selectedOptions[0]!.textContent).toBe("7:00 AM");
    expect(screen.getByRole("switch", { name: "Show message previews" }).getAttribute("aria-checked")).toBe("false");
    for (const [label, value] of [
      ["An agent mentions you, answers you or asks you something", "Alert"],
      ["Something new in Needs you", "Alert"],
      ["A to-do with a time", "15 minutes before"],
      ["The rundown", "Once, no sound"],
      ["Other agent messages", "One per room"],
    ] as const) {
      const row = screen.getByText(label).closest(".set-row") as HTMLElement;
      expect(within(row).getByText(value)).toBeTruthy();
    }
    expect(screen.getByText(/^Never: desk posts, anything from Jobs, changes on maps, boards and lists, suggested edits, and your own asides\.$/)).toBeTruthy();
  });

  it("says held alerts arrive when quiet hours end (not that they are dropped)", async () => {
    renderInRoom(<AlertsSection />);
    const fine = await screen.findByText(/^New York time\./);
    expect(fine.textContent).toContain("held");
    expect(fine.textContent).toContain("when they end");
    expect(fine.textContent).toContain("A to-do you timed yourself still alerts");
    expect(fine.textContent).not.toMatch(/nothing held is sent later/i);
  });

  it("spells out the badge sum in words", async () => {
    renderInRoom(<AlertsSection />);
    expect(await screen.findByText(/^Needs you plus what is due today\. Now 3: 2 need you, 1 is due today\. Unread messages do not count\.$/)).toBeTruthy();
  });

  it("the previews switch goes through push.setPreviews and the app follows the answer", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<AlertsSection />);
    const spy = vi.spyOn(backend.alerts!, "setPreviews");
    await user.click(await screen.findByRole("switch", { name: "Show message previews" }));
    expect(spy).toHaveBeenCalledWith(true);
    await waitFor(() => expect(ui.get().alertPrefs.previews).toBe(true));
    expect(screen.getByRole("switch", { name: "Show message previews" }).getAttribute("aria-checked")).toBe("true");
  });

  it("changing a well sends both minutes; the switch off sends equal minutes; on restores the owner's last hours", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<AlertsSection />);
    const spy = vi.spyOn(backend.alerts!, "setQuietHours");
    await user.selectOptions(await screen.findByRole("combobox", { name: "Quiet hours start" }), minutesLabel(23 * 60));
    expect(spy).toHaveBeenLastCalledWith({ startMin: 23 * 60, endMin: 7 * 60 });
    await user.click(screen.getByRole("switch", { name: "Quiet hours" }));
    const off = spy.mock.calls.at(-1)![0]!;
    expect(off.startMin).toBe(off.endMin);
    await waitFor(() => expect(screen.getByRole("switch", { name: "Quiet hours" }).getAttribute("aria-checked")).toBe("false"));
    expect((screen.getByRole("combobox", { name: "Quiet hours start" }) as HTMLSelectElement).disabled).toBe(true);
    await user.click(screen.getByRole("switch", { name: "Quiet hours" }));
    expect(spy).toHaveBeenLastCalledWith({ startMin: 23 * 60, endMin: 7 * 60 });
  });

  it("turning quiet hours back on with the default restores the default (null)", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<AlertsSection />);
    const spy = vi.spyOn(backend.alerts!, "setQuietHours");
    await user.click(await screen.findByRole("switch", { name: "Quiet hours" }));
    await user.click(screen.getByRole("switch", { name: "Quiet hours" }));
    expect(spy).toHaveBeenLastCalledWith(null);
  });

  it("a refused change says why in the server's words and keeps the old value", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<AlertsSection />);
    vi.spyOn(backend.alerts!, "setQuietHours").mockRejectedValue(new Error("Quiet hours are whole minutes from 0 to 1439."));
    await user.selectOptions(await screen.findByRole("combobox", { name: "Quiet hours start" }), minutesLabel(60));
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith("Quiet hours are whole minutes from 0 to 1439."));
    expect((screen.getByRole("combobox", { name: "Quiet hours start" }) as HTMLSelectElement).selectedOptions[0]!.textContent).toBe("10:00 PM");
  });

  it("the Dock count switch is this Mac's own and starts on", async () => {
    const user = userEvent.setup();
    renderInRoom(<AlertsSection />);
    const sw = await screen.findByRole("switch", { name: "Count on the Dock icon" });
    expect(sw.getAttribute("aria-checked")).toBe("true");
    await user.click(sw);
    expect(ui.get().alertPrefs.dockBadge).toBe(false);
    await user.click(screen.getByRole("switch", { name: "Count on the Dock icon" }));
  });

  it("minutesLabel reads the New York minute as a 12-hour clock", () => {
    expect(minutesLabel(22 * 60)).toBe("10:00 PM");
    expect(minutesLabel(7 * 60)).toBe("7:00 AM");
    expect(minutesLabel(0)).toBe("12:00 AM");
    expect(minutesLabel(12 * 60 + 30)).toBe("12:30 PM");
  });

  it("each switch reads its fine print as its hint (D3 14.3: label, state, then the fine print)", async () => {
    renderInRoom(<AlertsSection />);
    const hint = (name: string) => {
      const ids = (screen.getByRole("switch", { name }).getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean);
      return ids.map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
    };
    await screen.findByRole("switch", { name: "Show message previews" });
    expect(hint("Show message previews")).toMatch(/^Off: an alert says only who wrote and where\./);
    expect(hint("Quiet hours")).toMatch(/^New York time\. Nothing alerts between these times\./);
    expect(hint("Count on the Dock icon")).toMatch(/^Needs you plus what is due today\./);
  });

  it("reads macOS permission again when the owner comes back to the window (after turning banners on in System Settings)", async () => {
    const g = globalThis as unknown as { Notification?: { permission: string } };
    const before = g.Notification;
    g.Notification = { permission: "default" };
    try {
      renderInRoom(<AlertsSection />);
      expect(await screen.findByText(/^Not allowed in macOS yet\./)).toBeTruthy();
      g.Notification = { permission: "granted" };
      act(() => void window.dispatchEvent(new Event("focus")));
      expect(await screen.findByText("Allowed in macOS. Parley alerts while it is running.")).toBeTruthy();
    } finally {
      if (before === undefined) delete g.Notification;
      else g.Notification = before;
    }
  });
});
