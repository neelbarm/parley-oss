// Ownership: the two owner switches (Settings → Labs) and Keep from agents — behaviour against the demo's port.
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { uiActions } from "../../app/uiStore";
import { renderInRoom } from "../../test/renderRoom";
import { ArtifactCard } from "../artifacts/ArtifactCard";
import { ArtifactPane } from "../artifacts/ArtifactPane";
import { LabsSection, AGENT_READS_SENTENCE } from "../settings/LabsSection";
import { KEEP_LABELS } from "./keepFromAgents";

const toasts = vi.hoisted(() => ({ error: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => {
  const toast = Object.assign((m: string) => toasts.message(m), { error: toasts.error });
  return { toast, Toaster: () => null };
});
afterEach(() => {
  toasts.error.mockReset();
  toasts.message.mockReset();
  uiActions.openArtifact(null);
});

describe("the owner switches", () => {
  it("both start off, and say what turning them on means", async () => {
    renderInRoom(<LabsSection />);
    const tasks = await screen.findByRole("switch", { name: "Work on tasks together" });
    const reads = screen.getByRole("switch", { name: "Read your documents" });
    await waitFor(() => expect(tasks.getAttribute("aria-checked")).toBe("false"));
    expect(reads.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText(AGENT_READS_SENTENCE)).toBeTruthy();
    expect(screen.getByText(/While this is off, agents can't take task turns; tasks already running wait until you turn it back on\./)).toBeTruthy();
  });

  it("turning each on reaches the port, and the switch follows the answer", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<LabsSection />);
    const setTasks = vi.spyOn(backend.tasks!, "setEnabled");
    const setReads = vi.spyOn(backend.tasks!, "setAgentReads");
    await user.click(await screen.findByRole("switch", { name: "Work on tasks together" }));
    expect(setTasks).toHaveBeenCalledWith(true);
    await user.click(screen.getByRole("switch", { name: "Read your documents" }));
    expect(setReads).toHaveBeenCalledWith(true);
    await waitFor(() => expect(screen.getByRole("switch", { name: "Work on tasks together" }).getAttribute("aria-checked")).toBe("true"));
    await waitFor(() => expect(screen.getByRole("switch", { name: "Read your documents" }).getAttribute("aria-checked")).toBe("true"));
  });

  it("a refused change puts the old value back and says why in the server's words", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<LabsSection />);
    vi.spyOn(backend.tasks!, "setEnabled").mockRejectedValue(new Error("Only the owner can change this."));
    await user.click(await screen.findByRole("switch", { name: "Work on tasks together" }));
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith("Only the owner can change this."));
    expect(screen.getByRole("switch", { name: "Work on tasks together" }).getAttribute("aria-checked")).toBe("false");
  });
});

describe("Keep from agents", () => {
  it("is in the viewer's menu on a text document, toggles, and shows the quiet mark", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(<ArtifactPane artifactId="a-memo" />);
    const setKeep = vi.spyOn(backend.tasks!, "setKeep");
    expect(screen.queryByTestId("kept-mark")).toBeNull();
    await user.click(await screen.findByRole("button", { name: "Artifact actions" }));
    await user.click(await screen.findByRole("menuitem", { name: KEEP_LABELS.keep }));
    expect(setKeep).toHaveBeenCalledWith("a-memo", true);
    await waitFor(() => expect(screen.getByTestId("kept-mark").textContent).toContain(KEEP_LABELS.mark));
    await user.click(screen.getByRole("button", { name: "Artifact actions" }));
    expect(await screen.findByRole("menuitem", { name: KEEP_LABELS.release })).toBeTruthy();
  });

  it("is on the card's menu, and the card carries the mark while it is on", async () => {
    const user = userEvent.setup();
    const { backend, container } = renderInRoom(<ArtifactCard artifactId="a-memo" />);
    await backend.tasks!.setKeep("a-memo", false);
    const card = await waitFor(() => {
      const el = container.querySelector(".artifact-card");
      if (!el) throw new Error("no card");
      return el as HTMLElement;
    });
    await act(async () => {
      card.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 40 }));
    });
    const menu = await screen.findByRole("menu");
    await user.click(within(menu).getByRole("menuitem", { name: KEEP_LABELS.keep }));
    await waitFor(() => expect(screen.getByTestId("kept-mark")).toBeTruthy());
  });

  it("is not offered on a picture", async () => {
    const { container } = renderInRoom(<ArtifactCard artifactId="a-photo" />);
    await new Promise((r) => setTimeout(r, 20));
    expect(container.querySelector(".artifact-card")).toBeTruthy();
    expect(screen.queryByTestId("kept-mark")).toBeNull();
  });
});
