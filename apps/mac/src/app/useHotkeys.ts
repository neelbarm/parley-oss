// Ownership: global keyboard shortcuts + native menu ids. Each shortcut is handled in exactly one place:
// in the Mac app the native menu accelerator owns ⌘K ⌘, ⌘\ ⌘L ⌘J ⌘N (JS ignores them); in the browser preview JS owns them.
// ⌘1 Today, ⌘2 Playground, ⌘3–⌘9 rooms, ⌘0 Agents are handled via @parley/core's placeForHotkey.
import { placeForHotkey } from "@parley/core";
import { useEffect } from "react";
import { useBackend } from "../data/RoomContext";
import { isTauri, onNativeMenu } from "../platform/native";
import { ui, uiActions } from "./uiStore";

/** Commands that change the place or open a sheet: they never act behind an open sheet, palette or dialog. */
const BLOCKED_BEHIND_OVERLAY = new Set(["library", "playground", "new-room"]);

/** Runs a command from a JS shortcut or the native menu (which reaches here directly in the Mac app). */
export function runCommand(id: string): void {
  if (BLOCKED_BEHIND_OVERLAY.has(id) && overlayOpen()) return;
  switch (id) {
    case "palette":
      uiActions.setPalette(true);
      return;
    case "settings":
      uiActions.openSettings();
      return;
    case "invite":
      uiActions.openInvite();
      return;
    case "sidebar":
      uiActions.toggleRail();
      return;
    case "library":
    case "playground":
      uiActions.openPlace("playground");
      return;
    case "new-room":
      uiActions.setNewRoom(true);
      return;
    case "make":
      uiActions.seedComposer("/make ");
      return;
    case "ask":
      uiActions.seedComposer("@everyone ");
      return;
    case "focus-composer":
      window.dispatchEvent(new Event("parley:focus-composer"));
      return;
  }
}

/** Shortcuts that the native menu also defines (accelerators in `lib.rs`). */
const MENU_OWNED: Record<string, string> = {
  k: "palette",
  ",": "settings",
  "\\": "sidebar",
  l: "library",
  j: "focus-composer",
  n: "new-room",
};

/** Command id for a ⌘-key, or null when the key isn't ours or the native menu already handles it. */
export function jsShortcutCommand(key: string, nativeMenu: boolean): string | null {
  if (nativeMenu) return null;
  return MENU_OWNED[key.toLowerCase()] ?? null;
}

/** True while a sheet, the palette, or any modal dialog is open: ⌘0–9 must not retarget the place/room behind it. */
export function overlayOpen(): boolean {
  const s = ui.get();
  if (
    s.paletteOpen || s.peopleOpen || s.inviteOpen || s.settingsOpen || s.newRoomOpen ||
    s.roomSettingsOpen || s.archivedOpen || s.linkConfirm !== null || s.newTask !== null || s.pingFor !== null
  ) {
    return true;
  }
  return document.querySelector('[role="dialog"], [role="alertdialog"]') !== null;
}

export function useHotkeys(): void {
  const backend = useBackend();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || e.altKey || e.ctrlKey) return;
      // Digits by physical key (AZERTY's ⌘1 reports key "&"); letters by the character the layout types.
      const digit = /^Digit(\d)$/.exec(e.code ?? "")?.[1];
      const k = digit ?? e.key.toLowerCase();
      const id = digit ? null : jsShortcutCommand(k, isTauri);
      if (id) {
        e.preventDefault();
        runCommand(id);
        return;
      }
      const placeTarget = placeForHotkey(k);
      if (!placeTarget) return;
      if (overlayOpen()) return;
      if (placeTarget.place !== "chats") {
        e.preventDefault();
        uiActions.openArtifact(null);
        uiActions.setPalette(false);
        if (placeTarget.place === "today") uiActions.openTodayOverview();
        else uiActions.openPlace(placeTarget.place);
        return;
      }
      const target = backend.getState().rooms[placeTarget.roomIndex];
      if (target) {
        e.preventDefault();
        uiActions.openArtifact(null);
        uiActions.setPalette(false);
        uiActions.openPlace("chats");
        backend.switchRoom(target.id);
      }
    };
    window.addEventListener("keydown", onKey);
    const off = onNativeMenu(runCommand);
    return () => {
      window.removeEventListener("keydown", onKey);
      off();
    };
  }, [backend]);
}
