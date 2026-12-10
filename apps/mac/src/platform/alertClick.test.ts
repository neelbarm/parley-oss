// Ownership: tests for clicking an alert (MAC13): the banner carries its room, and a click in the browser preview (`onclick`) hands
// that room to whoever listens. The Mac app registers no `onAction` listener (MAC13 review), so a click there only activates Parley.
import { afterEach, describe, expect, it, vi } from "vitest";

const plugin = vi.hoisted(() => ({
  sent: [] as Array<Record<string, unknown>>,
  action: null as ((e: { actionId: string; notification: { extra: Record<string, unknown> } | null }) => void) | null,
}));
vi.mock("@tauri-apps/plugin-notification", () => ({
  isPermissionGranted: async () => true,
  requestPermission: async () => "granted",
  sendNotification: (o: Record<string, unknown>) => void plugin.sent.push(o),
  onAction: async (cb: typeof plugin.action) => {
    plugin.action = cb;
    return { unregister: async () => undefined };
  },
}));

afterEach(() => {
  plugin.sent.length = 0;
  plugin.action = null;
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  delete (globalThis as Record<string, unknown>).Notification;
  vi.resetModules();
});

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("clicking an alert (MAC13)", () => {
  it("in the Mac app: no onAction listener is registered, and every banner still goes out fire-and-forget (MAC13 review)", async () => {
    // With any onAction listener, plugin 2.8.1 shows EVERY banner through `show_tracked`: one OS thread per banner, parked until
    // the owner clicks it or clears it from Notification Center, plus a 0.5 s poll for as long as one waits. So the Mac app does not
    // listen; a click activates Parley (macOS's default) and opens no particular room.
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    const native = await import("./native");
    const opened: string[] = [];
    const off = native.onAlertClick((id) => opened.push(id));
    await flush();
    expect(plugin.action).toBeNull();
    await native.notify("Needs you", "Muse is waiting for your approval in Health.", { roomId: "room-health" });
    await native.notify("Main", "The rundown.", { silent: true });
    expect(plugin.sent).toEqual([
      { title: "Needs you", body: "Muse is waiting for your approval in Health.", sound: "Ping", extra: { roomId: "room-health" } },
      { title: "Main", body: "The rundown." },
    ]);
    off();
    expect(opened).toEqual([]);
  });

  it("an alert without a room carries no extra", async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    const native = await import("./native");
    await native.notify("Health", "Muse mentioned you.", { silent: false });
    expect(plugin.sent).toEqual([{ title: "Health", body: "Muse mentioned you.", sound: "Ping" }]);
  });

  it("in the browser preview: a click on the banner hands over its room", async () => {
    const made: Array<{ onclick: (() => void) | null; close: () => void }> = [];
    class FakeNotification {
      static permission = "granted";
      onclick: (() => void) | null = null;
      constructor(_t: string, _o: unknown) {
        made.push(this);
      }
      close() {}
    }
    (globalThis as Record<string, unknown>).Notification = FakeNotification;
    const native = await import("./native");
    const opened: string[] = [];
    native.onAlertClick((id) => opened.push(id));
    await native.notify("Needs you", "x", { roomId: "room-wealth" });
    made[0]!.onclick?.();
    expect(opened).toEqual(["room-wealth"]);
  });
});
