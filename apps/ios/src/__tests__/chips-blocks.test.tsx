// Ownership: The one composer suggestion (v4 §9.9: one line, press, dismiss, dims while typing) and checklist ticks
// (persisted via the room action, readout progress, haptic at 100%).
import { StyleSheet } from "react-native";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { rankSuggestionChips } from "@parley/core";
import * as Haptics from "expo-haptics";
import { Suggestion, suggesterOf } from "../components/room/Suggestion";
import { BlocksView } from "../components/viewer/Blocks";
import { buildDemoRoom } from "../data/demoFixtures";
import { makeActions, makeState, Providers } from "./harness";

describe("Suggestion", () => {
  it("shows one suggestion with its suggester's mark, presses and dismisses", async () => {
    const chips = rankSuggestionChips({
      messages: [],
      participants: [],
      artifacts: [],
      pins: [],
      roomPaused: false,
      offline: false,
      nowTs: Date.now(),
      maxChips: 3,
    });
    expect(chips).toHaveLength(3);
    const onPress = jest.fn();
    const onDismiss = jest.fn();
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <Suggestion chip={chips[0]!} onPress={onPress} onDismiss={onDismiss} />
      </Providers>,
    );
    expect(screen.getByLabelText(chips[0]!.label)).toBeTruthy();
    expect(screen.queryByLabelText(chips[1]!.label)).toBeNull();
    expect(suggesterOf(chips[0]!)).toBeTruthy();
    expect(screen.getByTestId("suggestion-content")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(chips[0]!.label));
    expect(onPress).toHaveBeenCalledWith(chips[0]);
    await fireEvent.press(screen.getByLabelText("Dismiss suggestions"));
    expect(onDismiss).toHaveBeenCalled();
  });

  it("renders nothing without a chip and dims to 45% while typing", async () => {
    const chip = rankSuggestionChips({ messages: [], participants: [], artifacts: [], pins: [], roomPaused: false, offline: false, nowTs: Date.now(), maxChips: 1 })[0]!;
    const { rerender, toJSON } = await render(
      <Providers state={makeState()} actions={makeActions()}>
        <Suggestion chip={null} onPress={jest.fn()} onDismiss={jest.fn()} />
      </Providers>,
    );
    expect(screen.queryByLabelText("Dismiss suggestions")).toBeNull();
    await rerender(
      <Providers state={makeState()} actions={makeActions()}>
        <Suggestion chip={chip} onPress={jest.fn()} onDismiss={jest.fn()} dimmed />
      </Providers>,
    );
    expect(JSON.stringify(toJSON())).toContain('"opacity":0.45');
    // The dim sits on the mark + text inside the capsule, never on the glass or its parent (motion.ts rule).
    expect(StyleSheet.flatten(screen.getByTestId("suggestion-content").props.style).opacity).toBe(0.45);
  });

  it("is suppressed when the room is paused or offline (core rule)", async () => {
    const base = { messages: buildDemoRoom(Date.now()).messages, participants: [], artifacts: [], pins: [], nowTs: Date.now() };
    expect(rankSuggestionChips({ ...base, roomPaused: true, offline: false })).toEqual([]);
    expect(rankSuggestionChips({ ...base, roomPaused: false, offline: true })).toEqual([]);
  });
});

describe("BlocksView checklist", () => {
  const doc = {
    blocks: [
      {
        type: "checklist" as const,
        items: [
          { id: "a", text: "First", done: true },
          { id: "b", text: "Second" },
        ],
      },
    ],
  };

  it("ticks by stable item id and reflects persisted ticks over the authored default", async () => {
    const onTick = jest.fn();
    const { rerender } = await render(
      <Providers state={makeState()} actions={makeActions()}>
        <BlocksView doc={doc} ticks={{ a: false }} onTick={onTick} />
      </Providers>,
    );
    expect(screen.getByLabelText("First").props.accessibilityState).toMatchObject({ checked: false });
    expect(screen.getByLabelText("0 of 2 done")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Second"));
    expect(onTick).toHaveBeenCalledWith("b", true);
    await rerender(
      <Providers state={makeState()} actions={makeActions()}>
        <BlocksView doc={doc} ticks={{ a: true, b: true }} onTick={onTick} />
      </Providers>,
    );
    expect(screen.getByLabelText("2 of 2 done")).toBeTruthy();
  });

  it("plays the success haptic only when the list completes", async () => {
    (Haptics.notificationAsync as jest.Mock).mockClear();
    const props = { doc, onTick: jest.fn() };
    const { rerender } = await render(
      <Providers state={makeState()} actions={makeActions()}>
        <BlocksView {...props} ticks={{}} />
      </Providers>,
    );
    expect(Haptics.notificationAsync).not.toHaveBeenCalled();
    await rerender(
      <Providers state={makeState()} actions={makeActions()}>
        <BlocksView {...props} ticks={{ b: true }} />
      </Providers>,
    );
    expect(Haptics.notificationAsync).toHaveBeenCalledTimes(1);
  });
});
