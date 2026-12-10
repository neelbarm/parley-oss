// Ownership: Review findings 5 and 16 — Room settings only ever acts on the room it opened for (Save, Archive, Pause),
// and Done asks before throwing away edits that "Save changes" is still offering.
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Alert, type AlertButton } from "react-native";
import RoomSettingsRoute from "../../app/room-settings";
import { RoomsContext, type RoomsContextValue } from "../data/RoomsContext";
import type { RoomState } from "../data/types";
import { makeActions, makeState, Providers } from "./harness";

const mockBack = jest.fn();
let mockParams: { id?: string } = { id: "r-health" };
jest.mock("../components/RequireRoom", () => ({ RequireRoom: ({ children }: { children: unknown }) => children }));
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), back: mockBack, canGoBack: () => true, replace: jest.fn() }),
  useLocalSearchParams: () => mockParams,
}));

const health = (patch: Partial<RoomState> = {}) =>
  makeState({ roomKey: "r-health", roomId: "r-health", isMain: false, roomName: "Health", members: ["muse", "duet", "host"], ...patch });
const wealth = () => makeState({ roomKey: "r-wealth", roomId: "r-wealth", isMain: false, roomName: "Wealth", members: ["dots", "duet", "host"] });

function rooms(): RoomsContextValue {
  return {
    rooms: { status: "ready", rooms: [], archived: [], currentKey: "r-health", mainId: "r-main", totalUnread: 0, pendingSends: 0 },
    actions: { open: jest.fn(), update: jest.fn(async () => undefined), archive: jest.fn(async () => undefined), create: jest.fn(), reorder: jest.fn(), unarchive: jest.fn(), draftFor: () => "", setDraft: jest.fn(), appendDraft: jest.fn(), draftMetaFor: () => null, currentKey: () => "r-health", canOpen: () => true },
  } as unknown as RoomsContextValue;
}

function Wrap({ children, state, value }: { children: ReactNode; state: RoomState; value: RoomsContextValue }) {
  return (
    <Providers state={state} actions={makeActions()}>
      <RoomsContext.Provider value={value}>{children}</RoomsContext.Provider>
    </Providers>
  );
}

let buttons: AlertButton[] = [];
let alertSpy: jest.SpyInstance;
beforeEach(() => {
  mockBack.mockReset();
  mockParams = { id: "r-health" };
  buttons = [];
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation((_t, _m, b) => void (buttons = b ?? []));
});
afterEach(() => alertSpy.mockRestore());

describe("finding 5: the sheet acts on the room it opened for", () => {
  it("if the current room changes under the sheet, Save, Pause and Archive are gone and nothing is written to the new room", async () => {
    const value = rooms();
    const utils = await render(
      <Wrap state={health()} value={value}>
        <RoomSettingsRoute />
      </Wrap>,
    );
    await fireEvent.changeText(screen.getByLabelText("Room name"), "Health and sleep");
    // The current room becomes Wealth while the same sheet (same route id) is still up.
    await utils.rerender(
      <Wrap state={wealth()} value={value}>
        <RoomSettingsRoute />
      </Wrap>,
    );
    expect(screen.queryByLabelText("Save changes")).toBeNull();
    expect(screen.queryByLabelText("Pause this room")).toBeNull();
    expect(screen.queryByLabelText("Archive room")).toBeNull();
    expect(value.actions.update).not.toHaveBeenCalled();
    expect(value.actions.archive).not.toHaveBeenCalled();
  });

  it("Save writes to the room the sheet opened for", async () => {
    const value = rooms();
    await render(
      <Wrap state={health()} value={value}>
        <RoomSettingsRoute />
      </Wrap>,
    );
    await fireEvent.changeText(screen.getByLabelText("Room name"), "Health and sleep");
    await act(async () => fireEvent.press(screen.getByLabelText("Save changes")));
    expect(value.actions.update).toHaveBeenCalledWith("r-health", { name: "Health and sleep" });
  });
});

describe("finding 16: Done with unsaved edits", () => {
  it("asks before discarding, and stays if the owner keeps editing", async () => {
    await render(
      <Wrap state={health()} value={rooms()}>
        <RoomSettingsRoute />
      </Wrap>,
    );
    await fireEvent.changeText(screen.getByLabelText("Room name"), "Health and sleep");
    await act(async () => fireEvent.press(screen.getByLabelText("Done")));
    expect(alertSpy).toHaveBeenCalledWith("Discard your changes?", expect.any(String), expect.any(Array), expect.anything());
    expect(mockBack).not.toHaveBeenCalled();
    await act(async () => buttons.find((b) => b.style === "cancel")?.onPress?.());
    expect(mockBack).not.toHaveBeenCalled();
    await act(async () => fireEvent.press(screen.getByLabelText("Done")));
    await act(async () => buttons.find((b) => b.text === "Discard")?.onPress?.());
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it("with nothing edited, Done just closes", async () => {
    await render(
      <Wrap state={health()} value={rooms()}>
        <RoomSettingsRoute />
      </Wrap>,
    );
    await act(async () => fireEvent.press(screen.getByLabelText("Done")));
    expect(alertSpy).not.toHaveBeenCalled();
    expect(mockBack).toHaveBeenCalledTimes(1);
  });
});
