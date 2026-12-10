// Ownership: Mac rooms tests — create-room validation, sidebar visibility rule, ⌘3-9 rooms/⌘\/⌘N, reorder, room settings/archive, unread sum badge, demo per-room outbox, and QA fixes.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Tooltip } from "@base-ui/react/tooltip";
import { ui, uiActions } from "../../app/uiStore";
import { DemoBackend } from "../../data/demo/demoBackend";
import { RoomProvider } from "../../data/RoomContext";
import { renderInRoom } from "../../test/renderRoom";
import { InviteSheet } from "../settings/InviteAgents";
import { AppShell } from "../shell/AppShell";
import { NewRoomSheet, PURPOSE_COUNTER_THRESHOLD, canCreateRoom } from "./NewRoomSheet";
import { RoomSettingsSheet } from "./RoomSettingsSheet";

const nativeMocks = vi.hoisted(() => ({
  setDockBadge: vi.fn(async () => undefined),
  notify: vi.fn(async () => undefined),
  onAttentionChange: vi.fn((cb: (attentive: boolean) => void) => {
    cb(true);
    return () => undefined;
  }),
  onNativeMenu: vi.fn(() => () => undefined),
  setPendingSends: vi.fn(async () => undefined),
}));

vi.mock("../../platform/native", async (orig) => {
  const actual = await orig<typeof import("../../platform/native")>();
  return {
    ...actual,
    isTauri: false,
    setDockBadge: nativeMocks.setDockBadge,
    notify: nativeMocks.notify,
    onAttentionChange: nativeMocks.onAttentionChange,
    onNativeMenu: nativeMocks.onNativeMenu,
    setPendingSends: nativeMocks.setPendingSends,
  };
});

vi.mock("sonner", () => {
  const toast = Object.assign(() => undefined, { error: () => undefined });
  return { toast, Toaster: () => null };
});

beforeEach(() => {
  nativeMocks.setDockBadge.mockClear();
  nativeMocks.notify.mockClear();
});

afterEach(() => {
  uiActions.setNewRoom(false);
  uiActions.setRoomSettings(false);
  uiActions.setArchived(false);
  uiActions.closeInvite();
  uiActions.setPeople(false);
  uiActions.setPalette(false);
  uiActions.openArtifact(null);
  ui.update((s) => ({ ...s, activePlace: "chats", todayDesk: null, railCollapsed: true, railToggledByUser: false, draftsByRoom: {}, composerSeed: null }));
});

describe("create-room validation", () => {
  it("requires a non-empty name and at least one agent (Host alone is not enough)", () => {
    expect(canCreateRoom("", "", ["host"])).toBe(false);
    expect(canCreateRoom("   ", "", ["muse", "host"])).toBe(false);
    expect(canCreateRoom("Health", "", ["host"])).toBe(false);
    expect(canCreateRoom("Health", "", ["muse"])).toBe(true);
    expect(canCreateRoom("Health", "a".repeat(281), ["muse", "host"])).toBe(false);
  });

  it("keeps Host on by default, disables Create room until name + one agent, and shows purpose counter only near limit", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<NewRoomSheet />);
    act(() => uiActions.setNewRoom(true));

    const dialog = await screen.findByRole("dialog", { name: "New room" });
    const createBtn = within(dialog).getByRole("button", { name: "Create room" }) as HTMLButtonElement;
    expect(createBtn.disabled).toBe(true);

    // Host is checked by default; agents are unchecked.
    const hostBox = within(dialog).getByRole("checkbox", { name: "Host" });
    expect(hostBox.getAttribute("aria-checked")).toBe("true");

    const nameInput = within(dialog).getByPlaceholderText("Health");
    await user.type(nameInput, "Training");
    expect(createBtn.disabled).toBe(true); // still no agent

    await user.click(within(dialog).getByRole("checkbox", { name: "Muse" }));
    expect(createBtn.disabled).toBe(false);

    // Purpose counter is hidden below threshold and shown near 280.
    const purposeInput = within(dialog).getByPlaceholderText(/Sleep, training/);
    expect(within(dialog).queryByText(/\/280/)).toBeNull();
    fireEvent.change(purposeInput, { target: { value: "x".repeat(PURPOSE_COUNTER_THRESHOLD) } });
    expect(within(dialog).getByText(`${PURPOSE_COUNTER_THRESHOLD}/280`)).toBeTruthy();

    await user.click(createBtn);
    await waitFor(() => expect(backend.getState().roomName).toBe("Training"));
    expect(backend.getState().currentRoomMembers).toEqual(["host", "muse"]);
  });
});

