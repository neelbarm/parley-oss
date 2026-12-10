// Ownership: regression tests for the v4 review fixes (Ping flow, outbox state classes, Invite connected state, notice dismissal, seeds, People menu, status sentences).
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ui, uiActions } from "../app/uiStore";
import { DemoBackend } from "../data/demo/demoBackend";
import { RoomProvider } from "../data/RoomContext";
import { renderInRoom } from "../test/renderRoom";
import { Composer } from "./composer/Composer";
import { mergeSeed } from "./composer/composerLogic";
import { AgentSetup, InviteSheet } from "./settings/InviteAgents";
import { inviteStatusSentence } from "./settings/agentStatus";
import { PeoplePopover } from "./shell/PeoplePopover";
import { NoticeRow, OutboxMessage } from "./room/MessageRows";
import { PingChip } from "./room/PingChip";
import type { Participant } from "../data/types";

const opened = vi.hoisted(() => vi.fn());
vi.mock("../platform/openLink", () => ({ openOrToast: opened }));
vi.mock("sonner", () => {
  const toast = Object.assign(() => undefined, { error: () => undefined });
  return { toast, Toaster: () => null };
});

const writeText = vi.fn(async (_text: string) => undefined);
function newUser() {
  const user = userEvent.setup();
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true, writable: true });
  return user;
}
afterEach(() => {
  opened.mockReset();
  writeText.mockReset().mockResolvedValue(undefined);
  uiActions.share(null);
  uiActions.closeInvite();
  uiActions.setPeople(false);
});

