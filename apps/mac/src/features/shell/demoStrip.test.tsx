// Ownership: the demo strip — demo mode is impossible to miss (the owner once accepted results in demo, and nothing reached the server).
// Demo shows a persistent strip in Parley's own words with "Pair this Mac"; a paired, live session never shows it.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Tooltip } from "@base-ui/react/tooltip";
import { describe, expect, it, vi } from "vitest";
import { DemoBackend } from "../../data/demo/demoBackend";
import { RoomProvider } from "../../data/RoomContext";
import { AppShell } from "./AppShell";
import { demoStripNav, leaveDemoUrl } from "./DemoStrip";

vi.mock("sonner", () => {
  const toast = Object.assign(() => undefined, { error: () => undefined });
  return { toast, Toaster: () => null };
});

function mount(mode: "demo" | "live") {
  const backend = new DemoBackend("full", 0, null);
  // A paired session is a live backend; the shell reads only `mode` to decide (everything else here is the demo fixture).
  if (mode === "live") Object.defineProperty(backend, "mode", { value: "live" });
  backend.start();
  render(
    <Tooltip.Provider>
      <RoomProvider backend={backend}>
        <AppShell />
      </RoomProvider>
    </Tooltip.Provider>,
  );
  return backend;
}

describe("the demo strip", () => {
  it("demo: a strip at the top says nothing reaches the owner's agents, and Pair this Mac leaves demo for the pairing screen", async () => {
    const user = userEvent.setup();
    const go = vi.spyOn(demoStripNav, "go").mockImplementation(() => undefined);
    mount("demo");
    const strip = await screen.findByRole("region", { name: "Demo" });
    expect(strip.textContent).toContain("Demo — nothing here reaches your agents.");
    // First in the window, above the sidebar and the room.
    expect(document.querySelector(".app")!.firstElementChild).toBe(strip);
    await user.click(screen.getByRole("button", { name: "Pair this Mac" }));
    expect(go).toHaveBeenCalledTimes(1);
    expect(new URL(go.mock.calls[0]![0]).searchParams.has("demo")).toBe(false);
  });

  it("a paired, live session never shows it", async () => {
    mount("live");
    await screen.findByRole("navigation", { name: /./ }).catch(() => undefined);
    expect(screen.queryByRole("region", { name: "Demo" })).toBeNull();
    expect(screen.queryByText(/nothing here reaches your agents/)).toBeNull();
    expect(document.querySelector(".app")!.hasAttribute("data-demo")).toBe(false);
  });

  it("leaving demo drops only the demo switches and keeps the rest of the address", () => {
    expect(leaveDemoUrl("http://localhost:1420/?demo=1&state=full&room=main#x")).toBe("http://localhost:1420/#x");
    expect(leaveDemoUrl("tauri://localhost/?demo=1")).toBe("tauri://localhost/");
  });
});
