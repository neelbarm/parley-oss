// Ownership: app-level UI state (active place/desk, open pane, dialogs, People popover, Invite sheet, composer seed, chip dismissals).
import { generateClientId, type AgentHandle, type Desk, type Place } from "@parley/core";
import { useSyncExternalStore } from "react";
import { Store } from "../data/store";
import type { QuietHoursView } from "../data/alerts/types";
import type { FileInDraft } from "../data/types";

export type Appearance = "system" | "dark" | "light";
export type SettingsSection = "agents" | "devices" | "room" | "connections" | "alerts" | "labs" | "appearance" | "about";
export type SeedMode = "replace" | "append" | "prepend";
/** The live object a seeded question is about ("Ask about it"): its message goes out with `aboutArtifactId`. */
export type ComposerAbout = { artifactId: string; /** The room the object is in; the message must be sent there. */ roomId?: string | null; /** The words the seed put in the draft: the link holds only while they are still there. */ quote: string };
export type AlertPrefs = {
  /** Banners may include the start of the message. Off until the server says otherwise (lock-screen privacy). */
  previews: boolean;
  /** `null` until read: alerts then use the default 22:00 to 07:00. */
  quietHours: QuietHoursView | null;
  /** "Count on the Dock icon": this Mac only, on by default. */
  dockBadge: boolean;
};
export type InviteSelection = AgentHandle | "other";

export type UiState = {
  activePlace: Place;
  todayDesk: Desk | null;
  openArtifactId: string | null;
  paletteOpen: boolean;
  peopleOpen: boolean;
  inviteOpen: boolean;
  inviteSelection: InviteSelection;
  settingsOpen: boolean;
  settingsSection: SettingsSection;
  newRoomOpen: boolean;
  roomSettingsOpen: boolean;
  archivedOpen: boolean;
  /** The agent whose connection doctor sheet is open. */
  doctorFor: AgentHandle | null;
  doctorFromPeople: boolean;
  shareDraft: FileInDraft | null;
  linkConfirm: { url: string; title?: string } | null;
  /** Text to place into the composer (prompt-seed chips, palette "Ask everyone…"). */
  composerSeed: { text: string; nonce: number; mode: SeedMode; about?: ComposerAbout } | null;
  draftsByRoom: Record<string, string>;
  dismissedChips: string[];
  chipsDismissedForSeq: number;
  appearance: Appearance;
  railCollapsed: boolean;
  railToggledByUser: boolean;
  /** Alerts (MAC11): the server's previews switch (off until the server says), the owner's quiet hours, and the local Dock-count switch. */
  alertPrefs: AlertPrefs;
  /** The message a row's "Make" picked as the source for the next /make (ignored unless it is in the current room). */
  makeSource: string | null;
  /** The message whose reaction picker is open (one at a time: it takes the place of that slip's hover bar). */
  pickerFor: string | null;
  /** The message whose edge flashes to full hue for 600 ms after its quote was tapped. */
  flashId: string | null;
  /** An agent-Maker draft in the composer: sending it carries this topic so the agent's artifact fills the right card. */
  agentDraft: { roomKey: string; topic: string; target: "duet" | "muse" } | null;
  /** "Paste a reply" confirmation for a ping-only agent: the text is shown before anything posts. */
  pasteReply: { handle: AgentHandle; askId: string | null; text: string; roomKey: string; clientId: string } | null;
  /** Settings → Connections: the connection whose detail is open (view state only; never a key or secret). */
  connectionDetailId: string | null;
  /** The Add a connection sheet, with the preset it opened on ("custom" = Any MCP server). */
  connectionAdd: { presetId: string } | null;
  /** The New task sheet, with the goal it opened on ("Make a task from this" seeds it). */
  newTask: { goal: string; nonce: number } | null;
  /** The task page (14.4): in the side pane, or the whole main pane when `full`. `intent` opens it on the Send it back note. */
  openTask: { id: string; full: boolean; intent: "send-back" | null } | null;
  /** The Ping sheet (14.6): a member reached by Ping, and the step or turn that waits on it. */
  pingFor: { taskId: string; participant: string } | null;
  /** The New map / board / list sheet. `seed` starts a map from messages: their lines become thoughts, placed on the speaker's paper. */
  newLive: { kind: "map" | "board" | "list"; nonce: number; title: string; roomId: string | null; seed: LiveSeedLine[] | null; originMessageId: string | null } | null;
  /** Messages picked in the thread (⌘-click) to start a map from; empty when not selecting. */
  pickedMessages: string[];
};