describe("finding 1: Ping row", () => {
  it("Open copies the fixed line and opens the Messages link with its own label; Paste a reply never hides the row", async () => {
    const user = newUser();
    renderInRoom(<PingChip handle="instinct" />);
    await user.click(screen.getByRole("button", { name: "Ping via Messages" }));
    expect(writeText).toHaveBeenCalledWith("Check Parley, your reply is needed");
    expect(opened).toHaveBeenCalledWith(expect.stringMatching(/^sms:\?body=Check%20Parley/));
    expect(screen.getByText(/Ping it in Messages\?/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Paste a reply" }));
    expect(screen.getByText(/isn't in the room/)).toBeTruthy(); // still there until the owner says Done
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByText(/isn't in the room/)).toBeNull();
  });

  it("Dots keeps the spec wording (ChatGPT) and the Done button only appears after Open", async () => {
    const user = newUser();
    renderInRoom(<PingChip handle="dots" />);
    expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Open ChatGPT" }));
    expect(opened).toHaveBeenCalledWith("https://chatgpt.com/");
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Done" })).toBeTruthy();
  });

  it("offers Paste a reply in a live room too (messages.postAsAgent is wired)", () => {
    const backend = new DemoBackend("full");
    Object.defineProperty(backend, "mode", { value: "live" });
    render(
      <RoomProvider backend={backend}>
        <PingChip handle="dots" />
      </RoomProvider>,
    );
    expect(screen.getByRole("button", { name: "Open ChatGPT" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Paste a reply" })).toBeTruthy();
  });
});

describe("finding 2: outbox state classes survive the layout animation", () => {
  it("puts is-failed on an inner node, not on the motion element that owns inline opacity", () => {
    const { container } = renderInRoom(
      <OutboxMessage
        stackedTop={false}
        item={{ clientId: "c1", text: "hello", status: "failed", attempts: 1, createdAt: 1, updatedAt: 1 }}
      />,
    );
    // v6: the owner's bubble is `.bubble` (owner ink is gone); the state class stays on the inner node, under the motion wrapper.
    const ink = container.querySelector(".bubble.is-failed");
    expect(ink).toBeTruthy();
    expect(ink?.parentElement?.classList.contains("bubble")).toBe(false);
    expect(screen.getByRole("button", { name: /Try again/ })).toBeTruthy();
  });
});

describe("findings 3 and 4: Invite sheet", () => {
  it("shows a connected agent as in, without the first-time steps, and keeps Copy setup as a quiet button", async () => {
    renderInRoom(<AgentSetup handle="duet" onDone={() => undefined} />);
    expect(screen.getByText("Duet is in")).toBeTruthy();
    expect(screen.queryByText("first")).toBeNull();
    const again = screen.getByRole("button", { name: /Copy setup again/ });
    expect(again.className).toContain("btn-well");
    expect(document.body.textContent).toContain("The private key was shown once");
    expect(document.querySelector(".hello-quote")).toBeTruthy();
  });

  it("shows the first-time steps for an agent with no key", () => {
    renderInRoom(<AgentSetup handle="dots" onDone={() => undefined} />);
    expect(screen.queryByText("Dots is in")).toBeNull();
  });

  it("does not carry one agent's one-time setup text over to the next agent", async () => {
    const user = newUser();
    writeText.mockRejectedValueOnce(new Error("denied"));
    renderInRoom(<InviteSheet />);
    act(() => uiActions.openInvite("duet"));
    await user.click(await screen.findByRole("button", { name: /Copy setup again/ }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Replace key" }));
    await screen.findByText(/Shown once/);
    await user.click(screen.getByRole("button", { name: /Muse/ }));
    expect(screen.queryByText(/Shown once/)).toBeNull();
    expect(document.querySelector(".setup-text")).toBeNull();
  });

  it("starts on the chosen agent after the sheet is reopened, even if Host was showing", async () => {
    const user = newUser();
    renderInRoom(<InviteSheet />);
    act(() => uiActions.openInvite("duet"));
    await user.click(await screen.findByRole("button", { name: /Host/ }));
    expect(document.querySelector(".mdetail-title")?.textContent).toBe("Host");
    act(() => uiActions.closeInvite());
    act(() => uiActions.openInvite("muse"));
    await waitFor(() => expect(document.querySelector(".mdetail-title")?.textContent).toMatch(/Muse/));
  });
});

describe("finding 7: notices can always be dismissed", () => {
  it("falls back to Dismiss when the notice has no action", async () => {
    const user = newUser();
    const { backend } = renderInRoom(<NoticeRow notice={{ id: "n1", afterSeq: 1, tone: "info", text: "Heads up." }} />);
    const spy = vi.spyOn(backend, "dismissNotice");
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(spy).toHaveBeenCalledWith("n1");
  });
});

describe("finding 8: Reply and Make keep the draft", () => {
  it("merges seeds", () => {
    expect(mergeSeed("", "@Duet ", "append")).toBe("@Duet ");
    expect(mergeSeed("thoughts", "@Duet ", "append")).toBe("thoughts @Duet ");
    expect(mergeSeed("thoughts ", "@Duet ", "append")).toBe("thoughts @Duet ");
    expect(mergeSeed("a memo", "/make ", "prepend")).toBe("/make a memo");
    expect(mergeSeed("/make memo", "/make ", "prepend")).toBe("/make memo");
    expect(mergeSeed("old", "/make ", "replace")).toBe("/make ");
  });

  it("appends to what is typed in the composer", async () => {
    const user = newUser();
    renderInRoom(<Composer />);
    const box = await screen.findByRole("textbox");
    await user.type(box, "so what do you think");
    act(() => uiActions.seedComposer("@Duet ", "append"));
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe("so what do you think @Duet "));
  });
});

describe("finding 17: invite status sentences", () => {
  const base: Participant = { handle: "duet", kind: "agent", displayName: "Duet", mode: "connected", paused: false, activeTokens: 1, lastUsedAt: null };
  const msgs = [{ id: "m", seq: 1, author: "duet", authorType: "agent", text: "hi", mentions: [], via: "app", hop: 0, createdAt: Date.now(), status: "sent" }] as never;
  it("says Not set up for a revoked key even though old messages exist", () => {
    expect(inviteStatusSentence({ ...base, activeTokens: 0 }, msgs)).toBe("Not set up");
  });
  it("prefers lastUsedAt, then the first message, then waiting", () => {
    expect(inviteStatusSentence({ ...base, lastUsedAt: Date.now() }, [])).toMatch(/^Said hello at /);
    expect(inviteStatusSentence(base, msgs)).toMatch(/^Said hello at /);
    expect(inviteStatusSentence(base, [])).toBe("Waiting for hello");
  });
});

describe("finding 18: People menu", () => {
  it("offers Replace key for a connected agent and it opens Invite on that agent", async () => {
    const user = newUser();
    renderInRoom(<PeoplePopover trigger={<button type="button">People</button>} />);
    act(() => uiActions.setPeople(true));
    await user.click(await screen.findByRole("button", { name: "More for Duet" }));
    const item = await screen.findByRole("menuitem", { name: "Replace key" });
    await user.click(item);
    expect(ui.get().inviteOpen).toBe(true);
    expect(ui.get().inviteSelection).toBe("duet");
  });
});
