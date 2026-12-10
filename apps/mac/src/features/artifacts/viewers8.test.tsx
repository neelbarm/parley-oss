// Ownership: §8 typography for documents — the title-only hero, JSON as key and value lines (never raw by default), and CSV with its
// row and column count and right-aligned amounts.
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CsvView, JsonView } from "./Viewers";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }), Toaster: () => null }));

describe("JsonView", () => {
  const src = JSON.stringify({ start_time: "2026-12-10T09:00", attendees: ["Ana", "Rui"], event: { title: "Lunch" } });
  it("opens as key and value lines with no braces", () => {
    const { container } = render(<JsonView text={src} />);
    const lines = [...container.querySelectorAll(".json-line")].map((l) => [l.querySelector("dt")!.textContent, l.querySelector("dd")!.textContent]);
    expect(lines.some(([k, v]) => k === "Starts" && v!.includes("2026-12-10"))).toBe(true);
    expect(lines.some(([k]) => k === "Event, Title")).toBe(true);
    expect(container.textContent).not.toContain("{");
  });
  it("As written shows the mono source, and Arranged brings the lines back", () => {
    const { container } = render(<JsonView text={src} />);
    fireEvent.click(screen.getByRole("button", { name: "As written" }));
    expect(container.querySelector(".json-lines")).toBeNull();
    expect(container.textContent).toContain("{");
    fireEvent.click(screen.getByRole("button", { name: "Arranged" }));
    expect(container.querySelector(".json-lines")).toBeTruthy();
  });
  it("text that is not JSON stays the source view", () => {
    const { container } = render(<JsonView text="not json at all" />);
    expect(container.querySelector(".json-lines")).toBeNull();
  });
});

describe("CsvView", () => {
  const csv = "Item,Cost,Note\nNAS,$300,two bay\nDrives,\"$1,180\",pair\nPower,$20,a year";
  it("a title-only hero with Parley's row and column count as chips, and amounts right-aligned", () => {
    const { container } = render(<CsvView text={csv} hero={{ author: "instinct", where: "Table, in Main", title: "Costs" }} />);
    expect(container.querySelector(".rd-hero h1")?.textContent).toBe("Costs");
    expect([...container.querySelectorAll(".rd-chip")].map((c) => c.textContent)).toEqual(["Rows3", "Columns3"]);
    const heads = [...container.querySelectorAll("th")].map((h) => h.className);
    expect(heads).toEqual(["", "num", ""]);
  });
});
