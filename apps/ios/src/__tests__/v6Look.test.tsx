// Ownership: The v6 look rules that can be asserted without a screen: no banned faces,
// no raw JSON in the approval, one primary per card, the six dot shapes, Increase Contrast, and the icon stroke table.
import { render, screen } from "@testing-library/react-native";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { iconStroke } from "@parley/core";
import { PendingCard } from "../components/room/PendingCard";
import { Dot } from "../components/ui/Dot";
import type { PendingActionView } from "../data/types";
import { buildTheme, THEMES, THEMES_HIGH_CONTRAST } from "../theme/theme";
import { makeActions, makeState, Providers } from "./harness";

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) {
      if (n !== "__tests__" && n !== "node_modules") walk(p, out);
    } else if (/\.(ts|tsx)$/.test(n)) out.push(p);
  }
  return out;
}

// The only files outside the report components that may name the serif: the font table, the markdown renderers' editorial headings, and the
// viewer's report run.
const SERIF_FILES = new Set(["src/theme/fonts.ts", "src/components/markdown/InlineText.tsx", "src/components/markdown/ProseMarkdown.ios.tsx", "src/components/viewer/Blocks.tsx"].map((f) => f.split("/").join(path.sep)));

describe("no banned faces", () => {
  const root = path.resolve(__dirname, "..", "..");
  const files = [...walk(path.join(root, "src")), ...walk(path.join(root, "app"))];
  it("names no serif, narrow or pixel face and no italic", () => {
    const hits: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, "utf8").replace(/^\s*(\/\/|\*|\/\*).*$/gm, "");
      // Newsreader 500 (the document's voice) lives in the theme's font table and
      // the report components; no other file may name it or any system serif.
      const rel = path.relative(root, f);
      const reader = rel.startsWith(path.join("src", "components", "report")) || SERIF_FILES.has(rel);
      const banned = reader ? /Instrument|Doto|fontStyle: "italic"/ : /Newsreader|Instrument|Doto|serif(?!-)|fontStyle: "italic"/;
      if (banned.test(text)) hits.push(rel);
    }
    expect(hits).toEqual([]);
  });
});

describe("approval", () => {
  const payload = JSON.stringify({ args: { note: "backup-plan", text: "Restic nightly at 03:00.", nested: { a: 1 } }, connectorId: "c1", connectorName: "Notes", tool: "append_note" });
  const action: PendingActionView = { id: "a1", type: "mcp_tool_call", payload, argsDisplay: JSON.stringify(JSON.parse(payload), null, 2), payloadHash: "h", expiresAt: Date.now() + 3_600_000, proposedBy: "duet", messageId: null, createdAt: 1 };

  it("shows plain lines, no braces or quotes, and one primary button", async () => {
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <PendingCard action={action} onSeed={jest.fn()} />
      </Providers>,
    );
    const text = JSON.stringify(screen.toJSON());
    expect(screen.getByText("backup-plan")).toBeTruthy();
    expect(screen.getByText("Restic nightly at 03:00.")).toBeTruthy();
    expect(screen.queryByText(/[{}]|":/)).toBeNull();
    expect(text).not.toMatch(/"children":\["[^"]*\{/);
    expect(screen.getAllByLabelText(/^Run /)).toHaveLength(1);
  });
});

describe("dots", () => {
  it("draws the six shapes", async () => {
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        {(["solid", "halo", "pulse", "dash", "ring", "dim"] as const).map((s) => (
          <Dot key={s} testID={`dot-${s}`} color="#F472B6" shape={s} />
        ))}
      </Providers>,
    );
    for (const s of ["solid", "halo", "pulse", "dash", "ring", "dim"]) expect(screen.getByTestId(`dot-${s}`)).toBeTruthy();
  });
});

describe("Increase Contrast (3.3)", () => {
  it("hairline becomes line.strong and line.strong becomes ink 3", () => {
    for (const mode of ["dark", "light"] as const) {
      expect(THEMES_HIGH_CONTRAST[mode].c.hairline).toBe(THEMES[mode].c.line2);
      expect(THEMES_HIGH_CONTRAST[mode].c.line2).toBe(THEMES[mode].c.ink3);
      expect(buildTheme(mode).highContrast).toBe(false);
    }
  });
});

describe("icons", () => {
  it("renders the stroke for its size", () => {
    expect([12, 14, 16, 18, 20, 22, 24].map(iconStroke)).toEqual([1.3, 1.3, 1.4, 1.5, 1.5, 1.6, 1.75]);
  });
});
