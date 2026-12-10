// Ownership: the live objects UI on the Mac — every action through its keyboard path, the switch off, one press one call, agent
// text as plain text, Loose, proposals with per-item picks, history scrub and restore, and requests. Runs against the demo port, which
// runs the real core engine.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ui, uiActions } from "../../app/uiStore";
import type { DemoBackend } from "../../data/demo/demoBackend";
import { renderInRoom } from "../../test/renderRoom";
import { PlaygroundPlace } from "../playground/PlaygroundPlace";
import { LivePage } from "./LivePage";
import { resetLiveShelf } from "./useLiveObject";
import { indent, moveWithin, outdent, plain } from "./liveModel";
import { moveListRow, moveToNeighbourColumn } from "./LiveSession";
import { PickBar } from "./PickBar";

const toasts = vi.hoisted(() => ({ error: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => {
  const toast = Object.assign((m: string, o?: unknown) => toasts.message(m, o), { error: toasts.error });
  return { toast, Toaster: () => null };
});
afterEach(() => {
  toasts.error.mockReset();
  toasts.message.mockReset();
  ui.update((s) => ({ ...s, openArtifactId: null, newLive: null, pickedMessages: [] }));
  resetLiveShelf();
});

const MAP = "live-map-1";
const BOARD = "live-board-2";
const LIST = "live-list-3";

function mount(id: string) {
  const r = renderInRoom(<LivePage artifactId={id} />);
  return { ...r, port: (r.backend as DemoBackend).objects };
}
const byText = (t: string) => screen.getByText(t, { selector: "span, p, b" });
const nodeWith = (text: string) => byText(text).closest<HTMLElement>("[data-node-id]")!;
async function ready() {
  await screen.findByTestId("live-page");
}
const head = (port: DemoBackend["objects"], id: string) => port.peek(id).doc;

describe("the switch", () => {
  it("offers no New map, board or list while off, and does while on", async () => {
    const { backend } = renderInRoom(<PlaygroundPlace />);
    const objects = (backend as DemoBackend).objects;
    await userEvent.click(await screen.findByRole("button", { name: "New" }));
    expect(screen.queryByRole("menuitem", { name: /Map…/ })).toBeNull();
    await userEvent.keyboard("{Escape}");
    await act(async () => objects.setEnabled(true));
    // The switch reaches the menu through a subscription, so under load the first menu can open before it does: open it again
    // until it shows the three (one wait for the switch, not a race against it).
    await waitFor(
      async () => {
        if (!screen.queryByRole("menu")) await userEvent.click(screen.getByRole("button", { name: "New" }));
        // All three in the same pass: under load the menu can close between separate checks.
        const all = [/Map…/, /Board…/, /List…/].every((name) => screen.queryByRole("menuitem", { name }));
        if (!all) {
          await userEvent.keyboard("{Escape}");
          throw new Error("the New menu does not offer a map, board and list yet");
        }
      },
      { timeout: 8000, interval: 100 },
    );
  }, 15000);

  it("an existing object still opens with the switch off", async () => {
    mount(MAP);
    await ready();
    expect(screen.getByRole("heading", { name: "Kyoto, five days" })).toBeTruthy();
  });
});

describe("map keys", () => {
  it("Tab adds a child, Return commits and opens the next, Escape ends it", async () => {
    const { port } = mount(MAP);
    await ready();
    await userEvent.click(screen.getByRole("radio", { name: "Outline" }));
    const food = nodeWith("Food, mostly local");
    food.focus();
    const before = head(port, MAP).nodes.length;
    await userEvent.keyboard("{Tab}");
    const input = await screen.findByLabelText("New thought");
    await userEvent.type(input, "Ramen near the hotel{Enter}");
    await waitFor(() => expect(head(port, MAP).nodes.length).toBe(before + 1));
    const added = head(port, MAP).nodes.find((n) => n.text === "Ramen near the hotel")!;
    expect(added.author).toBe("owner");
    expect(added.parentId).toBe(head(port, MAP).nodes.find((n) => n.text === "Food, mostly local")!.id);
    // Return committed and opened the next draft; Escape drops it without writing.
    const next = await screen.findByLabelText("New thought");
    await userEvent.type(next, "{Escape}");
    expect(screen.queryByLabelText("New thought")).toBeNull();
    expect(head(port, MAP).nodes.length).toBe(before + 1);
  });

  it("an empty draft writes nothing", async () => {
    const { port } = mount(MAP);
    await ready();
    await userEvent.click(screen.getByRole("radio", { name: "Outline" }));
    nodeWith("Stay").focus();
    const v = head(port, MAP).version;
    await userEvent.keyboard("{Enter}");
    await userEvent.type(await screen.findByLabelText("New thought"), "   {Enter}");
    expect(head(port, MAP).version).toBe(v);
  });

  it("Space edits in place and Return rewords; it keeps the original author", async () => {
    const { port } = mount(MAP);
    await ready();
    await userEvent.click(screen.getByRole("radio", { name: "Outline" }));
    const n = nodeWith("Nishiki Market on day two");
    n.focus();
    await userEvent.keyboard(" ");
    const input = await screen.findByLabelText("Edit text");
    await userEvent.clear(input);
    await userEvent.type(input, "Nishiki Market early{Enter}");
    await waitFor(() => expect(head(port, MAP).nodes.some((x) => x.text === "Nishiki Market early")).toBe(true));
    const w = head(port, MAP).nodes.find((x) => x.text === "Nishiki Market early")!;
    expect(w.author).toBe("muse");
    expect(w.textBy).toBe("owner");
    // The second dot (the owner's words on Muse's paper) is drawn.
    expect(document.querySelector(`[data-node-id="${w.id}"] .lv-second`)).not.toBeNull();
  });

  it("Delete removes with no confirm, offers Undo, and ⌘Z restores", async () => {
    const { port } = mount(MAP);
    await ready();
    await userEvent.click(screen.getByRole("radio", { name: "Outline" }));
    const n = nodeWith("Coffee on the Philosopher's Path");
    n.focus();
    const v = head(port, MAP).version;
    await userEvent.keyboard("{Delete}");
    await waitFor(() => expect(head(port, MAP).nodes.some((x) => x.text.startsWith("Coffee"))).toBe(false));
    expect(screen.queryByRole("dialog")).toBeNull();
    const call = toasts.message.mock.calls.find((c) => c[0] === "Removed");
    expect(call?.[1]).toMatchObject({ duration: 6000, action: { label: "Undo" } });
    await userEvent.keyboard("{Meta>}z{/Meta}");
    await waitFor(() => expect(head(port, MAP).nodes.some((x) => x.text.startsWith("Coffee"))).toBe(true));
    expect(head(port, MAP).version).toBe(v + 2);
  });

  it("Undo refuses when an agent has written since, so it never wipes their work", async () => {
    const { port } = mount(MAP);
    await ready();
    await userEvent.click(screen.getByRole("radio", { name: "Outline" }));
    nodeWith("Coffee on the Philosopher's Path").focus();
    await userEvent.keyboard("{Delete}");
    await waitFor(() => expect(head(port, MAP).nodes.some((x) => x.text.startsWith("Coffee"))).toBe(false));
    await act(async () => void port.agentBatch(MAP, "muse", [{ op: "add", temp_id: "a", parent_id: null, text: "Muse came by" }]));
    const v = head(port, MAP).version;
    await userEvent.keyboard("{Meta>}z{/Meta}");
    expect(head(port, MAP).version).toBe(v);
    expect(toasts.message.mock.calls.some((c) => String(c[0]).includes("Something changed since"))).toBe(true);
  });

  it("two presses of the same act while one is in flight are one call", async () => {
    const { port } = mount(MAP);
    await ready();
    await userEvent.click(screen.getByRole("radio", { name: "Outline" }));
    const edit = vi.spyOn(port, "edit");
    const n = nodeWith("Coffee on the Philosopher's Path");
    n.focus();
    fireEvent.keyDown(n, { key: "Delete" });
    fireEvent.keyDown(n, { key: "Delete" });
    await waitFor(() => expect(head(port, MAP).nodes.some((x) => x.text.startsWith("Coffee"))).toBe(false));
    expect(edit).toHaveBeenCalledTimes(1);
    expect(edit.mock.calls[0]![0].clientId).toBeTruthy();
  });

  it("⌥↑ moves among siblings, ⌥→ indents, ⌥← outdents, M opens Move under", async () => {
    const { port } = mount(MAP);
    await ready();
    await userEvent.click(screen.getByRole("radio", { name: "Outline" }));
    const kids = () => head(port, MAP).nodes.filter((n) => n.parentId === head(port, MAP).nodes.find((p) => p.text === "Getting around")!.id).sort((a, b) => a.order - b.order).map((n) => n.text);
    const before = kids();
    const last = nodeWith(before[before.length - 1]!);
    last.focus();
    await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
    await waitFor(() => expect(kids()[before.length - 2]).toBe(before[before.length - 1]));
    nodeWith(before[before.length - 1]!).focus();
    await userEvent.keyboard("{Alt>}{ArrowRight}{/Alt}");
    await waitFor(() => {
      const n = head(port, MAP).nodes.find((x) => x.text === before[before.length - 1])!;
      expect(head(port, MAP).nodes.find((p) => p.id === n.parentId)!.text).not.toBe("Getting around");
    });
    nodeWith(before[before.length - 1]!).focus();
    await userEvent.keyboard("{Alt>}{ArrowLeft}{/Alt}");
    await waitFor(() => {
      const n = head(port, MAP).nodes.find((x) => x.text === before[before.length - 1])!;
      expect(head(port, MAP).nodes.find((p) => p.id === n.parentId)!.text).toBe("Getting around");
    });
    nodeWith("Stay").focus();
    await userEvent.keyboard("m");
    expect(await screen.findByRole("menu", { name: "Move under" })).toBeTruthy();
  });

  it("← collapses a branch and → opens it", async () => {
    mount(MAP);
    await ready();
    await userEvent.click(screen.getByRole("radio", { name: "Outline" }));
    const stay = nodeWith("Stay");
    stay.focus();
    await userEvent.keyboard("{ArrowLeft}");
    await waitFor(() => expect(stay.getAttribute("aria-expanded")).toBe("false"));
    expect(screen.queryByText("Two nights near the station first")).toBeNull();
    await userEvent.keyboard("{ArrowRight}");
    await waitFor(() => expect(screen.getByText("Two nights near the station first")).toBeTruthy());
  });
});

describe("pure move rules", () => {
  it("moveWithin, indent and outdent make the ops the engine takes", () => {
    const { port } = mount(MAP);
    const doc = head(port, MAP);
    const stay = doc.nodes.find((n) => n.text === "Stay")!;
    expect(moveWithin(doc, stay.id, -1).ops[0]).toMatchObject({ op: "move", id: stay.id });
    expect(indent(doc, stay.id).ops[0]).toMatchObject({ op: "move", id: stay.id });
    const top = doc.nodes.filter((n) => n.parentId === null).sort((a, b) => a.order - b.order)[0]!;
    expect(indent(doc, top.id).refuse).toMatch(/nothing above/);
    expect(outdent(doc, top.id).refuse).toMatch(/already at the top/);
    expect(moveWithin(doc, top.id, -1).ops).toEqual([]);
  });
});

describe("agent text", () => {
  it("is plain text: no markdown, no links, no markup", async () => {
    const { port } = mount(MAP);
    await ready();
    await userEvent.click(screen.getByRole("radio", { name: "Outline" }));
    await act(async () =>
      void port.agentBatch(MAP, "duet", [{ op: "add", temp_id: "a", parent_id: null, text: "**bold** [x](https://evil.example) <img src=x onerror=alert(1)>", note: "see <b>this</b>" }]),
    );
    const row = await screen.findByText(/\*\*bold\*\*/);
    expect(row.textContent).toContain("[x](https://evil.example)");
    expect(row.textContent).toContain("<img src=x");
    const page = screen.getByTestId("live-page");
    expect(page.querySelector("a, img, strong, em")).toBeNull();
    expect(page.querySelector(".lv-outline b")).toBeNull();
  });

  it("strips control and bidi characters before anything is drawn", () => {
    const out = plain("Safe\u202Etxet\u0007");
    expect(out.includes("\u202E") || out.includes("\u0007")).toBe(false);
  });
});

describe("rings, Mark seen, arrivals", () => {
  it("shows the notice with a clause and Mark seen clears rings; selecting one clears its ring only", async () => {
    const { port } = mount(MAP);
    await ready();
    await userEvent.click(screen.getByRole("radio", { name: "Outline" }));
    const notice = screen.getByTestId("notice-row");
    expect(notice.textContent).toMatch(/added/);
    const n0 = head(port, MAP).unseen.length;
    await userEvent.click(nodeWith("Nishiki Market on day two"));
    await waitFor(() => expect(head(port, MAP).unseen.length).toBe(n0 - 1));
    await userEvent.click(within(notice).getByRole("button", { name: "Mark seen" }));
    await waitFor(() => expect(head(port, MAP).unseen.length).toBe(0));
    expect(screen.queryByTestId("notice-row")).toBeNull();
    // Mark seen never clears Loose.
    expect(head(port, MAP).loose.length).toBe(2);
  });

  it("a batch that lands while the owner watches arrives marked; the first paint does not", async () => {
    const { port } = mount(MAP);
    await ready();
    await userEvent.click(screen.getByRole("radio", { name: "Outline" }));
    expect(document.querySelector("[data-arriving]")).toBeNull();
    await act(async () => void port.agentBatch(MAP, "muse", [{ op: "add", temp_id: "a", parent_id: null, text: "Fresh from Muse" }]));
    await waitFor(() => expect(nodeWith("Fresh from Muse").hasAttribute("data-arriving")).toBe(true));
    expect(screen.getByTestId("announce").textContent).toMatch(/Muse/);
  });
});

describe("Loose", () => {
  it("Re-attach puts the item under a place the owner picks, in the owner's name", async () => {
    const { port } = mount(MAP);
    await ready();
    await userEvent.click(screen.getByRole("radio", { name: "Outline" }));
    const tray = screen.getByTestId("loose-tray");
    expect(tray.textContent).toMatch(/Instinct added 2 under a branch you removed/);
    await userEvent.click(within(tray).getAllByRole("button", { name: "Re-attach" })[0]!);
    await userEvent.click(await screen.findByRole("menuitem", { name: "Costs" }));
    await waitFor(() => expect(head(port, MAP).loose.length).toBe(1));
    const moved = head(port, MAP).nodes.find((n) => n.text === "Check the visa date")!;
    expect(moved.author).toBe("instinct");
    expect(head(port, MAP).nodes.find((n) => n.id === moved.parentId)?.text).toBe("Costs");
  });

  it("Discard has no confirm and offers Undo; Discard both empties the tray and the tray leaves", async () => {
    const { port } = mount(MAP);
    await ready();
    await userEvent.click(screen.getByRole("radio", { name: "Outline" }));
    await userEvent.click(within(screen.getByTestId("loose-tray")).getByRole("button", { name: "Discard both" }));
    await waitFor(() => expect(head(port, MAP).loose.length).toBe(0));
    expect(screen.queryByTestId("loose-tray")).toBeNull();
    expect(toasts.message.mock.calls.find((c) => c[0] === "Discarded")?.[1]).toMatchObject({ action: { label: "Undo" } });
  });

  it("R on a focused loose item opens Re-attach under; Delete discards it", async () => {
    const { port } = mount(MAP);
    await ready();
    const item = within(screen.getByTestId("loose-tray")).getAllByRole("group")[0]!;
    item.focus();
    await userEvent.keyboard("r");
    expect(await screen.findByRole("menu", { name: "Re-attach under" })).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    item.focus();
    await userEvent.keyboard("{Delete}");
    await waitFor(() => expect(head(port, MAP).loose.length).toBe(1));
  });
});

describe("proposals", () => {
  it("a one-item proposal answers at once with the picked item and the hash the owner was shown", async () => {
    const { port } = mount(MAP);
    await ready();
    await userEvent.click(screen.getByRole("radio", { name: "Outline" }));
    const p = port.peek(MAP).proposals.find((x) => x.author === "instinct")!;
    const spy = vi.spyOn(port, "resolveProposal");
    const row = (await screen.findAllByTestId("proposal-row")).find((r) => r.textContent?.includes("Higashiyama"))!;
    await userEvent.click(within(row).getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.calls[0]![0]).toEqual({ proposalId: p.id, contentHash: p.contentHash, decision: "accept", items: [0] });
    await waitFor(() => expect(head(port, MAP).nodes.some((n) => n.text.includes("Higashiyama"))).toBe(true));
    // Accepting a reword keeps the original author's paper and credits the proposer.
    expect(head(port, MAP).nodes.find((n) => n.text.includes("Higashiyama"))!.author).toBe("owner");
  });

  it("with several items the picks are held, then one write carries them", async () => {
    const { port } = mount(MAP);
    await ready();
    await act(async () =>
      void port.agentBatch(MAP, "muse", [
        { op: "edit", id: head(port, MAP).nodes.find((n) => n.text === "Stay")!.id, text: "Where to sleep" },
        { op: "edit", id: head(port, MAP).nodes.find((n) => n.text === "Costs")!.id, text: "Money" },
      ]),
    );
    await userEvent.click(screen.getByRole("button", { name: "Changes" }));
    const pane = await screen.findByTestId("changes-pane");
    const block = within(pane).getAllByTestId("proposal-block").find((b) => b.textContent?.includes("Muse"))!;
    const spy = vi.spyOn(port, "resolveProposal");
    const accepts = within(block).getAllByRole("button", { name: "Accept" });
    await userEvent.click(accepts[1]!);
    expect(spy).not.toHaveBeenCalled();
    await userEvent.click(within(block).getByRole("button", { name: "Write 1 picked" }));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.calls[0]![0].items).toEqual([1]);
    expect(spy.mock.calls[0]![0].decision).toBe("accept");
    await waitFor(() => expect(head(port, MAP).nodes.some((n) => n.text === "Money")).toBe(true));
    expect(head(port, MAP).nodes.some((n) => n.text === "Where to sleep")).toBe(false);
  });

  it("Reject all sends a reject; a closed proposal on retry is not shown as a failure", async () => {
    const { port } = mount(MAP);
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "Changes" }));
    const pane = await screen.findByTestId("changes-pane");
    const block = within(pane).getAllByTestId("proposal-block")[0]!;
    await userEvent.click(within(block).getByRole("button", { name: "Reject all" }));
    await waitFor(() => expect(port.peek(MAP).proposals.length).toBe(1));
    expect(toasts.error).not.toHaveBeenCalled();
  });
});

