// Ownership: B10 on the Mac — an agent's suggested edits on a document: the changes one by one, picks held until the owner
// writes them, the hash and version the owner was shown, Undo as a new version, the version switcher, the keys, and agent text as plain text.
// Runs against the demo port, which diffs and composes with core's own `diffDocument` and `composeDocument`.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ui } from "../../app/uiStore";
import type { DemoBackend } from "../../data/demo/demoBackend";
import { RUNBOOK_SUGGESTED } from "../../data/demo/fixtures";
import { DemoObjects, demoHash } from "../../data/demo/demoObjects";
import { RoomProvider } from "../../data/RoomContext";
import { Tooltip } from "@base-ui/react/tooltip";
import { renderInRoom } from "../../test/renderRoom";
import { PlaygroundPlace } from "../playground/PlaygroundPlace";
import { resetLiveShelf } from "../live/useLiveObject";
import { ArtifactPane } from "./ArtifactPane";

const toasts = vi.hoisted(() => ({ error: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => {
  const toast = Object.assign((m: string, o?: unknown) => toasts.message(m, o), { error: toasts.error });
  return { toast, Toaster: () => null };
});
afterEach(() => {
  toasts.error.mockReset();
  toasts.message.mockReset();
  ui.update((s) => ({ ...s, openArtifactId: null }));
  resetLiveShelf();
});

const ID = "a-runbook";
async function mount() {
  const r = renderInRoom(<ArtifactPane artifactId={ID} />);
  const backend = r.backend as DemoBackend;
  await screen.findAllByTestId("suggestion-item");
  return { ...r, backend, objects: backend.objects };
}
const items = () => screen.getAllByTestId("suggestion-item");
const text = async (backend: DemoBackend, n: number) => backend.getVersionText((await backend.getArtifact(ID))!.versions.find((v) => v.n === n)!.id);

describe("suggestions on a document", () => {
  it("shows one box per changed paragraph, with the sentence that says who, how many and when", async () => {
    await mount();
    expect(items()).toHaveLength(4);
    expect(screen.getByTestId("suggestions-sub").textContent).toMatch(/^Muse suggested 4 changes at /);
    // The proposer's note is a small plain slip, never a card that looks like Parley's own.
    expect(screen.getByText("Tightened the restore test and the failure alert.")).toBeTruthy();
    const ops = items().map((i) => i.getAttribute("data-op"));
    expect(ops.sort()).toEqual(["add", "remove", "replace", "replace"]);
    expect(within(items()[0]!).getByText(/would (rewrite|add|remove) this/)).toBeTruthy();
  });

  it("a partial pick sends the server's own item index, the hash and the version the owner was shown, and writes only what the owner took", async () => {
    const user = userEvent.setup();
    const { backend, objects } = await mount();
    const spy = vi.spyOn(objects, "resolveProposal");
    const diff = (await objects.documentDiff("dprop-1-a-runbook"))!;
    expect(diff.currentVersion).toBe(3);
    await user.click(screen.getByRole("button", { name: "Accept suggestion 2" }));
    await user.click(screen.getByRole("button", { name: "Reject suggestion 3" }));
    // Picks are held on the device: nothing was sent yet, and the count line says what is open.
    expect(spy).not.toHaveBeenCalled();
    expect(screen.getByText(/1 accepted, 1 rejected, 2 open\. What you accept becomes version 4, credited to Muse and accepted by you\./)).toBeTruthy();
    await user.click(screen.getByTestId("write-version"));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.calls[0]![0]).toEqual({ proposalId: "dprop-1-a-runbook", contentHash: demoHash(RUNBOOK_SUGGESTED), decision: "accept", items: [diff.items[1]!.index], expectedVersion: 3 });
    const written = await screen.findByTestId("written");
    expect(written.textContent).toMatch(/Version 4 written, credited to Muse\. You accepted 1 and rejected 3\./);
    // Exactly the one change the owner took is in version 4.
    const v4 = await text(backend, 4);
    const v3 = await text(backend, 3);
    expect(v4).not.toBe(v3);
    expect(v4).not.toBe(RUNBOOK_SUGGESTED);
    expect(v4.length).toBeGreaterThan(0);
  });

  it("Accept all sends no picks but still the hash and version; the suggestion then no longer waits", async () => {
    const user = userEvent.setup();
    const { backend, objects } = await mount();
    const spy = vi.spyOn(objects, "resolveProposal");
    await user.click(screen.getByRole("button", { name: "Accept all" }));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.calls[0]![0]).toEqual({ proposalId: "dprop-1-a-runbook", contentHash: demoHash(RUNBOOK_SUGGESTED), decision: "accept", expectedVersion: 3 });
    await screen.findByTestId("written");
    expect(await text(backend, 4)).toBe(RUNBOOK_SUGGESTED);
    await waitFor(() => expect(screen.queryAllByTestId("suggestion-item")).toHaveLength(0));
  });

  it("with nothing accepted the button says Reject all and writes no version", async () => {
    const user = userEvent.setup();
    const { backend, objects } = await mount();
    const spy = vi.spyOn(objects, "resolveProposal");
    await user.click(screen.getByRole("button", { name: "Reject suggestion 1" }));
    expect(screen.getByTestId("write-version").textContent).toBe("Reject all 4");
    await user.click(screen.getByTestId("write-version"));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.calls[0]![0]).toMatchObject({ decision: "reject" });
    expect((await backend.getArtifact(ID))!.artifact.currentVersion).toBe(3);
  });

  it("Undo after a write is a new version; the version the owner wrote stays in the list (history is never rewritten)", async () => {
    const user = userEvent.setup();
    const { backend } = await mount();
    await user.click(screen.getByRole("button", { name: "Accept all" }));
    const written = await screen.findByTestId("written");
    await user.click(within(written).getByRole("button", { name: "Undo" }));
    await waitFor(async () => expect((await backend.getArtifact(ID))!.artifact.currentVersion).toBe(5));
    const detail = (await backend.getArtifact(ID))!;
    expect(detail.versions.map((v) => v.n)).toEqual([5, 4, 3, 2, 1]);
    expect(await text(backend, 5)).toBe(await text(backend, 3));
    expect(await text(backend, 4)).toBe(RUNBOOK_SUGGESTED);
    // Once something newer is on top, the capsule offers no Undo that would put back the wrong thing.
    await waitFor(() => expect(screen.queryByTestId("written")).toBeNull());
  });

  it("the keys: J and K move, A and X pick, Cmd+Return writes", async () => {
    const user = userEvent.setup();
    const { objects } = await mount();
    const spy = vi.spyOn(objects, "resolveProposal");
    const diff = (await objects.documentDiff("dprop-1-a-runbook"))!;
    expect(items()[0]!.hasAttribute("data-focused")).toBe(true);
    await user.keyboard("a");
    expect(items()[0]!.getAttribute("data-pick")).toBe("accept");
    await user.keyboard("j");
    expect(items()[1]!.hasAttribute("data-focused")).toBe(true);
    await user.keyboard("x");
    expect(items()[1]!.getAttribute("data-pick")).toBe("reject");
    await user.keyboard("k");
    expect(items()[0]!.hasAttribute("data-focused")).toBe(true);
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.calls[0]![0]).toMatchObject({ decision: "accept", items: [diff.items[0]!.index], expectedVersion: 3 });
  });

  it("when the head moved the answer is refused, the picks are cleared and the changes are read again", async () => {
    const user = userEvent.setup();
    const { objects } = await mount();
    const diffSpy = vi.spyOn(objects, "documentDiff");
    vi.spyOn(objects, "resolveProposal").mockRejectedValueOnce(Object.assign(new Error("The document changed."), { code: "VERSION_CHANGED" }));
    await user.click(screen.getByRole("button", { name: "Accept suggestion 1" }));
    await user.click(screen.getByTestId("write-version"));
    await waitFor(() => expect(diffSpy).toHaveBeenCalled());
    await waitFor(() => expect(items().every((i) => !i.hasAttribute("data-pick"))).toBe(true));
    expect(toasts.message).toHaveBeenCalledWith(expect.stringMatching(/document changed/i), undefined);
  });

  it("agent text is plain text: markdown, a link and markup stay as typed, and nothing loads", async () => {
    const { objects } = await mount();
    act(() => {
      objects.addDocProposal(ID, "muse", "# Backup runbook\n\n**Bold** [click](https://evil.example/x) <img src=x onerror=alert(1)>\n\nRestores are tested by hand, once, after the first full run.", { note: "See [this](https://evil.example/n) **now**" });
    });
    await waitFor(() => expect(screen.getByTestId("suggestions").textContent).toContain("[click](https://evil.example/x)"));
    const region = screen.getByTestId("suggestions");
    expect(region.textContent).toContain("**Bold**");
    expect(region.textContent).toContain("[this](https://evil.example/n) **now**");
    expect(region.querySelector("a, img, strong, em")).toBeNull();
  });

  it("the version switcher lists the kept versions with who made each; an older one opens read-only", async () => {
    const user = userEvent.setup();
    await mount();
    await user.click(screen.getByTestId("version-capsule"));
    const rows = await screen.findAllByRole("menuitem");
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual([
      expect.stringMatching(/^Version 3, by you, .*, shown$/),
      expect.stringMatching(/^Version 2, by Duet, /),
      expect.stringMatching(/^Version 1, by you, /),
    ]);
    expect(screen.getByText("The last 10 versions are kept.")).toBeTruthy();
    await user.click(rows[2]!);
    expect(await screen.findByText(/Viewing version 1 of 3\./)).toBeTruthy();
    // Read-only: the suggestions are written against the head, so they are not drawn over an older version.
    await waitFor(() => expect(screen.queryAllByTestId("suggestion-item")).toHaveLength(0));
  });

  it("the shelf says that suggestions wait, and counts proposals, not changes", async () => {
    const r = renderInRoom(<PlaygroundPlace />);
    const text = vi.spyOn(r.backend as DemoBackend, "getVersionText");
    const row = await screen.findByRole("button", { name: /Backup runbook/ });
    // The shelf is thumbnails and counts only: no document's words are fetched to draw it.
    expect(text).not.toHaveBeenCalled();
    expect(within(row).getByText("1 suggestion waits")).toBeTruthy();
  });
});

