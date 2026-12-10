// Ownership: v6 look checks for the shell and the shared overlays — banned faces and devices, the destructive confirm
// (no primary; Return does not confirm; Escape cancels), one primary otherwise, destructive menu items last, the seat's dot shape.
import fs from "node:fs";
import path from "node:path";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ConfirmDialog, type ConfirmRequest } from "../../ui/ConfirmDialog";
import { ContextMenu } from "../../ui/ContextMenu";
import { seatShape } from "./seatDot";

const OWN = [
  "features/shell/AppShell.tsx",
  "features/shell/Sidebar.tsx",
  "features/shell/TopBar.tsx",
  "features/shell/PeoplePopover.tsx",
  "features/shell/seatDot.ts",
  "features/palette/CommandPalette.tsx",
  "ui/controls.tsx",
  "ui/ContextMenu.tsx",
  "ui/ConfirmDialog.tsx",
  "styles/shell.css",
  "app/motion.ts",
  "app/App.tsx",
];

const request = (over: Partial<ConfirmRequest> = {}): ConfirmRequest => ({
  title: "Remove Duet?",
  description: "Duet loses access right away.",
  confirmLabel: "Remove",
  run: () => undefined,
  ...over,
});

describe("shell look", () => {
  it("uses no banned face, device or effect", () => {
    for (const rel of OWN) {
      const src = fs.readFileSync(path.resolve(__dirname, "../..", rel), "utf8");
      expect(src, rel).not.toMatch(/Newsreader|Instrument|Doto|serif|italic|backdrop-filter|font-family-read|font-family-count|slip|glass|gradient/i);
    }
  });
});

describe("confirm dialog (9.3)", () => {
  it("a destructive confirm has no primary: the danger label is a secondary button, Cancel is focused, Return cancels", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    render(<ConfirmDialog request={request()} busy={false} onCancel={onCancel} onConfirm={onConfirm} />);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.querySelector(".btn-primary")).toBeNull();
    const confirm = within(dialog).getByRole("button", { name: "Remove" });
    expect(confirm.classList.contains("btn-destructive")).toBe(true);
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" }));
    await user.keyboard("{Enter}");
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalled();
  });

  it("Escape cancels", async () => {
    const onCancel = vi.fn();
    render(<ConfirmDialog request={request()} busy={false} onCancel={onCancel} onConfirm={() => undefined} />);
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onCancel).toHaveBeenCalled();
  });

  it("a non-destructive confirm has exactly one primary", async () => {
    render(<ConfirmDialog request={request({ destructive: false, confirmLabel: "Treat as look-up" })} busy={false} onCancel={() => undefined} onConfirm={() => undefined} />);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.querySelectorAll(".btn-primary")).toHaveLength(1);
    expect(dialog.querySelector(".btn-destructive")).toBeNull();
  });
});

describe("context menu (9.1)", () => {
  it("draws menu rows on the overlay surface and puts destructive items last, after a separator", () => {
    render(
      <ContextMenu
        anchor={{ x: 10, y: 10 }}
        label="Message options"
        onClose={() => undefined}
        items={[
          { label: "Hide from this room", onSelect: () => undefined, destructive: true },
          { label: "Copy", onSelect: () => undefined },
        ]}
      />,
    );
    const menu = screen.getByRole("menu", { name: "Message options" });
    expect(menu.classList.contains("menu-surface")).toBe(true);
    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual(["Copy", "Hide from this room"]);
    expect(items[1]!.classList.contains("is-destructive")).toBe(true);
    expect(items[1]!.previousElementSibling!.getAttribute("role")).toBe("separator");
  });
});

describe("a seat's dot (4.2)", () => {
  it("falls back from the participant row when presence has not been derived", () => {
    expect(seatShape({ result: null, keyState: "empty", lightState: "none" })).toBe("dim");
    expect(seatShape({ result: null, keyState: "filled", lightState: "ping" })).toBe("ring");
    expect(seatShape({ result: null, keyState: "filled", lightState: "think" })).toBe("pulse");
    expect(seatShape({ result: null, keyState: "filled", lightState: "pause" })).toBe("dash");
    expect(seatShape({ result: null, keyState: "filled", lightState: "on" })).toBe("solid");
  });
});