/** One thought to place when a map starts from messages: the text, and whose words they are. */
export type LiveSeedLine = { text: string; author: string };

let seedNonce = 0;
/** The original's edge goes to full hue for 600 ms. */
export const FLASH_MS = 600;
let flashTimer = 0;

function readAppearance(): Appearance {
  try {
    const v = localStorage.getItem("parley.appearance");
    return v === "dark" || v === "light" || v === "system" ? v : "system";
  } catch {
    return "system";
  }
}

function readDockBadge(): boolean {
  try {
    return localStorage.getItem("parley.dockBadge") !== "0";
  } catch {
    return true;
  }
}

export const ui = new Store<UiState>({
  activePlace: "chats",
  todayDesk: null,
  openArtifactId: null,
  paletteOpen: false,
  peopleOpen: false,
  inviteOpen: false,
  inviteSelection: "duet",
  settingsOpen: false,
  settingsSection: "room",
  newRoomOpen: false,
  roomSettingsOpen: false,
  archivedOpen: false,
  doctorFor: null,
  doctorFromPeople: false,
  shareDraft: null,
  linkConfirm: null,
  composerSeed: null,
  draftsByRoom: {},
  dismissedChips: [],
  chipsDismissedForSeq: 0,
  appearance: readAppearance(),
  railCollapsed: false,
  railToggledByUser: false,
  alertPrefs: { previews: false, quietHours: null, dockBadge: readDockBadge() },
  makeSource: null,
  pickerFor: null,
  flashId: null,
  agentDraft: null,
  pasteReply: null,
  connectionDetailId: null,
  connectionAdd: null,
  newTask: null,
  openTask: null,
  pingFor: null,
  newLive: null,
  pickedMessages: [],
});

export function useUi<T>(sel: (s: UiState) => T): T {
  return useSyncExternalStore(ui.subscribe, () => sel(ui.get()), () => sel(ui.get()));
}

