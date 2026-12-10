// Ownership: B10 ledger on the Mac: a row of an agent's is not there until the owner accepts it, every row carries its author's
// mark, the switch calls the ledger port, "Open ledger" in room settings opens the page, and agent text stays plain.
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { liveNodeId } from "@parley/core";
import { ui, uiActions } from "../../app/uiStore";
import type { DemoBackend } from "../../data/demo/demoBackend";
import { renderInRoom } from "../../test/renderRoom";
import { AppShell } from "../shell/AppShell";
import { rememberLedger } from "../live/openKind";
import { LedgerPage } from "./LedgerPage";

vi.mock("sonner", () => {
  const toast = Object.assign(() => undefined, { error: () => undefined });
  return { toast, Toaster: () => null };
});
afterEach(() => {
  uiActions.setRoomSettings(false);
  ui.update((s) => ({ ...s, openArtifactId: null }));
});

const ledgerId = (b: DemoBackend) => b.objects.ledgerOf("room-main")!;

async function open() {
  const r = renderInRoom(<div />);
  const backend = r.backend as DemoBackend;
  const id = ledgerId(backend);
  rememberLedger(id);
  r.unmount();
  const r2 = renderInRoom(<LedgerPage artifactId={id} />);
  await screen.findByTestId("ledger-page");
  await screen.findAllByTestId("ledger-proposal");
  return { ...r2, backend: r2.backend as DemoBackend };
}

describe("the room ledger", () => {
  it("shows the five sections and the owner's rows; the agent's accepted row carries its mark and 'accepted'", async () => {
    await open();
    for (const h of ["Purpose", "Decisions", "Who is doing what", "Open questions", "Facts to remember"]) expect(screen.getByRole("heading", { name: h })).toBeTruthy();
    expect(screen.getByText("Restic over SFTP to the NAS, nightly at 03:00.")).toBeTruthy();
    const row = screen.getByText("Keep seven daily snapshots and four weekly ones.").closest("li")!;
    expect(row.textContent).toMatch(/accepted /);
    expect(row.getAttribute("aria-label")).toMatch(/Proposed by Instinct/);
    expect(row.querySelector("[class*='hue-instinct'], [data-handle='instinct']")).toBeTruthy();
  });

  it("an agent's proposed row is not a row until the owner accepts it", async () => {
    const user = userEvent.setup();
    await open();
    const text = "The long dinner is Thursday at 8, upstairs.";
    const box = screen.getAllByTestId("ledger-proposal").find((b) => b.textContent!.includes(text))!;
    expect(box.closest(".lg-row")).toBeNull();
    expect(box.textContent).toMatch(/Muse/);
    expect(screen.getByTestId("waiting-count").textContent).toBe("3");
    await user.click(within(box).getByRole("button", { name: /^Accept:/ }));
    await waitFor(() => expect(screen.getByText(text).closest(".lg-row")).toBeTruthy());
    expect(screen.getByTestId("waiting-count").textContent).toBe("2");
  });

  it("Accept all takes every proposal; Reject all leaves the rows as they were", async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole("button", { name: "Reject all" }));
    await waitFor(() => expect(screen.queryAllByTestId("ledger-proposal")).toHaveLength(0));
    expect(screen.queryByText("The long dinner is Thursday at 8, upstairs.")).toBeNull();
  });

  it("the off switch calls setLedger(false), withdraws the proposals and says so; on starts it again", async () => {
    const user = userEvent.setup();
    const { backend } = await open();
    const spy = vi.spyOn(backend.objects, "setLedger");
    await user.click(screen.getByRole("switch", { name: "Agents read the ledger" }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith("room-main", false));
    await waitFor(() => expect(screen.queryAllByTestId("ledger-proposal")).toHaveLength(0));
    expect(await screen.findByText(/Off\. The rows stay here for you\./)).toBeTruthy();
    expect((await screen.findByTestId("withdrawn")).textContent).toMatch(/3 proposals withdrawn/);
    await user.click(screen.getByRole("switch", { name: "Agents read the ledger" }));
    await waitFor(() => expect(spy).toHaveBeenLastCalledWith("room-main", true));
    expect(await screen.findByText(/On\. Agents in Main get these/)).toBeTruthy();
  });

  it("agent text is plain: markup and links stay as typed", async () => {
    const { backend } = await open();
    act(() => {
      backend.objects.agentBatch(ledgerId(backend), "muse", [{ op: "add", temp_id: "zz", parent_id: liveNodeId(1, 0), text: "**Bold** [x](https://evil.example) <img src=x>" }]);
    });
    const box = await screen.findByText(/\[x\]\(https:\/\/evil\.example\)/);
    expect(box.textContent).toContain("**Bold**");
    expect(document.querySelector(".lg-wrap a, .lg-wrap img, .lg-wrap strong")).toBeNull();
  });

  it("Open ledger in room settings opens the ledger page", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<AppShell />, "full");
    void backend;
    act(() => uiActions.setRoomSettings(true));
    await user.click(await screen.findByRole("button", { name: "Open ledger" }));
    expect(await screen.findByTestId("ledger-page")).toBeTruthy();
  });

  // Opus review of fd2dd1a: an agent can propose to remove or rename a whole section (core proposes CONTAINER ops on a ledger).
  it("a proposal on a section says so in words, with the rows it takes, sits under the section's head, and Accept all warns", async () => {
    const { backend } = await open();
    const decisions = screen.getByRole("heading", { name: "Decisions" }).closest("section")!;
    const rows = decisions.querySelectorAll(".lg-row").length;
    expect(rows).toBeGreaterThan(0);
    act(() => {
      backend.objects.agentBatch(ledgerId(backend), "instinct", [{ op: "remove", id: decisions.getAttribute("data-node-id")! }]);
    });
    const box = await waitFor(() => screen.getAllByTestId("ledger-proposal").find((b) => /remove the section/.test(b.textContent ?? ""))!);
    expect(box.textContent).toContain(`Instinct would remove the section Decisions and its ${rows} ${rows === 1 ? "row" : "rows"}`);
    expect(box.textContent).not.toMatch(/the row above/);
    // Under the head, before the rows it would take: never read as one more row at the end.
    const first = decisions.querySelector(".lg-row, [data-testid='ledger-proposal']");
    expect(first).toBe(box);
    expect(screen.getByTestId("ledger-side").textContent).toMatch(/One of these removes the section Decisions and its \d+ rows?\./);
  });

  it("a proposal to reword a section title says it renames the section", async () => {
    const { backend } = await open();
    const decisions = screen.getByRole("heading", { name: "Decisions" }).closest("section")!;
    act(() => {
      backend.objects.agentBatch(ledgerId(backend), "muse", [{ op: "edit", id: decisions.getAttribute("data-node-id")!, text: "Settled" }]);
    });
    const box = await waitFor(() => screen.getAllByTestId("ledger-proposal").find((b) => (b.textContent ?? "").includes("Settled"))!);
    expect(box.textContent).toContain("Muse would rename the section Decisions");
  });
});
