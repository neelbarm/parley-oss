// Ownership: the live objects UI review fixes on the Mac — a blur never reverts an agent's words, Undo goes back to the version before
// the owner's act, the owner's typed words survive a refusal or a vanished node, Ask about it goes to the object's room without touching the owner's draft,
// "Start a map" cuts at 80 on a character boundary and says what was refused, and a refused re-attach is said.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ui, uiActions } from "../../app/uiStore";
import type { DemoBackend } from "../../data/demo/demoBackend";
import type { LiveBatchResult } from "../../data/objects/types";
import { renderInRoom } from "../../test/renderRoom";
import { LivePage } from "./LivePage";
import { NewLiveSheet } from "./NewLiveSheet";
import { PickBar, seedText } from "./PickBar";
import { resetLiveShelf } from "./useLiveObject";
import { cutUnits } from "./liveModel";

const toasts = vi.hoisted(() => ({ error: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => {
  const toast = Object.assign((m: string, o?: unknown) => toasts.message(m, o), { error: toasts.error });
  return { toast, Toaster: () => null };
});
afterEach(() => {
  toasts.error.mockReset();
  toasts.message.mockReset();
  ui.update((s) => ({ ...s, openArtifactId: null, newLive: null, pickedMessages: [], composerSeed: null }));
  resetLiveShelf();
  vi.restoreAllMocks();
});

const MAP = "live-map-1";
const LIST = "live-list-3";
const mount = (id: string) => {
  const r = renderInRoom(<LivePage artifactId={id} />);
  return { ...r, port: (r.backend as DemoBackend).objects };
};
const head = (port: DemoBackend["objects"], id: string) => port.peek(id).doc;
const byText = (t: string) => screen.getByText(t, { selector: "span, p, b" });
const nodeWith = (text: string) => byText(text).closest<HTMLElement>("[data-node-id]")!;
const idOf = (port: DemoBackend["objects"], id: string, text: string) => head(port, id).nodes.find((n) => n.text === text)!.id;
async function outline() {
  await screen.findByTestId("live-page");
  await userEvent.click(screen.getByRole("radio", { name: "Outline" }));
}
const refusedResult = (reason: string, code = "GONE"): LiveBatchResult => ({ artifactId: MAP, version: 1, changed: false, summary: null, results: [{ index: 0, op: "edit", route: "refused", code, reason }], idMap: {}, loose: [] });

describe("a blur never sends words the owner did not change", () => {
  it("map: Muse rewords a node while it is open in the field; leaving the field keeps Muse's words and writes no version", async () => {
    const { port } = mount(MAP);
    await outline();
    const id = idOf(port, MAP, "Nishiki Market on day two");
    nodeWith("Nishiki Market on day two").focus();
    await userEvent.keyboard(" ");
    const input = await screen.findByLabelText("Edit text");
    await act(async () => void port.agentBatch(MAP, "muse", [{ op: "edit", id, text: "Nishiki Market before the crowds" }]));
    const v = head(port, MAP).version;
    expect(head(port, MAP).nodes.find((n) => n.id === id)!.text).toBe("Nishiki Market before the crowds");
    const edit = vi.spyOn(port, "edit");
    fireEvent.blur(input);
    await waitFor(() => expect(screen.queryByLabelText("Edit text")).toBeNull());
    expect(edit).not.toHaveBeenCalled();
    expect(head(port, MAP).version).toBe(v);
    expect(head(port, MAP).nodes.find((n) => n.id === id)!.text).toBe("Nishiki Market before the crowds");
    expect(head(port, MAP).nodes.find((n) => n.id === id)!.textBy).not.toBe("owner");
  });

  it("list: Return on an unchanged row sends nothing either", async () => {
    const { port } = mount(LIST);
    await screen.findByTestId("live-page");
    const id = idOf(port, LIST, "Book a table for Thursday");
    document.querySelector<HTMLElement>(`[data-row-id="${id}"]`)!.focus();
    await userEvent.keyboard("e");
    const input = await screen.findByLabelText("Edit row");
    await act(async () => void port.agentBatch(LIST, "muse", [{ op: "edit", id, text: "Book a table for Friday" }]));
    const edit = vi.spyOn(port, "edit");
    await userEvent.type(input, "{Enter}");
    expect(edit).not.toHaveBeenCalled();
    expect(head(port, LIST).nodes.find((n) => n.id === id)!.text).toBe("Book a table for Friday");
  });

  it("words the owner really changed still go", async () => {
    const { port } = mount(MAP);
    await outline();
    nodeWith("Nishiki Market on day two").focus();
    await userEvent.keyboard(" ");
    const input = await screen.findByLabelText("Edit text");
    await userEvent.type(input, " (early){Enter}");
    await waitFor(() => expect(head(port, MAP).nodes.some((n) => n.text === "Nishiki Market on day two (early)")).toBe(true));
  });
});

describe("Undo goes back to the version before the owner's act", () => {
  it("restores to the owner's result's version minus one, so an agent's batch that landed first is kept", async () => {
    const { port } = mount(MAP);
    await outline();
    await act(async () => void port.agentBatch(MAP, "muse", [{ op: "add", temp_id: "a", parent_id: null, text: "Muse got here first" }]));
    const restore = vi.spyOn(port, "restore");
    const edit = vi.spyOn(port, "edit");
    nodeWith("Coffee on the Philosopher's Path").focus();
    await userEvent.keyboard("{Delete}");
    await waitFor(() => expect(head(port, MAP).nodes.some((x) => x.text.startsWith("Coffee"))).toBe(false));
    const mineVersion = (await edit.mock.results[0]!.value).version as number;
    await userEvent.keyboard("{Meta>}z{/Meta}");
    await waitFor(() => expect(head(port, MAP).nodes.some((x) => x.text.startsWith("Coffee"))).toBe(true));
    expect(restore.mock.calls[0]![0].version).toBe(mineVersion - 1);
    expect(head(port, MAP).nodes.some((x) => x.text === "Muse got here first")).toBe(true);
  });
});

describe("the owner's typed words survive", () => {
  it("a node removed while the owner types in it: the owner's words stay on the page with a sentence, Copy and Add as new", async () => {
    const { port } = mount(MAP);
    await outline();
    const id = idOf(port, MAP, "Nishiki Market on day two");
    const parentId = head(port, MAP).nodes.find((n) => n.id === id)!.parentId;
    nodeWith("Nishiki Market on day two").focus();
    await userEvent.keyboard(" ");
    const input = await screen.findByLabelText("Edit text");
    await userEvent.type(input, " and the pickle stall");
    await act(async () => void port.agentBatch(MAP, "muse", [{ op: "remove", id }]));
    const kept = await screen.findByTestId("kept-words");
    expect(kept.textContent).toContain("That was removed while you were typing. Your words are kept here.");
    expect(kept.textContent).toContain("Nishiki Market on day two and the pickle stall");
    const write = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
    await userEvent.click(within(kept).getByRole("button", { name: "Copy" }));
    expect(write).toHaveBeenCalledWith("Nishiki Market on day two and the pickle stall");
    await userEvent.click(within(kept).getByRole("button", { name: "Add as new" }));
    await waitFor(() => expect(head(port, MAP).nodes.some((n) => n.text === "Nishiki Market on day two and the pickle stall" && n.parentId === parentId && n.author === "owner")).toBe(true));
    await waitFor(() => expect(screen.queryByTestId("kept-words")).toBeNull());
  });

  it("a refused reword keeps what the owner wrote and says why; Dismiss lets it go", async () => {
    const { port } = mount(MAP);
    await outline();
    vi.spyOn(port, "edit").mockResolvedValueOnce(refusedResult("that node was removed"));
    nodeWith("Nishiki Market on day two").focus();
    await userEvent.keyboard(" ");
    const input = await screen.findByLabelText("Edit text");
    await userEvent.clear(input);
    await userEvent.type(input, "Nishiki at dawn{Enter}");
    const kept = await screen.findByTestId("kept-words");
    expect(kept.textContent).toContain("That didn't go through: that node was removed. Your words are kept here.");
    expect(kept.textContent).toContain("Nishiki at dawn");
    await userEvent.click(within(kept).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByTestId("kept-words")).toBeNull();
  });

  it("a refused new thought is kept too, and Add as new tries again", async () => {
    const { port } = mount(MAP);
    await outline();
    vi.spyOn(port, "edit").mockResolvedValueOnce({ ...refusedResult("that place is full", "CAP_CHILDREN"), results: [{ index: 0, op: "add", route: "refused", code: "CAP_CHILDREN", reason: "that place is full" }] });
    nodeWith("Stay").focus();
    await userEvent.keyboard("{Enter}");
    await userEvent.type(await screen.findByLabelText("New thought"), "Ryokan with an onsen{Enter}");
    const kept = await screen.findByTestId("kept-words");
    expect(kept.textContent).toContain("that place is full");
    expect(kept.textContent).toContain("Ryokan with an onsen");
    await userEvent.click(within(kept).getByRole("button", { name: "Add as new" }));
    await waitFor(() => expect(head(port, MAP).nodes.some((n) => n.text === "Ryokan with an onsen")).toBe(true));
  });

  it("hidden characters the owner pasted are stripped before sending, so the server does not refuse them", async () => {
    const { port } = mount(MAP);
    await outline();
    nodeWith("Stay").focus();
    await userEvent.keyboard("{Enter}");
    const input = await screen.findByLabelText("New thought");
    fireEvent.change(input, { target: { value: "Gion‮ at night​" } });
    await userEvent.type(input, "{Enter}");
    await waitFor(() => expect(head(port, MAP).nodes.some((n) => n.text === "Gion at night")).toBe(true));
  });
});

describe("Ask about it", () => {
  it("goes to the object's room, adds after what the owner had typed, and quotes plain words", async () => {
    const { port, backend } = mount(MAP);
    await outline();
    const id = idOf(port, MAP, "Nishiki Market on day two");
    await act(async () => void port.agentBatch(MAP, "muse", [{ op: "edit", id, text: "Try [this](https://evil.example) and `that` *now*" }]));
    expect(backend.getState().currentRoomId).not.toBe("room-kyoto");
    uiActions.seedComposer("My half-written note", "replace");
    nodeWith("Try [this](https://evil.example) and `that` *now*").focus();
    fireEvent.keyDown(document.activeElement!, { key: "Enter", metaKey: true });
    await waitFor(() => expect(backend.getState().currentRoomId).toBe("room-kyoto"));
    const seed = ui.get().composerSeed!;
    expect(seed.mode).toBe("append");
    expect(seed.text).toMatch(/^About “/);
    expect(seed.text).not.toMatch(/[[\]`*]/);
    // The send will carry the object: its id, the room it is in, and the words the link holds to.
    expect(seed.about).toEqual({ artifactId: MAP, roomId: "room-kyoto", quote: seed.text.trim() });
  });
});

describe("Start a map from messages", () => {
  it("cuts at 80 on a character boundary, for a URL and for CJK text with no spaces", () => {
    const url = `https://example.com/${"a-very-long-path/".repeat(8)}end`;
    const cjk = "京都".repeat(60);
    const astral = "😀".repeat(70);
    for (const t of [url, cjk, astral, `${"x".repeat(79)}😀 tail`]) {
      const out = seedText(t);
      expect(out.length, t.slice(0, 12)).toBeLessThanOrEqual(80);
      expect(out.endsWith("…")).toBe(true);
      // never half of a surrogate pair
      expect(Array.from(out).every((c) => c.codePointAt(0)! < 0xd800 || c.codePointAt(0)! > 0xdfff)).toBe(true);
    }
    expect(seedText(url)).toBe(`${url.slice(0, 79)}…`);
    expect(Array.from(seedText(cjk)).length).toBe(80);
    expect(cutUnits("ab😀cd", 3)).toBe("ab");
  });

  it("strips hidden characters from the first words", () => {
    expect(seedText("Hello‮ world​")).toBe("Hello world");
  });

  it("the bar hands the sheet the room the messages are in, and the sheet cannot be pointed at another", async () => {
    const { backend } = renderInRoom(
      <>
        <PickBar />
        <NewLiveSheet />
      </>,
    );
    const objects = (backend as DemoBackend).objects;
    await act(async () => objects.setEnabled(true));
    const here = backend.getState().currentRoomId!;
    const msgs = backend.getState().messages.filter((m) => m.text.trim().length > 0).slice(0, 2);
    act(() => msgs.forEach((m) => uiActions.togglePickedMessage(m.id)));
    await userEvent.click(await screen.findByRole("button", { name: /Start a map from these/ }));
    expect(ui.get().newLive!.roomId).toBe(here);
    expect(await screen.findByTestId("room-locked")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Room" })).toBeNull();
  });

  it("says how many first thoughts the server refused", async () => {
    const { backend } = renderInRoom(<NewLiveSheet />);
    const objects = (backend as DemoBackend).objects;
    await act(async () => objects.setEnabled(true));
    const create = vi.spyOn(objects, "create").mockResolvedValue({ artifactId: MAP, version: 2, changed: true, summary: null, idMap: {}, loose: [], results: [{ index: 1, op: "add", route: "refused", code: "TEXT_TOO_LONG", reason: "text is longer than this kind allows" }] });
    act(() => uiActions.openNewLive("map", { title: "From talk", seed: [{ text: "one", author: "muse" }, { text: "two", author: "owner" }], originMessageId: "m1", roomId: "room-main" }));
    await userEvent.click(await screen.findByRole("button", { name: /Make the map/ }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    await waitFor(() => expect(toasts.message.mock.calls.some((c) => String(c[0]) === "1 of 2 messages couldn't be added: text is longer than this kind allows.")).toBe(true));
  });
});

describe("Re-attach", () => {
  it("a refused move is said, not left as an item that quietly stays", async () => {
    const { port } = mount(MAP);
    await outline();
    vi.spyOn(port, "reattach").mockResolvedValueOnce({ artifactId: MAP, version: 1, changed: false, summary: null, idMap: {}, loose: [], results: [{ index: 0, op: "move", route: "refused", code: "CAP_DEPTH", reason: "that is nested too deeply" }] });
    const tray = screen.getByTestId("loose-tray");
    await userEvent.click(within(tray).getAllByRole("button", { name: "Re-attach" })[0]!);
    await userEvent.click(await screen.findByRole("menuitem", { name: "Costs" }));
    await waitFor(() => expect(toasts.message.mock.calls.some((c) => String(c[0]) === "Couldn't re-attach that: that is nested too deeply.")).toBe(true));
    expect(head(port, MAP).loose.length).toBe(2);
  });
});
