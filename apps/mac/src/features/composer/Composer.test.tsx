// Ownership: composer keys (Enter / Shift+Enter / IME), mention picker, slash menu, pure trigger logic.
import fs from "node:fs";
import path from "node:path";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ui, uiActions } from "../../app/uiStore";
import { renderInRoom } from "../../test/renderRoom";
import { Composer } from "./Composer";
import { applyTrigger, detectTrigger, shouldSendOnKey } from "./composerLogic";

describe("composer logic", () => {
  it("detects @ and / triggers only where they belong", () => {
    expect(detectTrigger("hi @mu", 6)).toEqual({ kind: "mention", query: "mu", start: 3 });
    expect(detectTrigger("a@mu", 4)).toBeNull();
    expect(detectTrigger("/ma", 3)).toEqual({ kind: "slash", query: "ma", start: 0 });
    expect(detectTrigger("x /ma", 5)).toBeNull();
  });
  it("replaces the trigger with the handle and a space", () => {
    const t = detectTrigger("hi @mu", 6);
    expect(t && applyTrigger("hi @mu", 6, t, "@Muse")).toEqual({ text: "hi @Muse ", caret: 9 });
  });
  it("never sends during IME composition or with Shift", () => {
    expect(shouldSendOnKey({ key: "Enter", shiftKey: false })).toBe(true);
    expect(shouldSendOnKey({ key: "Enter", shiftKey: true })).toBe(false);
    expect(shouldSendOnKey({ key: "Enter", shiftKey: false, isComposing: true })).toBe(false);
    expect(shouldSendOnKey({ key: "Enter", shiftKey: false, keyCode: 229 })).toBe(false);
  });
});