export const uiActions = {
  openPlace(place: Place) {
    ui.update((s) => ({
      ...s,
      activePlace: place,
      todayDesk: place === "today" ? s.todayDesk : null,
      paletteOpen: false,
      peopleOpen: false,
      newRoomOpen: false,
      roomSettingsOpen: false,
      archivedOpen: false,
      settingsOpen: false,
      inviteOpen: false,
    }));
  },
  openTodayOverview() {
    ui.update((s) => ({ ...s, activePlace: "today", todayDesk: null, paletteOpen: false, peopleOpen: false }));
  },
  openTodayDesk(desk: Desk | null) {
    ui.update((s) => ({ ...s, activePlace: "today", todayDesk: desk, paletteOpen: false, peopleOpen: false }));
  },
  openArtifact(id: string | null) {
    // One thing in the side pane at a time: a document closes the task page, as the next document closes the last.
    ui.update((s) => (s.openArtifactId === id && s.openTask === null ? s : { ...s, openArtifactId: id, openTask: null }));
  },
  openTask(id: string, opts: { full?: boolean; intent?: "send-back" } = {}) {
    ui.update((s) => ({ ...s, openTask: { id, full: opts.full ?? s.openTask?.full ?? false, intent: opts.intent ?? null }, openArtifactId: null }));
  },
  setTaskFull(full: boolean) {
    ui.update((s) => (s.openTask ? { ...s, openTask: { ...s.openTask, full } } : s));
  },
  clearTaskIntent() {
    ui.update((s) => (s.openTask && s.openTask.intent ? { ...s, openTask: { ...s.openTask, intent: null } } : s));
  },
  closeTask() {
    ui.update((s) => (s.openTask === null ? s : { ...s, openTask: null }));
  },
  openNewTask(goal = "") {
    ui.update((s) => ({ ...s, newTask: { goal, nonce: ++seedNonce }, paletteOpen: false, peopleOpen: false }));
  },
  closeNewTask() {
    ui.update((s) => (s.newTask === null ? s : { ...s, newTask: null }));
  },
  openNewLive(kind: "map" | "board" | "list", opts: { title?: string; roomId?: string | null; seed?: LiveSeedLine[]; originMessageId?: string } = {}) {
    ui.update((s) => ({
      ...s,
      newLive: { kind, nonce: ++seedNonce, title: opts.title ?? "", roomId: opts.roomId ?? null, seed: opts.seed ?? null, originMessageId: opts.originMessageId ?? null },
      paletteOpen: false,
      peopleOpen: false,
    }));
  },
  closeNewLive() {
    ui.update((s) => (s.newLive === null ? s : { ...s, newLive: null }));
  },
  togglePickedMessage(id: string) {
    ui.update((s) => ({ ...s, pickedMessages: s.pickedMessages.includes(id) ? s.pickedMessages.filter((x) => x !== id) : [...s.pickedMessages, id].slice(-12) }));
  },
  clearPickedMessages() {
    ui.update((s) => (s.pickedMessages.length === 0 ? s : { ...s, pickedMessages: [] }));
  },
  openPing(taskId: string, participant: string) {
    ui.update((s) => ({ ...s, pingFor: { taskId, participant } }));
  },
  closePing() {
    ui.update((s) => (s.pingFor === null ? s : { ...s, pingFor: null }));
  },
  setPalette(open: boolean) {
    ui.update((s) => ({ ...s, paletteOpen: open, peopleOpen: open ? false : s.peopleOpen }));
  },
  /** Opens the connection doctor for one agent (from a People row, "See why", or a flag). Closes the People popover. */
  openDoctor(handle: AgentHandle) {
    ui.update((s) => ({ ...s, doctorFor: handle, doctorFromPeople: s.peopleOpen, peopleOpen: false, paletteOpen: false }));
  },
  closeDoctor() {
    ui.update((s) => (s.doctorFor === null ? s : { ...s, doctorFor: null, doctorFromPeople: false }));
  },
  setPeople(open: boolean) {
    ui.update((s) => ({ ...s, peopleOpen: open }));
  },
  openInvite(selection?: InviteSelection) {
    ui.update((s) => ({
      ...s,
      inviteOpen: true,
      inviteSelection: selection ?? s.inviteSelection,
      peopleOpen: false,
      paletteOpen: false,
      settingsOpen: false,
    }));
  },
  selectInvite(selection: InviteSelection) {
    ui.update((s) => ({ ...s, inviteSelection: selection }));
  },
  closeInvite() {
    ui.update((s) => ({ ...s, inviteOpen: false }));
  },
  openSettings(section?: SettingsSection) {
    ui.update((s) => ({
      ...s,
      settingsOpen: true,
      paletteOpen: false,
      peopleOpen: false,
      settingsSection: section ?? s.settingsSection,
      connectionDetailId: section ? null : s.connectionDetailId,
    }));
  },
  closeSettings() {
    ui.update((s) => ({ ...s, settingsOpen: false, connectionDetailId: null, connectionAdd: null }));
  },
  /** Opens Settings on Connections, optionally on one connection's detail. */
  openConnections(detailId: string | null = null) {
    ui.update((s) => ({ ...s, settingsOpen: true, settingsSection: "connections", connectionDetailId: detailId, paletteOpen: false, peopleOpen: false }));
  },
  openConnectionDetail(id: string | null) {
    ui.update((s) => ({ ...s, connectionDetailId: id }));
  },
  setConnectionAdd(presetId: string | null) {
    ui.update((s) => ({ ...s, connectionAdd: presetId === null ? null : { presetId } }));
  },
  setNewRoom(open: boolean) {
    ui.update((s) => ({
      ...s,
      newRoomOpen: open,
      ...(open
        ? { paletteOpen: false, peopleOpen: false, roomSettingsOpen: false, archivedOpen: false, settingsOpen: false, inviteOpen: false }
        : {}),
    }));
  },
  setRoomSettings(open: boolean) {
    ui.update((s) => ({
      ...s,
      roomSettingsOpen: open,
      ...(open ? { paletteOpen: false, peopleOpen: false, newRoomOpen: false, archivedOpen: false } : {}),
    }));
  },
  setArchived(open: boolean) {
    ui.update((s) => ({
      ...s,
      archivedOpen: open,
      ...(open ? { paletteOpen: false, peopleOpen: false, newRoomOpen: false, roomSettingsOpen: false } : {}),
    }));
  },
  /** `replace` (default) overwrites the draft; `append` and `prepend` keep what the owner already typed. */
  seedComposer(text: string, mode: SeedMode = "replace", about?: ComposerAbout) {
    ui.update((s) => ({ ...s, composerSeed: { text, nonce: ++seedNonce, mode, ...(about ? { about } : {}) }, paletteOpen: false }));
  },
  consumeComposerSeed(nonce: number) {
    ui.update((s) => (s.composerSeed?.nonce === nonce ? { ...s, composerSeed: null } : s));
  },
  setRoomDraft(roomKey: string, text: string) {
    ui.update((s) => {
      const prev = s.draftsByRoom[roomKey] ?? "";
      if (prev === text) return s;
      if (!text) {
        const next = { ...s.draftsByRoom };
        delete next[roomKey];
        return { ...s, draftsByRoom: next };
      }
      return { ...s, draftsByRoom: { ...s.draftsByRoom, [roomKey]: text } };
    });
  },
  confirmLink(url: string, title?: string) {
    ui.update((s) => ({ ...s, linkConfirm: title ? { url, title } : { url } }));
  },
  closeLink() {
    ui.update((s) => ({ ...s, linkConfirm: null }));
  },
  flashMessage(messageId: string, ms = FLASH_MS) {
    window.clearTimeout(flashTimer);
    ui.update((s) => ({ ...s, flashId: messageId }));
    flashTimer = window.setTimeout(() => ui.update((s) => (s.flashId === messageId ? { ...s, flashId: null } : s)), ms);
  },
  openPicker(messageId: string) {
    ui.update((s) => (s.pickerFor === messageId ? s : { ...s, pickerFor: messageId }));
  },
  closePicker(messageId?: string) {
    ui.update((s) => (s.pickerFor === null || (messageId !== undefined && s.pickerFor !== messageId) ? s : { ...s, pickerFor: null }));
  },
  setMakeSource(source: UiState["makeSource"]) {
    ui.update((s) => ({ ...s, makeSource: source }));
  },
  setAgentDraft(draft: UiState["agentDraft"]) {
    ui.update((s) => ({ ...s, agentDraft: draft }));
  },
  /** `roomKey` is the room the ping was in; the `clientId` is made once here so a retried post is the same post. */
  openPasteReply(handle: AgentHandle, askId: string | null, text: string, roomKey = "main") {
    ui.update((s) => ({ ...s, pasteReply: { handle, askId, text, roomKey, clientId: generateClientId() }, paletteOpen: false, peopleOpen: false }));
  },
  closePasteReply() {
    ui.update((s) => ({ ...s, pasteReply: null }));
  },
  share(draft: FileInDraft | null) {
    ui.update((s) => ({ ...s, shareDraft: draft }));
  },
  dismissChip(ids: string[], forSeq: number) {
    ui.update((s) => ({ ...s, dismissedChips: [...s.dismissedChips, ...ids], chipsDismissedForSeq: forSeq }));
  },
  setAppearance(a: Appearance) {
    try {
      localStorage.setItem("parley.appearance", a);
    } catch {
      /* per-viewer convenience only */
    }
    ui.update((s) => ({ ...s, appearance: a }));
  },
  /** What the server said about previews and quiet hours (Settings → Alerts, and `useAlerts` at start). */
  setAlertPrefs(p: Partial<Pick<AlertPrefs, "previews" | "quietHours">>) {
    ui.update((s) => ({ ...s, alertPrefs: { ...s.alertPrefs, ...p } }));
  },
  setDockBadgeOn(on: boolean) {
    try {
      localStorage.setItem("parley.dockBadge", on ? "1" : "0");
    } catch {
      /* this Mac only */
    }
    ui.update((s) => ({ ...s, alertPrefs: { ...s.alertPrefs, dockBadge: on } }));
  },
  toggleRail() {
    ui.update((s) => ({ ...s, railCollapsed: !s.railCollapsed, railToggledByUser: true }));
  },
  setRailCollapsed(collapsed: boolean, byUser = true) {
    ui.update((s) => ({ ...s, railCollapsed: collapsed, railToggledByUser: byUser }));
  },
  /** Keeps the sidebar open by default unless the owner manually toggled it. */
  syncSidebarForRoomCount(_count: number, crossedToMulti = false) {
    ui.update((s) => {
      if (s.railToggledByUser) return s;
      if (crossedToMulti) return { ...s, railCollapsed: false, railToggledByUser: false };
      return s.railCollapsed ? { ...s, railCollapsed: false } : s;
    });
  },
};
