// Ownership: tests that each ⌘ shortcut has exactly one owner (native menu in the Mac app, JS in the browser preview).
import { describe, expect, it } from "vitest";
import { jsShortcutCommand } from "./useHotkeys";

describe("jsShortcutCommand", () => {
  it("handles menu shortcuts in JS only when there is no native menu", () => {
    expect(jsShortcutCommand("k", false)).toBe("palette");
    expect(jsShortcutCommand("\\", false)).toBe("sidebar");
    expect(jsShortcutCommand(",", false)).toBe("settings");
    expect(jsShortcutCommand("n", false)).toBe("new-room");
  });
  it("never handles a menu-owned shortcut in JS inside the Mac app (no double fire)", () => {
    for (const k of ["k", ",", "\\", "l", "j", "n"]) expect(jsShortcutCommand(k, true)).toBeNull();
  });
  it("ignores keys that are not shortcuts", () => {
    expect(jsShortcutCommand("x", false)).toBeNull();
  });
});
