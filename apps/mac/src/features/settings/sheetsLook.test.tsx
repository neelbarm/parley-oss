// Ownership: look tests for the M6 sheets: no banned faces or glass in the sources, one
// primary per sheet or dialog, no braces or keys in the Invite code card, no raw tool names on the connection page outside Activity.
import fs from "node:fs";
import path from "node:path";
import { act, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { uiActions } from "../../app/uiStore";
import { renderInRoom } from "../../test/renderRoom";
import { LinkConfirm } from "../links/LinkConfirm";
import { ArchivedRoomsSheet } from "../rooms/ArchivedRoomsSheet";
import { NewRoomSheet } from "../rooms/NewRoomSheet";
import { RoomSettingsSheet } from "../rooms/RoomSettingsSheet";
import { PasteReplySheet } from "../share/PasteReplySheet";
import { ShareInSheet } from "../share/ShareInSheet";
import { AgentSetup, InviteSheet } from "./InviteAgents";
import { SettingsSheet } from "./Settings";

const OWNED = [
  "styles/sheets.css",
  "features/settings/Settings.tsx",
  "features/settings/Connections.tsx",
  "features/settings/InviteAgents.tsx",
  "features/settings/rows.tsx",
  "features/rooms/NewRoomSheet.tsx",
  "features/rooms/RoomSettingsSheet.tsx",
  "features/rooms/ArchivedRoomsSheet.tsx",
  "features/rooms/MemberPickerRows.tsx",
  "features/share/ShareInSheet.tsx",
  "features/share/PasteReplySheet.tsx",
  "features/links/LinkConfirm.tsx",
  "features/pairing/PairingScreen.tsx",
];

afterEach(() => {
  uiActions.closeSettings();
  uiActions.closeInvite();
  uiActions.setNewRoom(false);
  uiActions.setRoomSettings(false);
  uiActions.setArchived(false);
  uiActions.closeLink();
  uiActions.closePasteReply();
  uiActions.share(null);
});

const primaries = () => document.querySelectorAll(".btn-primary").length;

describe("M6 sheets look", () => {
  it("no banned faces, glass, or retired devices in the sources", () => {
    for (const rel of OWNED) {
      const src = fs.readFileSync(path.resolve(__dirname, "../..", rel), "utf8");
      for (const banned of ["Newsreader", "Instrument", "Doto", "serif", "italic", "backdrop-filter", "font-family-read", "font-family-count", "slip", "glass", "ui/Key", "ui/Mark"]) {
        expect(src.includes(banned), `${rel} contains ${banned}`).toBe(false);
      }
    }
  });

  it("each sheet and dialog carries at most one primary", async () => {
    const { unmount } = renderInRoom(
      <>
        <SettingsSheet />
        <NewRoomSheet />
        <RoomSettingsSheet />
        <ArchivedRoomsSheet />
        <LinkConfirm />
        <PasteReplySheet />
        <ShareInSheet />
      </>,
    );
    const opens: Array<() => void> = [
      () => uiActions.openSettings("room"),
      () => uiActions.setNewRoom(true),
      () => uiActions.setRoomSettings(true),
      () => uiActions.setArchived(true),
      () => uiActions.confirmLink("https://example.com/a"),
      () => uiActions.openPasteReply("dots", null, "hello"),
      () => uiActions.share({ name: "a.pdf", size: 10, mime: "application/pdf", isLink: false }),
    ];
    for (const open of opens) {
      act(open);
      await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeTruthy());
      expect(primaries()).toBeLessThanOrEqual(1);
      act(() => {
        uiActions.closeSettings();
        uiActions.setNewRoom(false);
        uiActions.setRoomSettings(false);
        uiActions.setArchived(false);
        uiActions.closeLink();
        uiActions.closePasteReply();
        uiActions.share(null);
      });
    }
    unmount();
  });

  it("the Invite code card shows the lines to paste with the key masked and no braces", async () => {
    renderInRoom(<AgentSetup handle="duet" onDone={() => undefined} />, "empty");
    const card = document.querySelector(".code-card-body");
    expect(card?.textContent).toContain("Authorization: Bearer ••••••••");
    expect(card?.textContent).not.toMatch(/[{}]/);
    expect(document.body.textContent).not.toContain("parley_tok_");
    expect(primaries()).toBe(1);
  });

  it("the Invite sheet says how many are here as plain text", async () => {
    renderInRoom(<InviteSheet />);
    act(() => uiActions.openInvite("duet"));
    expect((await screen.findByText(/of 4 here$/)).textContent).toMatch(/^\d of 4 here$/);
  });

  it("the connection page names tools in words; raw tool names stay in Activity", async () => {
    renderInRoom(<SettingsSheet />);
    act(() => uiActions.openConnections("conn-gcal"));
    await screen.findByText("Tools");
    const tools = document.querySelector(".conn-tools");
    expect(tools?.textContent).toContain("List events");
    expect(tools?.textContent).not.toMatch(/\w_\w/);
  });
});