describe("sidebar visibility rule, shortcuts, reorder, and unread sum badge", () => {
  it("shows the sidebar by default even with Main alone, and keeps it open when a second room is created", async () => {
    const user = userEvent.setup();
    const { container, backend } = renderInRoom(<AppShell />, "empty");
    await waitFor(() => expect(backend.getState().rooms).toHaveLength(1));

    const app = container.querySelector(".app")!;
    await waitFor(() => expect(app.getAttribute("data-rail")).toBe("open"));

    // Create a second room via ⌘N.
    await user.keyboard("{Meta>}n{/Meta}");
    const dialog = await screen.findByRole("dialog", { name: "New room" });
    await user.type(within(dialog).getByPlaceholderText("Health"), "Health");
    await user.click(within(dialog).getByRole("checkbox", { name: "Muse" }));
    await user.click(within(dialog).getByRole("button", { name: "Create room" }));

    await waitFor(() => expect(backend.getState().rooms).toHaveLength(2));
    await waitFor(() => expect(app.getAttribute("data-rail")).toBe("open"));
  });

  it("shows the sidebar by default with 4 rooms, sums unread across rooms for Dock badge, supports 99+ readout, ⌘\\, ⌘3-9, and the Today count in the sidebar", async () => {
    const user = userEvent.setup();
    const { container, backend } = renderInRoom(<AppShell />, "full");
    const app = container.querySelector(".app")!;
    await waitFor(() => expect(app.getAttribute("data-rail")).toBe("open"));

    // Dock badge is sum of unread across rooms (Health 2 + Wealth 1 = 3).
    await waitFor(() => expect(nativeMocks.setDockBadge).toHaveBeenCalledWith(3));

    const sidebar = screen.getByRole("navigation", { name: "Sidebar" });
    expect(within(sidebar).getByText("Main")).toBeTruthy();
    expect(within(sidebar).getByText("Health")).toBeTruthy();
    expect(within(sidebar).getByText("Wealth")).toBeTruthy();
    expect(within(sidebar).getByText("Career")).toBeTruthy();
    // V5 rows carry no preview line, so no raw markdown can leak into the sidebar.
    expect(sidebar.textContent).not.toContain("**");
    // Unread counts sit inside their room rows (the v4 readout face is gone in v6; the count is plain text).
    const roomRow = (name: string) => within(sidebar).getByText(name).closest("button")!;
    expect(within(roomRow("Health")).getByText("2")).toBeTruthy();
    expect(within(roomRow("Wealth")).getByText("1")).toBeTruthy();

    // Simulate > 99 unread messages in Career -> renders "99+" in Count.
    act(() => {
      for (let i = 0; i < 100; i += 1) backend.simulateIncoming("room-career", "instinct", `ping ${i}`);
    });
    expect(within(sidebar).getByText("99+")).toBeTruthy();

    // The v4 Today line left the room's dateline: Today's due count lives on the sidebar's Today row.
    expect(within(screen.getByRole("banner")).queryByRole("button", { name: /due today/ })).toBeNull();
    await waitFor(() => expect(within(sidebar).getByRole("img", { name: "2 due today" })).toBeTruthy());
    // ⌘4 opens the second room (⌘3 is the first; ⌘1 and ⌘2 are Today and Playground).
    await user.keyboard("{Meta>}4{/Meta}");
    expect(backend.getState().currentRoomId).toBe("room-health");
    expect(screen.getByRole("heading", { level: 1, name: "Health" })).toBeTruthy();

    // ⌘\ toggles sidebar.
    await user.keyboard("{Meta>}\\{/Meta}");
    expect(app.getAttribute("data-rail")).toBe("collapsed");
    await user.keyboard("{Meta>}\\{/Meta}");
    expect(app.getAttribute("data-rail")).toBe("open");
  });

  it("persists room order on drag reorder while keeping Main first", async () => {
    const { backend } = renderInRoom(<AppShell />, "full");
    const sidebar = screen.getByRole("navigation", { name: "Sidebar" });
    await waitFor(() => expect(within(sidebar).getByText("Wealth")).toBeTruthy());

    const healthLi = within(sidebar).getByText("Health").closest("li")!;
    const wealthLi = within(sidebar).getByText("Wealth").closest("li")!;
    const dt = { effectAllowed: "", dropEffect: "", files: [], types: [], setData: vi.fn(), getData: () => "room-wealth" };

    fireEvent.dragStart(wealthLi, { dataTransfer: dt });
    fireEvent.dragOver(healthLi, { dataTransfer: dt });
    fireEvent.drop(healthLi, { dataTransfer: dt });

    await waitFor(() => {
      expect(backend.getState().rooms.map((r) => r.slug)).toEqual(["main", "wealth", "health", "career"]);
    });
  });
});

