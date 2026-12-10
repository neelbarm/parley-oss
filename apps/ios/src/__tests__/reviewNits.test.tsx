// Ownership: Review nits (findings 9, 12, 14, 15) — Main's composer key, VoiceOver roles and labels, a live Ask shown the way
// the owner wrote it, the unread readout size and the streaming marker hider, and no "Turn into checklist" under a checklist.
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { AccessibilityInfo } from "react-native";
import { MemberRows } from "../components/rooms/MemberRows";
import { OwnerMessage } from "../components/room/Messages";
import { hideOpenMarkers } from "../components/markdown/hideOpenMarkers";
import { RoomsContext, type RoomsContextValue } from "../data/RoomsContext";
import { draftKeyOf } from "../data/rooms";
import type { RoomSummary } from "../data/rooms";
import { madeChecklist } from "../room/make";
import { RoomListScreen } from "../screens/RoomListScreen";
import { makeActions, makeState, Providers } from "./harness";

jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn() }) }));

describe("finding 9: Main's draft and composer key", () => {
  it("Main is one key before and after its real id arrives; another room uses its id", () => {
    expect(draftKeyOf({ isMain: true, roomKey: "__main__" })).toBe("__main__");
    expect(draftKeyOf({ isMain: true, roomKey: "r-main" })).toBe("__main__");
    expect(draftKeyOf({ isMain: false, roomKey: "r-health" })).toBe("r-health");
  });
});

describe("finding 12: VoiceOver", () => {
  it("member rows are checkboxes with a checked state", async () => {
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <MemberRows value={["muse", "host"]} onChange={jest.fn()} />
      </Providers>,
    );
    expect(screen.getByRole("checkbox", { name: "Muse" }).props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByRole("checkbox", { name: "Dots" }).props.accessibilityState).toMatchObject({ checked: false });
  });

  const rooms = (): RoomSummary[] =>
    ["main", "health", "wealth"].map((slug, i) => ({ id: `r-${slug}`, slug, name: slug[0]!.toUpperCase() + slug.slice(1), purpose: null, members: ["muse", "host"], paused: false, order: i, unreadCount: 0, unreadCapped: false, lastMessage: null }));
  const value = (reorder = jest.fn(async () => true)): RoomsContextValue =>
    ({
      rooms: { status: "ready", rooms: rooms(), archived: [], currentKey: "__main__", mainId: "r-main", totalUnread: 0, pendingSends: 0 },
      actions: { open: jest.fn(), reorder, canOpen: () => true, currentKey: () => "__main__" },
    }) as unknown as RoomsContextValue;

  it("moving a room says where it went", async () => {
    const spy = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <RoomsContext.Provider value={value()}>
          <RoomListScreen />
        </RoomsContext.Provider>
      </Providers>,
    );
    await fireEvent.press(screen.getByLabelText("Edit the order of rooms"));
    await act(async () => fireEvent.press(screen.getByLabelText("Move Wealth up")));
    expect(spy).toHaveBeenCalledWith("Wealth, now 2 of 3");
    spy.mockRestore();
  });
});

describe("finding 14: a live Ask reads as the owner wrote it", () => {
  const msg = { id: "m1", seq: 1, author: "owner" as const, authorType: "human" as const, text: "@duet @muse @dots @instinct Keep Time Machine?", replyTo: null, mentions: [], artifactId: null, artifactVersion: null, askId: null, topic: "ask", via: "app", clientId: "c", status: "sent", hop: 0, hasControlChars: false, createdAt: 1, glyphs: [], question: null, answerToQuestionId: null };
  const group = { tightGap: false } as never;
  it("shows @everyone and the question, not the four mentions the server added", async () => {
    const ask = { id: "a1", messageId: "m1", question: "Keep Time Machine?", targets: ["duet", "muse", "dots", "instinct"] as const, answers: {}, compareArtifactId: null, createdAt: 1, updatedAt: 1 };
    await render(
      <Providers state={makeState({ asks: [ask as never] })} actions={makeActions()}>
        <OwnerMessage message={msg as never} group={group} animateIn={false} handlers={{ onReply: jest.fn() }} />
      </Providers>,
    );
    expect(screen.getByLabelText("You: @everyone Keep Time Machine?")).toBeTruthy();
  });
  it("an ordinary message is shown as written", async () => {
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <OwnerMessage message={{ ...msg, text: "@duet one thing" } as never} group={group} animateIn={false} handlers={{ onReply: jest.fn() }} />
      </Providers>,
    );
    expect(screen.getByLabelText("You: @duet one thing")).toBeTruthy();
  });
});

describe("finding 15: design nits", () => {

  it.each([
    ["a *key point", "a key point"],
    ["a _key point", "a key point"],
    ["a *key* point", "a *key* point"],
    ["a _key_ point", "a _key_ point"],
    ["**bold** and *it", "**bold** and it"],
    ["snake_case_name", "snake_case_name"],
    ["2 * 3", "2 * 3"],
    ["* item", "* item"],
    ["takes **40", "takes 40"],
  ])("hideOpenMarkers(%j)", (input, out) => {
    expect(hideOpenMarkers(input)).toBe(out);
  });

  it("no 'Turn into checklist' suggestion right under the checklist Host just made", () => {
    expect(madeChecklist({ topic: "make:todo" })).toBe(true);
    expect(madeChecklist({ topic: "make:plan" })).toBe(false);
    expect(madeChecklist({ topic: null })).toBe(false);
    expect(madeChecklist(undefined)).toBe(false);
  });
});