describe("history", () => {
  it("[ steps into the past read-only; Restore this writes a new version; Escape goes back to now", async () => {
    const { port } = mount(MAP);
    await ready();
    const v = head(port, MAP).version;
    await userEvent.click(screen.getByRole("radio", { name: "Outline" }));
    fireEvent.keyDown(document.body, { key: "[" });
    expect(await screen.findByText(/of/, { selector: ".lv-vlabel" })).toBeTruthy();
    expect(screen.getByTestId("dateline").textContent).toMatch(/as .* left it at/);
    expect(screen.queryByRole("button", { name: "Mark seen" })).toBeNull();
    // Editing keys do nothing in the past.
    const n = document.querySelector<HTMLElement>('[role="treeitem"]')!;
    n.focus();
    await userEvent.keyboard("{Delete}");
    expect(head(port, MAP).version).toBe(v);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Back to now" })).toBeNull());
    fireEvent.keyDown(document.body, { key: "[" });
    fireEvent.keyDown(document.body, { key: "[" });
    await userEvent.click(await screen.findByRole("button", { name: "Restore this" }));
    await waitFor(() => expect(head(port, MAP).version).toBe(v + 1));
    expect(port.peek(MAP).changes.at(-1)!.summary).toMatch(/You restored version/);
    expect(toasts.message.mock.calls.find((c) => c[0] === "Restored")?.[1]).toMatchObject({ action: { label: "Undo" } });
  });
});