describe("room settings, archive, and per-room outbox", () => {
  it("hides Archive in Main room settings, shows plain confirm in non-Main, and allows unarchiving from Archived list", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<AppShell />, "full");

    // Main: click top-bar title -> no Archive button.
    await user.click(within(screen.getByRole("banner")).getByRole("button", { name: "Main" }));
    let dialog = await screen.findByRole("dialog", { name: "Main" });
    expect(within(dialog).queryByRole("button", { name: "Archive" })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Close" }));

    // Switch to Health via ⌘4 -> click top-bar title -> Archive present.
    await user.keyboard("{Meta>}4{/Meta}");
    await user.click(within(screen.getByRole("banner")).getByRole("button", { name: "Health" }));
    dialog = await screen.findByRole("dialog", { name: "Health" });
    await user.click(within(dialog).getByRole("button", { name: "Archive" }));
    const confirm = await screen.findByRole("alertdialog");
    await user.click(within(confirm).getByRole("button", { name: "Archive" }));

    await waitFor(() => expect(backend.getState().currentRoomId).toBe("room-main"));
    expect(backend.getState().rooms.some((r) => r.id === "room-health")).toBe(false);

    // Archived left the sidebar (five row kinds only): open it from the palette, then unarchive Health.
    await user.keyboard("{Meta>}k{/Meta}");
    await user.click(await screen.findByRole("option", { name: /Archived rooms/ }));
    const archDialog = await screen.findByRole("dialog", { name: "Archived" });
    expect(within(archDialog).getByText("Health")).toBeTruthy();
    const healthRow = within(archDialog).getByText("Health").closest("li")!;
    await user.click(within(healthRow).getByRole("button", { name: "Unarchive" }));
    await waitFor(() => expect(backend.getState().rooms.some((r) => r.id === "room-health")).toBe(true));
  });

  it("keeps demo outbox isolated per room and delivers offline queued messages to their originating room", async () => {
    const backend = new DemoBackend("offline");
    const stop = backend.start();
    backend.switchRoom("room-health");
    backend.send("Health offline note", "c_health_offline");

    expect(backend.getState().outbox.items.map((i) => i.clientId)).toEqual(["c_health_offline"]);
    backend.switchRoom("room-main");
    expect(backend.getState().outbox.items.some((i) => i.clientId === "c_health_offline")).toBe(false);

    backend.setConn("online");
    await new Promise((r) => setTimeout(r, 520));
    expect(backend.getOutboxForRoom("room-health").items).toHaveLength(0);
    backend.switchRoom("room-health");
    expect(backend.getState().messages.some((m) => m.text === "Health offline note")).toBe(true);
    stop();
  });

  it("also renders RoomSettingsSheet safely when opened directly", async () => {
    const backend = new DemoBackend("full");
    backend.start();
    backend.switchRoom("room-health");
    render(
      <Tooltip.Provider>
        <RoomProvider backend={backend}>
          <RoomSettingsSheet />
        </RoomProvider>
      </Tooltip.Provider>,
    );
    act(() => uiActions.setRoomSettings(true));
    expect(await screen.findByDisplayValue("Sleep, training, food. Keep it practical.")).toBeTruthy();
  });
});

describe("QA fixes", () => {
  it("strips raw markdown markers from Invite hello quotes", async () => {
    renderInRoom(<InviteSheet />);
    act(() => uiActions.openInvite("duet"));
    const quote = await waitFor(() => document.querySelector(".hello-quote .prose")!);
    expect(quote.textContent).toContain("LaunchAgent");
    expect(quote.textContent).not.toContain("**");
  });
});

