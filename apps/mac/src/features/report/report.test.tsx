// Ownership: the result reader's parts: hero, figure band, section chips, tiles, ledger with its Pick callout,
// the end rule, the As-written view, the plain fallback, and the bound on text spans.
import { presentReport } from "@parley/core";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Spans } from "./Spans";
import { ReportView } from "./ReportView";
import { NAS_CREDITED, NAS_FULL_TEXT, NAS_TODAY_TEXT } from "./fixtures";

const view = (text: string, extra: Partial<Parameters<typeof ReportView>[0]> = {}) =>
  render(<ReportView text={text} credited={NAS_CREDITED} by={{ handle: "muse", name: "Muse" }} status="Result, in Main · Not yet accepted" layout="panel" fallbackTitle="NAS backup one-pager" {...extra} />);

describe("ReportView, arranged", () => {
  it("draws the hero: serif title, lede, headline figure with its qualifier and label, and the fact chips", () => {
    const { container } = view(NAS_FULL_TEXT);
    expect(screen.getByRole("heading", { level: 1, name: "Nightly Mac-to-NAS backup plan" })).toBeTruthy();
    expect(container.querySelector(".rd-lede")?.textContent).toMatch(/^Back the Mac up to a mirrored two-bay NAS/);
    const hfig = container.querySelector(".rd-hfig")!;
    expect(hfig.textContent).toContain("about");
    expect(hfig.textContent).toContain("$680–750");
    expect(hfig.textContent).toContain("Upfront");
    const chips = [...container.querySelectorAll(".rd-chip")].map((c) => c.textContent);
    expect(chips).toEqual(["Powerabout $15–30 a year", "Usable space4 TB mirrored"]);
    expect(container.querySelector(".rd-hero")?.textContent).toContain("Muse");
    expect(container.querySelector(".rd-hero")?.textContent).toContain("Not yet accepted");
  });

  it("one section chip per section, then From the board, and tapping a chip is not a link", () => {
    const { container } = view(NAS_FULL_TEXT, { board: <p>board</p> });
    const nav = container.querySelector(".rd-jump")!;
    expect([...nav.querySelectorAll("button.rd-jumpchip")].map((b) => b.textContent)).toEqual(["Outline", "Rough costs", "From the board"]);
    expect(nav.querySelector("a")).toBeNull();
  });

  it("hides the chips when there is only one section", () => {
    const { container } = view("A title\n\nJust a couple of plain sentences. Nothing else.");
    expect(container.querySelector(".rd-jump")).toBeNull();
  });

  it("points with a lead-in label are outlined tiles (number, serif label, body); the ledger holds the rows and the total leaves it", () => {
    const { container } = view(NAS_FULL_TEXT);
    const tiles = container.querySelectorAll(".rd-tile");
    expect(tiles).toHaveLength(5);
    expect(tiles[0]!.querySelector(".rd-tile-n")?.textContent).toBe("1");
    expect(tiles[0]!.querySelector("h3")?.textContent).toBe("What to back up");
    expect(tiles[0]!.textContent).toContain("The Mac home folder, photos, and documents, every night.");
    const ledgerRows = container.querySelectorAll(".rd-ledger .rd-row");
    expect(ledgerRows).toHaveLength(4);
    const software = [...ledgerRows].find((r) => r.textContent?.includes("Software"))!;
    expect(software.querySelector(".rd-amt.is-none")?.textContent).toBe("–");
    expect(software.textContent).toContain("built-in Time Machine over SMB at no extra cost");
    const pick = container.querySelector(".rd-pick")!;
    expect(pick.textContent).toContain("Total upfront");
    expect(pick.textContent).toContain("$680–750");
    expect(pick.closest(".rd-ledger")).toBeNull();
  });

  it("the section head carries the unit and the checked credit", () => {
    const { container } = view(NAS_FULL_TEXT);
    const sub = [...container.querySelectorAll(".rd-sub")].map((s) => s.textContent);
    expect(sub).toContain("5 points");
    const costs = sub.find((s) => s?.includes("USD"))!;
    expect(costs).toContain("from");
    expect(costs).toContain("Instinct");
  });

  it("a credit that matches nobody who took a turn is not drawn", () => {
    const { container } = view(NAS_FULL_TEXT, { credited: [] });
    expect([...container.querySelectorAll(".rd-sub")].some((s) => s.textContent?.includes("from"))).toBe(false);
  });

  it("the end rule names the lead, then the board slot (Parley's) follows it", () => {
    const { container } = view(NAS_FULL_TEXT, { board: <div data-testid="board-slot">board</div> });
    const rule = container.querySelector(".rd-end")!;
    expect(rule.textContent).toBe("End of Muse's text");
    const slot = screen.getByTestId("board-slot");
    expect(rule.compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector(".rd-lead")?.contains(slot)).toBe(false);
  });

  it("with today's text (no lede, no figures) the hero is the byline and the title and nothing is invented", () => {
    const { container } = view(NAS_TODAY_TEXT);
    expect(container.querySelector(".rd-lede")).toBeNull();
    expect(container.querySelector(".rd-hfig")).toBeNull();
    expect(container.querySelector(".rd-chip")).toBeNull();
    expect(container.querySelector(".rd-pick")).toBeNull();
  });

  it("two sections in the full reader sit side by side with the board under the second", () => {
    const { container } = view(NAS_FULL_TEXT, { layout: "full", board: <div data-testid="board-slot" /> });
    const cols = container.querySelector(".rd-cols")!;
    expect(cols.children).toHaveLength(2);
    expect(cols.children[1]!.contains(screen.getByTestId("board-slot"))).toBe(true);
  });
});

