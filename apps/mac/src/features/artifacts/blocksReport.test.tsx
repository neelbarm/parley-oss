// Ownership: report blocks in documents: a stored result card draws its arranged page from `report` blocks;
// a card with none renders exactly as before (a snapshot taken before the change); every walker over block types takes `report`.
import { blocksArtifactSchema, type BlocksArtifact } from "@parley/core";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NAS_CREDITED, NAS_FULL_TEXT } from "../report/fixtures";
import { thumbLines } from "../playground/ShelfTextThumb";
import { BlocksView } from "./Blocks";
import { parseBlocks } from "./useArtifactContent";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }), Toaster: () => null }));

const OLD: BlocksArtifact = {
  blocks: [
    { type: "heading", level: 1, text: "Trip notes" },
    { type: "heading", level: 2, text: "Plan" },
    { type: "text", text: "Stay in **Baixa**. Book Sintra first." },
    { type: "checklist", items: [{ id: "a", text: "Book the palace", done: false }, { id: "b", text: "Train in", done: true }] },
    { type: "table", headers: ["Day", "Cost"], rows: [["1", "$10"], ["2", "$20"]] },
    { type: "callout", title: "Heads up", text: "Tram 28 fills early." },
    { type: "link_list", items: [{ label: "Map", url: "https://example.com/map" }] },
    { type: "draft", recipient: "A", subject: "Hi", text: "Hello there" },
  ],
} as BlocksArtifact;

describe("a card without report blocks", () => {
  it("renders exactly as it did before report blocks existed", () => {
    const { container } = render(<BlocksView doc={OLD} ticks={{}} onTick={() => {}} />);
    expect(container.innerHTML).toMatchSnapshot();
  });
});

const REPORT_DOC = (extra: object[] = []): BlocksArtifact =>
  ({ blocks: [{ type: "report", text: NAS_FULL_TEXT, credited: NAS_CREDITED }, ...extra] }) as BlocksArtifact;

describe("report blocks", () => {
  it("a card with report blocks validates", () => {
    expect(blocksArtifactSchema.safeParse(REPORT_DOC()).success).toBe(true);
    expect(parseBlocks(JSON.stringify(REPORT_DOC()))).not.toBeNull();
  });

  it("draws the arranged page: hero, tiles, the credit from the first block, and Accepted by you", () => {
    const { container } = render(<BlocksView doc={REPORT_DOC()} ticks={{}} onTick={() => {}} report={{ by: { handle: "muse", name: "Muse" }, status: "Result, in Main · Accepted by you, 4:31 PM", fallbackTitle: "NAS backup one-pager" }} />);
    expect(screen.getByRole("heading", { level: 1, name: "Nightly Mac-to-NAS backup plan" })).toBeTruthy();
    expect(container.querySelector(".rd-hero")?.textContent).toContain("Accepted by you");
    expect(container.querySelectorAll(".rd-tile")).toHaveLength(5);
    expect(container.querySelector(".rd-sub")?.textContent).toBeTruthy();
    expect(container.textContent).toContain("Instinct");
  });

  it("joins every report block with a newline before arranging, and Parley's blocks follow the lead's text", () => {
    const half = NAS_FULL_TEXT.indexOf("Rough costs");
    const doc = {
      blocks: [
        { type: "report", text: NAS_FULL_TEXT.slice(0, half).trimEnd(), credited: NAS_CREDITED },
        { type: "report", text: NAS_FULL_TEXT.slice(half) },
        { type: "heading", level: 2, text: "What was done" },
        { type: "text", text: "Both steps done." },
      ],
    } as BlocksArtifact;
    const { container } = render(<BlocksView doc={doc} ticks={{}} onTick={() => {}} report={{ by: { handle: "muse", name: "Muse" }, status: "Accepted", fallbackTitle: "x" }} />);
    expect(container.querySelectorAll(".rd").length).toBe(1);
    expect(container.querySelector(".rd-pick")?.textContent).toContain("$680–750");
    const page = container.querySelector(".rd")!;
    const parley = [...container.querySelectorAll(".block-sec")].find((h) => h.textContent === "What was done")!;
    expect(parley.compareDocumentPosition(page) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(page.contains(parley)).toBe(false);
  });

  it("As written works on a stored card too", () => {
    const { container } = render(<BlocksView doc={REPORT_DOC()} ticks={{}} onTick={() => {}} report={{ by: { handle: "muse", name: "Muse" }, status: "Accepted", fallbackTitle: "x" }} />);
    fireEvent.click(screen.getByRole("button", { name: "As written" }));
    expect(container.querySelector(".rd-written")?.textContent).toBe(NAS_FULL_TEXT);
  });

  it("the card-shelf miniature takes a report block as the lead's first words, never as a markup", () => {
    const lines = thumbLines("blocks", "Result of NAS", JSON.stringify(REPORT_DOC()));
    expect(lines.some((l) => l.text.includes("Back the Mac up to a mirrored two-bay NAS"))).toBe(true);
  });
});