describe("Mac rooms review fixes (findings 1, 4, 5)", () => {
  it("finding 1: preserves RoomSettingsSheet edits when messages arrive in other rooms", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<AppShell />, "full");
    await user.keyboard("{Meta>}4{/Meta}");
    await user.click(within(screen.getByRole("banner")).getByRole("button", { name: /Health/ }));
    const dialog = await screen.findByRole("dialog", { name: "Health" });

    const nameInput = within(dialog).getByLabelText("Name") as HTMLInputElement;
    const purposeInput = within(dialog).getByLabelText("Purpose") as HTMLTextAreaElement;
    await user.clear(nameInput);
    await user.type(nameInput, "Training");
    await user.clear(purposeInput);
    await user.type(purposeInput, "Track workouts");
    await user.click(within(dialog).getByRole("checkbox", { name: "Instinct" }));

    act(() => {
      backend.simulateIncoming("room-wealth", "muse", "Rebalance check");
    });

    expect(nameInput.value).toBe("Training");
    expect(purposeInput.value).toBe("Track workouts");
    expect(within(dialog).getByRole("checkbox", { name: "Instinct" }).getAttribute("aria-checked")).toBe("true");
  });

  it("finding 4: isolates composer drafts per room across ⌘3/⌘4 switches", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<AppShell />, "full");
    const sendSpy = vi.spyOn(backend, "send");

    await user.keyboard("{Meta>}4{/Meta}");
    expect(backend.getState().currentRoomId).toBe("room-health");
    const boxInHealth = screen.getByRole("textbox", { name: "Message the room" }) as HTMLTextAreaElement;
    await user.type(boxInHealth, "Health draft only");
    expect(boxInHealth.value).toBe("Health draft only");

    await user.keyboard("{Meta>}3{/Meta}");
    expect(backend.getState().currentRoomId).toBe("room-main");
    const boxInMain = screen.getByRole("textbox", { name: "Message the room" }) as HTMLTextAreaElement;
    expect(boxInMain.value).toBe("");
    await user.type(boxInMain, "{Enter}");
    await act(async () => new Promise((r) => requestAnimationFrame(() => r(undefined))));
    expect(sendSpy).not.toHaveBeenCalled();

    await user.keyboard("{Meta>}4{/Meta}");
    expect((screen.getByRole("textbox", { name: "Message the room" }) as HTMLTextAreaElement).value).toBe("Health draft only");
  });

  it("finding 5: reorders non-Main rooms with Option+Cmd+Up/Down and announces via aria-live", async () => {
    const { backend } = renderInRoom(<AppShell />, "full");
    const sidebar = screen.getByRole("navigation", { name: "Sidebar" });
    await waitFor(() => expect(within(sidebar).getByText("Wealth")).toBeTruthy());

    const wealthBtn = within(sidebar).getByText("Wealth").closest("button")!;
    wealthBtn.focus();
    fireEvent.keyDown(wealthBtn, { key: "ArrowUp", altKey: true, metaKey: true });

    await waitFor(() => {
      expect(backend.getState().rooms.map((r) => r.slug)).toEqual(["main", "wealth", "health", "career"]);
    });
    const live = within(sidebar).getByRole("status");
    expect(live.textContent).toMatch(/Moved Wealth/i);
  });
});

describe("Mac rooms review fixes (findings 8, 9, 11, 13, 14)", () => {
  it("finding 8: ⌘0-9 does not switch rooms or places while a sheet or dialog is open", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<AppShell />, "full");
    await user.keyboard("{Meta>}4{/Meta}");
    expect(backend.getState().currentRoomId).toBe("room-health");
    act(() => uiActions.setRoomSettings(true));
    await screen.findByRole("dialog");
    fireEvent.keyDown(window, { key: "3", metaKey: true });
    expect(backend.getState().currentRoomId).toBe("room-health");
    fireEvent.keyDown(window, { key: "1", metaKey: true });
    expect(ui.get().activePlace).toBe("chats");
    act(() => uiActions.setRoomSettings(false));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.keyDown(window, { key: "3", metaKey: true });
    expect(backend.getState().currentRoomId).not.toBe("room-health");
  });

  it("finding 9: opening New room closes Settings and Invite (the Library sheet is now the Playground place)", () => {
    uiActions.openSettings();
    uiActions.openInvite();
    uiActions.setNewRoom(true);
    const s = ui.get();
    expect([s.newRoomOpen, s.settingsOpen, s.inviteOpen]).toEqual([true, false, false]);
  });

  it("finding 11: the room title is a button inside the h1, and the heading keeps the room name", () => {
    renderInRoom(<AppShell />, "full");
    const h1 = within(screen.getByRole("banner")).getByRole("heading", { level: 1 });
    expect(h1.textContent).toBe("Main");
    expect(h1.querySelector("button")).not.toBeNull();
    expect(h1.closest("button")).toBeNull();
  });

  it("finding 13: the sidebar unread readout has a spoken label", () => {
    renderInRoom(<AppShell />, "full");
    const sidebar = screen.getByRole("navigation", { name: "Sidebar" });
    expect(within(sidebar).getAllByLabelText(/^\d+\+? unread$/).length).toBeGreaterThan(0);
  });

  it("finding 14: Room settings refuses to remove every agent", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<AppShell />, "full");
    await user.keyboard("{Meta>}2{/Meta}");
    act(() => uiActions.setRoomSettings(true));
    const dialog = await screen.findByRole("dialog");
    expect(backend.getState().currentRoomMembers.some((m) => m !== "host")).toBe(true);
    for (const name of ["Duet", "Muse", "Instinct", "Dots"]) {
      const box = within(dialog).getAllByRole("checkbox").find((c) => c.textContent?.includes(name));
      if (box && box.getAttribute("aria-checked") === "true") await user.click(box);
    }
    expect((within(dialog).getByRole("button", { name: /^Save/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("AppShell keys", () => {
  it("renders the thread (not the loading line) with no duplicate-key warning", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    renderInRoom(<AppShell />, "full");
    await waitFor(() => expect(document.querySelector("[aria-busy]")).toBeNull());
    expect(err.mock.calls.some((c) => String(c[0]).includes("same key"))).toBe(false);
    err.mockRestore();
  });
});
