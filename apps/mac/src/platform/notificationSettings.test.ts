// Ownership: tests for opening macOS Notifications settings (MAC11 review): the opener capability allows exactly that one URL, not
// the whole `x-apple.systempreferences:` scheme, and the app opens exactly the URL the capability allows.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

const opened = vi.hoisted(() => ({ urls: [] as string[] }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: async (u: string) => void opened.urls.push(u) }));

const here = dirname(fileURLToPath(import.meta.url));
const capability = JSON.parse(readFileSync(resolve(here, "../../src-tauri/capabilities/default.json"), "utf8")) as {
  permissions: Array<string | { identifier: string; allow?: Array<{ url: string }> }>;
};
const openerAllow = () =>
  capability.permissions.flatMap((p) => (typeof p === "object" && p.identifier === "opener:allow-open-url" ? (p.allow ?? []).map((a) => a.url) : []));

afterEach(() => {
  opened.urls.length = 0;
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  vi.resetModules();
});

describe("System Settings, Notifications", () => {
  it("the opener capability allows https, sms and exactly the Notifications pane, never the whole scheme", async () => {
    const { NOTIFICATION_SETTINGS_URL } = await import("./native");
    expect(NOTIFICATION_SETTINGS_URL).toBe("x-apple.systempreferences:com.apple.preference.notifications");
    expect(openerAllow().sort()).toEqual(["https://*", "sms:*", NOTIFICATION_SETTINGS_URL].sort());
    for (const url of openerAllow()) expect(url.startsWith("x-apple.systempreferences:") ? url === NOTIFICATION_SETTINGS_URL : true).toBe(true);
    // No glob character in it, so the opener's glob matches only this string.
    expect(NOTIFICATION_SETTINGS_URL).not.toMatch(/[*?[\]{}]/);
  });

  it("in the Mac app it opens exactly that URL", async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    const native = await import("./native");
    expect(await native.openNotificationSettings()).toBe(true);
    expect(opened.urls).toEqual([native.NOTIFICATION_SETTINGS_URL]);
  });

  it("outside the Mac app it opens nothing and says so", async () => {
    const native = await import("./native");
    expect(await native.openNotificationSettings()).toBe(false);
    expect(opened.urls).toEqual([]);
  });
});
