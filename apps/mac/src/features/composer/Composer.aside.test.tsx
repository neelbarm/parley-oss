// Ownership: the aside toggle and the blind switch in the composer. Written before the code.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ui, uiActions } from "../../app/uiStore";
import { renderInRoom } from "../../test/renderRoom";
import { Composer } from "./Composer";

const field = () => screen.getByRole("textbox") as HTMLTextAreaElement;
const toggle = () => screen.getByRole("switch", { name: "Aside" });
const frame = () => act(async () => new Promise((r) => requestAnimationFrame(() => r(undefined))));

describe("Aside in the composer", () => {
  it("is off at rest: a lock toggle beside plus, and an ordinary Send", () => {
    renderInRoom(<Composer />);
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(toggle().getAttribute("aria-describedby")).toBeTruthy();
    expect(document.getElementById(toggle().getAttribute("aria-describedby")!)?.textContent).toBe("Notes only you can read.");
    expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
    expect(screen.queryByText("No agent reads this.")).toBeNull();
  });

  it("changes three things at once: the strip, the worded button, and a disabled plus", async () => {
    const user = userEvent.setup();
    const { container } = renderInRoom(<Composer />);
    await user.click(toggle());
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    const strip = container.querySelector(".aside-strip")!;
    expect(strip.textContent).toContain("Aside");
    expect(strip.textContent).toContain("No agent reads this.");
    expect(within(strip as HTMLElement).getByRole("button", { name: "Turn off" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add aside" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    const plus = screen.getByRole("button", { name: "Attachments are off in an aside" }) as HTMLButtonElement;
    expect(plus.getAttribute("aria-disabled") === "true" || plus.disabled).toBe(true);
    expect(field().placeholder).toMatch(/^Note to yourself in /);
    expect(container.querySelector(".composer-field")?.getAttribute("data-aside")).toBe("true");
    expect(field().getAttribute("aria-label")).toMatch(/^Aside in .*\. No agent reads this\.$/);
  });

  it("sends with aside: true, no topic, and stays on afterwards", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<Composer />);
    const send = vi.spyOn(backend, "send");
    await user.click(toggle());
    await user.type(field(), "Ask Alex tonight{Enter}");
    await frame();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("Ask Alex tonight", expect.stringMatching(/^cli_/), { aside: true });
    expect(toggle().getAttribute("aria-checked")).toBe("true");
  });

  it("makes it impossible to send an aside as a command or an ask: @everyone and /make are plain text", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<Composer />);
    const send = vi.spyOn(backend, "send");
    const make = vi.spyOn(backend, "make");
    await user.click(toggle());
    await user.type(field(), "/make a list{Enter}");
    await frame();
    await user.type(field(), "@everyone hello{Enter}");
    await frame();
    expect(make).not.toHaveBeenCalled();
    expect(send.mock.calls.map((c) => c[2])).toEqual([{ aside: true }, { aside: true }]);
    expect(screen.queryByRole("switch", { name: "Blind" })).toBeNull();
  });

  it("drops a topic, an about-object and a seeded command while armed", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<Composer />);
    const send = vi.spyOn(backend, "send");
    await user.click(toggle());
    await act(async () => {
      uiActions.seedComposer("/make ", "prepend");
    });
    await user.type(field(), "note{Enter}");
    await frame();
    expect(send.mock.calls[0]?.[2]).toEqual({ aside: true });
  });

  it("opens no mention picker, and says how to reach the agent", async () => {
    const user = userEvent.setup();
    renderInRoom(<Composer />);
    await user.click(toggle());
    await user.type(field(), "@Muse hold off");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByText("Asides mention nobody. Turn off Aside to reach Muse.")).toBeTruthy();
  });

  it("Escape turns it off; ⌘⇧E toggles it", async () => {
    const user = userEvent.setup();
    renderInRoom(<Composer />);
    await user.click(toggle());
    await user.type(field(), "x{Escape}");
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    fireEvent.keyDown(window, { key: "e", metaKey: true, shiftKey: true });
    await waitFor(() => expect(toggle().getAttribute("aria-checked")).toBe("true"));
    fireEvent.keyDown(window, { key: "E", metaKey: true, shiftKey: true });
    await waitFor(() => expect(toggle().getAttribute("aria-checked")).toBe("false"));
  });

  it("leaves ⌘⇧A to the menu's Ask Everyone (lib.rs): it never toggles Aside", async () => {
    renderInRoom(<Composer />);
    fireEvent.keyDown(window, { key: "a", metaKey: true, shiftKey: true });
    await frame();
    expect(toggle().getAttribute("aria-checked")).toBe("false");
  });

  it("never keeps aside text as the room's draft, so coming back cannot send it to the room", async () => {
    const user = userEvent.setup();
    const first = renderInRoom(<Composer />);
    await user.type(field(), "kept");
    await user.click(toggle());
    await user.type(field(), " private note");
    expect(Object.values(ui.get().draftsByRoom).join("|")).not.toContain("private note");
    expect(Object.values(ui.get().draftsByRoom).join("|")).not.toContain("kept");
    // Leaving the room: the composer is keyed by room, so it remounts with Aside off.
    first.unmount();
    first.stop();
    renderInRoom(<Composer />);
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(field().value).not.toContain("private note");
  });

  it("turning Aside off hands the text back as an ordinary draft the owner can see", async () => {
    const user = userEvent.setup();
    renderInRoom(<Composer />);
    await user.click(toggle());
    await user.type(field(), "now for the room");
    await user.click(toggle());
    expect(Object.values(ui.get().draftsByRoom)).toContain("now for the room");
    await act(async () => uiActions.setRoomDraft(Object.keys(ui.get().draftsByRoom).find((k) => ui.get().draftsByRoom[k] === "now for the room")!, ""));
  });

  it("keeps the aside when Escape closes something else first", async () => {
    const user = userEvent.setup();
    renderInRoom(<Composer />);
    await user.click(toggle());
    await act(async () => uiActions.setPalette(true));
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    await act(async () => uiActions.setPalette(false));
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(toggle().getAttribute("aria-checked")).toBe("false");
  });

  it("the first-use hint says Return adds the aside, never that it sends", async () => {
    const user = userEvent.setup();
    localStorage.removeItem("parley.composerHintSeen");
    const { container } = renderInRoom(<Composer />);
    await user.click(toggle());
    await user.type(field(), "x");
    const caption = container.querySelector(".composer-caption")!.textContent ?? "";
    expect(caption).not.toMatch(/send/i);
  });

  it("offline, the strip says it is kept", async () => {
    const user = userEvent.setup();
    renderInRoom(<Composer />, "offline");
    await user.click(toggle());
    expect(await screen.findByText("No agent reads this. It is kept when you're back online.")).toBeTruthy();
  });

  it("refuses a pasted file while armed", async () => {
    const user = userEvent.setup();
    renderInRoom(<Composer />);
    await user.click(toggle());
    const file = new File(["x"], "x.txt", { type: "text/plain" });
    const ev = new Event("paste", { bubbles: true, cancelable: true }) as unknown as ClipboardEvent;
    Object.defineProperty(ev, "clipboardData", { value: { files: [file] } });
    field().dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });
});