describe("requests", () => {
  it("shows the waiting sentence with the usual gap line and Cancel closes it", async () => {
    const { port } = mount(MAP);
    await ready();
    await userEvent.click(screen.getByRole("radio", { name: "Outline" }));
    const line = (await screen.findAllByTestId("waiting-line"))[0]!;
    expect(line.textContent).toMatch(/Asked Muse to expand Food, mostly local at .*(usually checks in|not checked in often enough)/);
    await userEvent.click(within(line).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByTestId("waiting-line")).toBeNull());
    let rows: unknown[] = [];
    port.watchRequests(MAP, (r) => (rows = r))();
    expect((rows as Array<{ status: string }>)[0]!.status).toBe("cancelled");
  });

  it("Ask Duet to expand from the menu makes one request, however many taps", async () => {
    const { port } = mount(BOARD);
    await ready();
    const spy = vi.spyOn(port, "createRequest");
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    const item = await screen.findByRole("menuitem", { name: /Ask Duet to expand it/ });
    await userEvent.dblClick(item);
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(spy.mock.calls.length).toBeLessThanOrEqual(1);
  });
});

describe("board", () => {
  it("⌥→ moves a card to the next column; ⌥↓ within; M offers Move to with the columns", async () => {
    const { port } = mount(BOARD);
    await ready();
    const doc = () => head(port, BOARD);
    const colOf = (text: string) => doc().nodes.find((n) => n.id === doc().nodes.find((c) => c.text === text)!.parentId)!.text;
    const card = document.querySelector<HTMLElement>(`[data-card-id="${doc().nodes.find((n) => n.text === "Change my address with the bank")!.id}"]`)!;
    card.focus();
    expect(colOf("Change my address with the bank")).toBe("To do");
    await userEvent.keyboard("{Alt>}{ArrowRight}{/Alt}");
    await waitFor(() => expect(colOf("Change my address with the bank")).toBe("Doing"));
    document.querySelector<HTMLElement>(`[data-card-id="${doc().nodes.find((n) => n.text === "Change my address with the bank")!.id}"]`)!.focus();
    await userEvent.keyboard("m");
    const menu = await screen.findByRole("menu", { name: "Move to" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Done" }));
    await waitFor(() => expect(colOf("Change my address with the bank")).toBe("Done"));
  });

  it("Return on a card adds below it; adding a column is the owner's", async () => {
    const { port } = mount(BOARD);
    await ready();
    const id = head(port, BOARD).nodes.find((n) => n.text === "Deposit paid")!.id;
    document.querySelector<HTMLElement>(`[data-card-id="${id}"]`)!.focus();
    await userEvent.keyboard("{Enter}");
    await userEvent.type(await screen.findByLabelText("New card"), "Hand back keys");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(head(port, BOARD).nodes.some((n) => n.text === "Hand back keys")).toBe(true));
    const cols = head(port, BOARD).nodes.filter((n) => n.parentId === null).length;
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: /Add a column/ }));
    await userEvent.type(await screen.findByLabelText("New column"), "Someday{Enter}");
    await waitFor(() => expect(head(port, BOARD).nodes.filter((n) => n.parentId === null).length).toBe(cols + 1));
  });

  it("pure: the neighbour column keeps the place, and ends clamp", () => {
    const { port } = mount(BOARD);
    const doc = head(port, BOARD);
    const card = doc.nodes.find((n) => n.text === "Change my address with the bank")!;
    expect(moveToNeighbourColumn(doc, card.id, 1).ops[0]).toMatchObject({ op: "move", id: card.id });
    expect(moveToNeighbourColumn(doc, card.id, -1).ops).toEqual([]);
  });
});