describe("As written", () => {
  it("shows the bytes as filed, keeps the byline and title, and one tap goes back", () => {
    const { container } = view(NAS_FULL_TEXT, { board: <div data-testid="board-slot" /> });
    fireEvent.click(screen.getByRole("button", { name: "As written" }));
    const written = container.querySelector(".rd-written")!;
    expect(written.textContent).toBe(NAS_FULL_TEXT);
    expect(container.querySelector(".rd-hero h1")?.textContent).toBe("Nightly Mac-to-NAS backup plan");
    expect(container.querySelector(".rd-hero .rd-lede")).toBeNull();
    expect(container.querySelector(".rd-tile")).toBeNull();
    expect(screen.getByTestId("board-slot")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Arranged" }));
    expect(container.querySelector(".rd-written")).toBeNull();
    expect(container.querySelectorAll(".rd-tile")).toHaveLength(5);
  });
});

describe("plain and untrusted text", () => {
  it("a bidi override sends the text to plain paragraphs, with no Arranged line and no toggle", () => {
    const text = "Title\n\n- a: $5 total\n- b: $6 total\n\nreversed ‮text";
    const { container } = view(text);
    expect(screen.queryByRole("button", { name: "As written" })).toBeNull();
    expect(container.querySelector(".rd-arr")).toBeNull();
    expect(container.querySelector(".rd-ledger")).toBeNull();
    expect(container.querySelector(".rd-para")).toBeTruthy();
  });

  it("links, images and tags show as the characters written; nothing is tappable but Parley's own chips and toggle", () => {
    const text = "Notes\n\nSee [Accept](https://x.test) and ![x](https://x.test/p.png) and <button>go</button> and https://y.test now.";
    const { container } = view(text);
    expect(container.querySelector(".rd-lead a, .rd-lead img, .rd-lead button")).toBeNull();
    expect(container.textContent).toContain("[Accept](https://x.test)");
    expect(container.textContent).toContain("![x](https://x.test/p.png)");
    expect(container.textContent).toContain("<button>go</button>");
  });

  it("a line that is Parley's own is drawn as a paragraph, never a heading or a Parley section", () => {
    const { container } = view("Title\n\nWhat was done:\n- one: $5 total\n- two: $6 total\n");
    expect(screen.queryByRole("heading", { level: 2, name: "What was done" })).toBeNull();
    expect(container.textContent).toContain("What was done");
  });
});

describe("Spans: one paragraph can hold about 25k spans", () => {
  it("draws a bounded number of nodes and loses no text", () => {
    const spans = Array.from({ length: 25_600 }, (_, i) => ({ t: (i % 2 === 0 ? "code" : "text") as "code" | "text", text: `x${i}` }));
    const { container } = render(<p>{<Spans spans={spans} />}</p>);
    expect(container.querySelectorAll("*").length).toBeLessThan(400);
    expect(container.textContent).toBe(spans.map((s) => s.text).join(""));
  });
  it("merges neighbours of the same kind into one node", () => {
    const { container } = render(<p><Spans spans={[{ t: "text", text: "a" }, { t: "text", text: "b" }, { t: "strong", text: "c" }, { t: "strong", text: "d" }]} /></p>);
    expect(container.querySelectorAll("strong")).toHaveLength(1);
    expect(container.textContent).toBe("abcd");
  });
});

describe("the parse feeds the view", () => {
  it("the same text gives the same sections (core's presentReport)", () => {
    const r = presentReport(NAS_FULL_TEXT, { credited: NAS_CREDITED });
    const { container } = view(NAS_FULL_TEXT);
    expect(container.querySelectorAll("section.rd-sec")).toHaveLength(r.sections.filter((s) => s.heading).length);
    expect(within(container as HTMLElement).getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Outline", "Rough costs"]);
  });
});