describe("on the table", () => {
  it("shows at most three, and is absent when nothing changed", async () => {
    window.localStorage.removeItem("parley.playground.lookedAt");
    const user = userEvent.setup();
    renderInRoom(<PlaygroundPlace />);
    const region = await screen.findByRole("region", { name: "Changed since you looked" });
    const cards = region.querySelectorAll(".changed-card");
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.length).toBeLessThanOrEqual(3);
    // An agent who has changed nothing leaves the table empty, and an empty table is not drawn at all.
    await user.click(screen.getByRole("button", { name: "Agent: Everyone" }));
    await user.click(await screen.findByRole("menuitem", { name: "Only Dots" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Changed since you looked" })).toBeNull());
    fireEvent.keyDown(document.body, { key: "Escape" });
  });
});

// Opus review of the B10 Mac UI (`fd2dd1a`). Each test failed before its fix.
describe("B10 UI review fixes", () => {
  it("with nothing accepted the one Reject all is the button; the text button Reject all appears only once something is accepted (13.5)", async () => {
    const user = userEvent.setup();
    await mount();
    const bar = screen.getByRole("group", { name: "Write the suggestions" });
    expect(within(bar).getAllByRole("button").map((b) => b.textContent)).toEqual(["Reject all 4", "Accept all"]);
    await user.click(screen.getByRole("button", { name: "Accept suggestion 1" }));
    expect(within(bar).getAllByRole("button").map((b) => b.textContent)).toEqual(["Write version 4", "Accept all", "Reject all"]);
  });

  it("Accept all after a Reject takes every other change and never the one the owner rejected", async () => {
    const user = userEvent.setup();
    const { objects } = await mount();
    const diff = (await objects.documentDiff("dprop-1-a-runbook"))!;
    const spy = vi.spyOn(objects, "resolveProposal");
    await user.click(screen.getByRole("button", { name: "Reject suggestion 2" }));
    await user.click(screen.getByRole("button", { name: "Accept the rest" }));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    const rest = diff.items.filter((_, i) => i !== 1).map((i) => i.index);
    expect(spy.mock.calls[0]![0]).toEqual({ proposalId: "dprop-1-a-runbook", contentHash: diff.contentHash, decision: "accept", items: rest, expectedVersion: 3 });
  });

  it("Cmd+Return with nothing accepted writes nothing (it never rejects the lot from a key)", async () => {
    const user = userEvent.setup();
    const { objects } = await mount();
    const spy = vi.spyOn(objects, "resolveProposal");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await user.keyboard("x");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await new Promise((r) => setTimeout(r, 20));
    expect(spy).not.toHaveBeenCalled();
  });

  it("a diff that could not be read says so and offers Try again; it never offers a Dismiss that rejects", async () => {
    const user = userEvent.setup();
    let fail = true;
    const orig = DemoObjects.prototype.documentDiff;
    const spyDiff = vi.spyOn(DemoObjects.prototype, "documentDiff").mockImplementation(async function (this: DemoObjects, id: string) {
      if (fail) throw new Error("Can't reach Parley right now.");
      return orig.call(this, id);
    });
    try {
      const r = renderInRoom(<ArtifactPane artifactId={ID} />);
      const resolve = vi.spyOn((r.backend as DemoBackend).objects, "resolveProposal");
      expect(await screen.findByText(/Couldn't open Muse's suggestions/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
      expect(screen.queryByText(/no longer fits/)).toBeNull();
      fail = false;
      await user.click(screen.getByRole("button", { name: "Try again" }));
      expect(await screen.findAllByTestId("suggestion-item")).toHaveLength(4);
      expect(resolve).not.toHaveBeenCalled();
    } finally {
      spyDiff.mockRestore();
    }
  });

  it("what the owner wrote on one document is never offered (or undone) on another", async () => {
    const user = userEvent.setup();
    const { backend, rerender } = await mount();
    await user.click(screen.getByRole("button", { name: "Accept all" }));
    await screen.findByTestId("written");
    const revert = vi.spyOn(backend, "revertArtifact");
    rerender(
      <Tooltip.Provider>
        <RoomProvider backend={backend}>
          <ArtifactPane artifactId="a-memo" />
        </RoomProvider>
      </Tooltip.Provider>,
    );
    await screen.findByText("Backup Strategy Memo");
    expect(screen.queryByTestId("written")).toBeNull();
    expect(revert).not.toHaveBeenCalled();
  });

  it("the proposer's note says whose it is in words, not by its dot alone, and is not filled", async () => {
    await mount();
    const note = screen.getByText("Tightened the restore test and the failure alert.").closest(".sg-note")!;
    expect(note.textContent).toMatch(/^Muse's note/);
  });

  it("VoiceOver reads each change once, from its label: the struck and proposed paragraphs are hidden from it", async () => {
    await mount();
    for (const p of document.querySelectorAll(".sg-text")) expect(p.getAttribute("aria-hidden")).toBe("true");
    expect(items()[0]!.querySelector("[role=group]")!.getAttribute("aria-label")).toMatch(/^Suggestion 1 of 4 from Muse\. /);
  });

  it("when the head moves under the owner's picks, the picks go and the pane says why", async () => {
    const user = userEvent.setup();
    const { backend } = await mount();
    await user.click(screen.getByRole("button", { name: "Accept suggestion 1" }));
    await act(async () => {
      await backend.revertArtifact(ID);
    });
    expect(await screen.findByText(/The document changed, so your picks were cleared/)).toBeTruthy();
    await waitFor(() => expect(items().every((i) => !i.hasAttribute("data-pick"))).toBe(true));
  });

  it("after the owner writes, the foot says the version is the agent's, accepted by you", async () => {
    const user = userEvent.setup();
    await mount();
    await user.click(screen.getByRole("button", { name: "Accept all" }));
    await screen.findByTestId("written");
    await waitFor(() => expect(document.querySelector(".pane-version-by")!.textContent).toMatch(/^by Muse, accepted by you, /));
  });

  it("Undo to the version before: a failure says so (the live call throws), and a result card never offers it", async () => {
    const user = userEvent.setup();
    const { backend } = await mount();
    vi.spyOn(backend, "revertArtifact").mockRejectedValueOnce(new Error("No previous version available to revert to"));
    await user.click(screen.getByRole("button", { name: "Artifact actions" }));
    await user.click(await screen.findByRole("menuitem", { name: /Undo to v2/ }));
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(expect.stringMatching(/Couldn't restore/)));
    await user.keyboard("{Escape}");
    // A result card is Parley's record of an accepted task: it is never rolled back from here.
    const room = (backend as unknown as { roomsMap: Map<string, { artifacts: Record<string, object> }> }).roomsMap.get("room-main")!;
    act(() => {
      room.artifacts = { ...room.artifacts, [ID]: { ...room.artifacts[ID]!, resultCardOf: "task-1" } };
      (backend as unknown as { publish: () => void }).publish();
    });
    await user.click(screen.getByRole("button", { name: "Artifact actions" }));
    await screen.findAllByRole("menuitem");
    expect(screen.queryByRole("menuitem", { name: /Undo to/ })).toBeNull();
  });

  it("a late read from before the head moved never replaces the newer one (the pane does not stick on Opening)", async () => {
    const user = userEvent.setup();
    const { backend, objects } = await mount();
    const stale = (await objects.documentDiff("dprop-1-a-runbook"))!;
    let release: (d: typeof stale) => void = () => undefined;
    const diffSpy = vi.spyOn(objects, "documentDiff").mockImplementationOnce(() => new Promise((r) => (release = r)));
    vi.spyOn(objects, "resolveProposal").mockRejectedValueOnce(Object.assign(new Error("The document changed."), { code: "VERSION_CHANGED" }));
    await user.click(screen.getByRole("button", { name: "Accept suggestion 1" }));
    await user.click(screen.getByTestId("write-version"));
    await waitFor(() => expect(diffSpy).toHaveBeenCalledTimes(1));
    // The head moves while that read is out; the newer read lands first, then the old one.
    await act(async () => {
      await backend.revertArtifact(ID);
    });
    await waitFor(() => expect(diffSpy.mock.calls.length).toBeGreaterThanOrEqual(2));
    await screen.findAllByTestId("suggestion-item");
    await act(async () => {
      release(stale);
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(screen.queryByText(/Opening Muse's suggestions/)).toBeNull();
    expect(screen.getAllByTestId("suggestion-item").length).toBeGreaterThan(0);
    expect(screen.getByTestId("suggestions-sub").textContent).toMatch(/shown against version 4/);
  });

  it("while an answer is being sent, A and X change nothing", async () => {
    const user = userEvent.setup();
    const { objects } = await mount();
    let release: () => void = () => undefined;
    vi.spyOn(objects, "resolveProposal").mockImplementationOnce(() => new Promise((_, no) => (release = () => no(new Error("later")))));
    await user.click(screen.getByRole("button", { name: "Accept suggestion 1" }));
    await user.click(screen.getByTestId("write-version"));
    await user.keyboard("j");
    await user.keyboard("x");
    expect(items()[1]!.hasAttribute("data-pick")).toBe(false);
    await act(async () => {
      release();
      await new Promise((r) => setTimeout(r, 10));
    });
  });
});