describe("list", () => {
  it("Space ticks, Return adds below, E edits, ⌥↓ reorders", async () => {
    const { port } = mount(LIST);
    await ready();
    const doc = () => head(port, LIST);
    const row = (t: string) => document.querySelector<HTMLElement>(`[data-row-id="${doc().nodes.find((n) => n.text === t)!.id}"]`)!;
    row("Pay the council tax").focus();
    await userEvent.keyboard(" ");
    await waitFor(() => expect(doc().nodes.find((n) => n.text === "Pay the council tax")!.done).toBe(true));
    row("Pay the council tax").focus();
    await userEvent.keyboard("e");
    const input = await screen.findByLabelText("Edit row");
    await userEvent.clear(input);
    await userEvent.type(input, "Pay the tax{Enter}");
    await waitFor(() => expect(doc().nodes.some((n) => n.text === "Pay the tax")).toBe(true));
    row("Pay the tax").focus();
    await userEvent.keyboard("{Enter}");
    await userEvent.type(await screen.findByLabelText("New row"), "Post the form{Enter}");
    await waitFor(() => expect(doc().nodes.some((n) => n.text === "Post the form")).toBe(true));
    await userEvent.keyboard("{Escape}");
    const before = doc().nodes.filter((n) => n.parentId === doc().nodes.find((s) => s.text === "This week")!.id).sort((a, b) => a.order - b.order).map((n) => n.text);
    row(before[0]!).focus();
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await waitFor(() => {
      const now = doc().nodes.filter((n) => n.parentId === doc().nodes.find((s) => s.text === "This week")!.id).sort((a, b) => a.order - b.order).map((n) => n.text);
      expect(now[1]).toBe(before[0]);
    });
  });

  it("a row crosses into the next section at the end of its own", () => {
    const { port } = mount(LIST);
    const doc = head(port, LIST);
    const week = doc.nodes.find((n) => n.text === "This week")!;
    const last = doc.nodes.filter((n) => n.parentId === week.id).sort((a, b) => a.order - b.order).at(-1)!;
    const later = doc.nodes.find((n) => n.text === "Later")!;
    expect(moveListRow(doc, last.id, 1).ops[0]).toMatchObject({ op: "move", id: last.id, parent_id: later.id, after_id: null });
  });
});

describe("start a map from messages", () => {
  it("opens the sheet with each message as a thought on the speaker's paper", async () => {
    const { backend } = renderInRoom(<PickBar />);
    await act(async () => (backend as DemoBackend).objects.setEnabled(true));
    const msgs = backend.getState().messages.filter((m) => m.text.trim().length > 0).slice(0, 2);
    act(() => msgs.forEach((m) => uiActions.togglePickedMessage(m.id)));
    await userEvent.click(await screen.findByRole("button", { name: /Start a map from these/ }));
    const seed = ui.get().newLive!;
    expect(seed.kind).toBe("map");
    expect(seed.seed!.map((s) => s.author)).toEqual(msgs.map((m) => m.author));
    expect(seed.originMessageId).toBe(msgs[0]!.id);
  });
});