describe("<Composer />", () => {
  it("Enter sends, Shift+Enter adds a newline", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<Composer />);
    const send = vi.spyOn(backend, "send");
    const box = screen.getByRole("textbox", { name: "Message the room" });
    await user.type(box, "line one{Shift>}{Enter}{/Shift}line two");
    expect((box as HTMLTextAreaElement).value).toBe("line one\nline two");
    expect(send).not.toHaveBeenCalled();
    await user.type(box, "{Enter}");
    await act(async () => new Promise((r) => requestAnimationFrame(() => r(undefined))));
    expect(send).toHaveBeenCalledWith("line one\nline two", expect.stringMatching(/^cli_/));
    expect((box as HTMLTextAreaElement).value).toBe("");
  });

  it("does not send while an IME composition is active", () => {
    const { backend } = renderInRoom(<Composer />);
    const send = vi.spyOn(backend, "send");
    const box = screen.getByRole("textbox", { name: "Message the room" });
    fireEvent.change(box, { target: { value: "にほん" } });
    fireEvent.keyDown(box, { key: "Enter", keyCode: 229, isComposing: true });
    expect(send).not.toHaveBeenCalled();
  });

  it("opens the mention picker on @, arrows move the highlight, Enter inserts", async () => {
    const user = userEvent.setup();
    renderInRoom(<Composer />);
    const box = screen.getByRole("textbox", { name: "Message the room" });
    await user.type(box, "hey @");
    const options = screen.getAllByRole("option");
    expect(options.length).toBeGreaterThanOrEqual(5);
    expect(options[0]!.getAttribute("aria-selected")).toBe("true");
    await user.keyboard("{ArrowDown}");
    expect(screen.getAllByRole("option")[1]!.getAttribute("aria-selected")).toBe("true");
    const label = screen.getAllByRole("option")[1]!.querySelector(".picker-label")!.textContent!;
    await user.keyboard("{Enter}");
    expect((box as HTMLTextAreaElement).value).toBe(`hey ${label} `);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("Escape closes the picker without changing text", async () => {
    const user = userEvent.setup();
    renderInRoom(<Composer />);
    const box = screen.getByRole("textbox", { name: "Message the room" });
    await user.type(box, "@d");
    expect(screen.getByRole("listbox")).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect((box as HTMLTextAreaElement).value).toBe("@d");
  });

  it("slash menu offers /make and /ask", async () => {
    const user = userEvent.setup();
    renderInRoom(<Composer />);
    await user.type(screen.getByRole("textbox", { name: "Message the room" }), "/");
    const labels = screen.getAllByRole("option").map((o) => o.querySelector(".picker-label")?.textContent);
    expect(labels).toEqual(["/make", "/ask"]);
  });

  it("Send is disabled (not hidden) when empty", () => {
    renderInRoom(<Composer />);
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("the mention picker names each agent with its dot and presence sentence, and no emoji or tool names", async () => {
    const user = userEvent.setup();
    renderInRoom(<Composer />);
    await user.type(screen.getByRole("textbox", { name: "Message the room" }), "@");
    const list = screen.getByRole("listbox", { name: "Mention someone" });
    const rows = Array.from(list.querySelectorAll<HTMLElement>(".picker-row"));
    expect(rows.length).toBeGreaterThanOrEqual(5);
    for (const r of rows.filter((x) => x.querySelector(".picker-label")?.textContent !== "@everyone")) {
      expect(r.querySelector(".dot")).toBeTruthy();
    }
    expect(list.textContent).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it("shows the offline strip in the slot (copy as built) and keeps Send enabled for typed text: sending queues", async () => {
    const user = userEvent.setup();
    renderInRoom(<Composer />, "offline");
    const strip = await screen.findByRole("status");
    expect(strip.textContent).toMatch(/^You're offline\. .*when you're back\.$/);
    await user.type(screen.getByRole("textbox", { name: "Message the room" }), "hi");
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("measures the composer and dock heights, updates on resize, and sits in the column below the thread (no overlay, no edges)", () => {
    let roCallback: ResizeObserverCallback | null = null;
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: ResizeObserverCallback) {
          roCallback = cb;
        }
        observe = observe;
        unobserve = vi.fn();
        disconnect = disconnect;
      },
    );

    const { container } = renderInRoom(<Composer />);
    const host = container as HTMLElement;
    const wrap = container.querySelector<HTMLElement>(".composer-wrap")!;
    const dock = container.querySelector<HTMLElement>(".composer-dock")!;
    expect(wrap).toBeTruthy();
    expect(dock).toBeTruthy();

    Object.defineProperty(wrap, "offsetHeight", { configurable: true, value: 84 });
    Object.defineProperty(dock, "offsetHeight", { configurable: true, value: 42 });

    act(() => {
      if (roCallback) roCallback([], {} as ResizeObserver);
    });
    expect(host.style.getPropertyValue("--composer-h")).toBe("84px");
    expect(host.style.getPropertyValue("--composer-dock-h")).toBe("42px");
    expect(host.style.getPropertyValue("--composer-bottom")).toBe("14px");

    Object.defineProperty(wrap, "offsetHeight", { configurable: true, value: 112 });
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(host.style.getPropertyValue("--composer-h")).toBe("112px");

    // The Mac composer is solid and in flow under the thread; nothing scrolls under it, so there are no edges.
    const composerCss = fs.readFileSync(path.resolve(__dirname, "../../styles/composer.css"), "utf8");
    expect(composerCss).not.toMatch(/backdrop-filter|edge-bottom|glass/);
    const threadCss = fs.readFileSync(path.resolve(__dirname, "../../styles/thread.css"), "utf8");
    expect(threadCss).not.toMatch(/backdrop-filter|edge-bottom|glass|::after\s*\{[^}]*gradient/);

    const threadTsx = fs.readFileSync(path.resolve(__dirname, "../room/Thread.tsx"), "utf8");
    expect(threadTsx).toContain("initialScrollAtEnd");
    expect(threadTsx).not.toContain("initialScrollIndex={rows.length - 1}");

    vi.unstubAllGlobals();
  });
});

describe("Ask about it: the message goes out about the object", () => {
  const seedAbout = (roomId: string | null) => act(() => uiActions.seedComposer("About “Food, mostly local”: ", "append", { artifactId: "live-map-1", roomId, quote: "About “Food, mostly local”:" }));
  const flush = () => act(async () => new Promise((r) => requestAnimationFrame(() => r(undefined))));

  it("sends aboutArtifactId with the question, once", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<Composer />);
    const send = vi.spyOn(backend, "send");
    seedAbout(backend.getState().currentRoomId);
    const box = screen.getByRole("textbox", { name: "Message the room" }) as HTMLTextAreaElement;
    await waitFor(() => expect(box.value).toBe("About “Food, mostly local”: "));
    await user.type(box, "is this too much?{Enter}");
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("About “Food, mostly local”: is this too much?", expect.stringMatching(/^cli_/), { aboutArtifactId: "live-map-1" });
    // The next message is just a message.
    await user.type(box, "thanks{Enter}");
    await flush();
    expect(send.mock.calls[1]).toEqual(["thanks", expect.stringMatching(/^cli_/)]);
  });

  it("leaves the object off once the owner has taken the quoted words out, and off a room the object is not in", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<Composer />);
    const send = vi.spyOn(backend, "send");
    seedAbout(backend.getState().currentRoomId);
    const box = screen.getByRole("textbox", { name: "Message the room" }) as HTMLTextAreaElement;
    await waitFor(() => expect(box.value).not.toBe(""));
    fireEvent.change(box, { target: { value: "a different thought" } });
    await user.type(box, "{Enter}");
    await flush();
    expect(send.mock.calls[0]).toEqual(["a different thought", expect.stringMatching(/^cli_/)]);
    seedAbout("room-elsewhere");
    await waitFor(() => expect(box.value).toContain("About"));
    await user.type(box, "hm{Enter}");
    await flush();
    expect(send.mock.calls[1]![2]).toBeUndefined();
    expect(ui.get().composerSeed).toBeNull();
  });
});