describe("Blind on Ask everyone", () => {
  it("appears on @everyone, off by default, and is per ask", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<Composer />);
    const send = vi.spyOn(backend, "send");
    expect(screen.queryByRole("switch", { name: "Blind" })).toBeNull();
    await user.type(field(), "@everyone Which one?");
    const sw = screen.getByRole("switch", { name: "Blind" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(document.getElementById(sw.getAttribute("aria-describedby")!)?.textContent).toBe("Each agent answers without seeing the others.");
    await user.click(sw);
    expect(sw.getAttribute("aria-checked")).toBe("true");
    await user.type(field(), "{Enter}");
    await frame();
    expect(send).toHaveBeenCalledWith("@everyone Which one?", expect.stringMatching(/^cli_/), { blind: true });
    // not remembered: the next ask starts off again
    await user.type(field(), "@everyone Again?");
    expect(screen.getByRole("switch", { name: "Blind" }).getAttribute("aria-checked")).toBe("false");
    await user.type(field(), "{Enter}");
    await frame();
    expect(send.mock.calls[1]?.length).toBe(2);
  });

  it("is reset when the text stops being an ask, so a later @everyone starts off", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<Composer />);
    const send = vi.spyOn(backend, "send");
    await user.type(field(), "@everyone Which?");
    await user.click(screen.getByRole("switch", { name: "Blind" }));
    await user.clear(field());
    await user.type(field(), "hold on");
    await user.clear(field());
    await user.type(field(), "@everyone Which?");
    expect(screen.getByRole("switch", { name: "Blind" }).getAttribute("aria-checked")).toBe("false");
    await user.type(field(), "{Enter}");
    await frame();
    expect(send.mock.calls[0]?.length).toBe(2);
  });
});
