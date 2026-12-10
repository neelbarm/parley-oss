// Ownership: NEST — the room's artifact card on the web (react-native-web in jsdom, the `.web.tsx` files): no button sits
// inside another, the keep menu and the players never open the viewer, and the card's open target does.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ArtifactCard } from "../components/room/ArtifactCard";
import { TasksScope } from "../data/tasks/TasksContext";
import type { TasksBackend } from "../data/tasks/types";
import type { ArtifactSummary, VersionMeta } from "../data/types";
import { makeActions, makeState, Providers } from "./harness";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn() }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.parse("2026-12-07T21:00:00");

function seed(id: string, kind: string, title: string, preview: VersionMeta["preview"], extra: Partial<ArtifactSummary> = {}) {
  const summary: ArtifactSummary = {
    id, roomId: "demo-main", author: "muse", title, kind: kind as ArtifactSummary["kind"], currentVersion: 1, filedBy: null, ticks: {}, slug: null, createdAt: NOW, updatedAt: NOW, pinOrder: null, preview, ...extra,
  };
  const versions: VersionMeta[] = [{ id: `${id}-v1`, n: 1, kind, title, mime: preview?.mime ?? "text/markdown", size: preview?.bytes ?? 0, madeBy: "muse", url: null, createdAt: NOW, preview }];
  return { summary, versions };
}

const doc = seed("doc", "markdown", "NAS plan", null, { ownerOnly: false });
const song = seed("song", "audio", "Voice memo", { bytes: 3_200_000, mime: "audio/mpeg", durationMs: 42_000, waveform: Array.from({ length: 48 }, (_, i) => (i % 7) / 7) });
const clip = seed("clip", "video", "Walkthrough", { bytes: 9_000_000, mime: "video/mp4", width: 1280, height: 720, durationMs: 31_000 });
const all = [doc, song, clip];

const backend = {
  watchEnabled: (cb: (on: boolean) => void) => {
    cb(true);
    return () => undefined;
  },
  watchKept: () => () => undefined,
  setKeepFromAgents: jest.fn(async (_id: string, keep: boolean) => keep),
} as unknown as TasksBackend;

let host: HTMLDivElement;
let root: Root;

async function mount() {
  const actions = makeActions();
  const state = makeState({
    artifacts: Object.fromEntries(all.map((s) => [s.summary.id, s.summary])),
    versions: Object.fromEntries(all.map((s) => [s.summary.id, s.versions])),
    content: { "doc-v1": "# NAS plan\n\nBack up the photos first, then the documents." },
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      <Providers state={state} actions={actions}>
        <TasksScope backend={backend}>
          {all.map((s) => (
            <ArtifactCard key={s.summary.id} artifactId={s.summary.id} />
          ))}
        </TasksScope>
      </Providers>,
    );
  });
  // The previews' signed links resolve after mount.
  await act(async () => undefined);
  await act(async () => undefined);
}

const BUTTONS = 'button, [role="button"]';

function byLabel(label: string): HTMLElement {
  const el = host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  if (!el) throw new Error(`No element labelled "${label}"`);
  return el;
}

function openTarget(title: string): HTMLElement {
  const hits = [...host.querySelectorAll<HTMLElement>(BUTTONS)].filter((b) => (b.getAttribute("aria-label") ?? "").startsWith(`Open ${title},`));
  expect(hits).toHaveLength(1);
  return hits[0]!;
}

async function click(el: HTMLElement) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
  });
}

let errors: jest.SpyInstance;

beforeEach(async () => {
  mockPush.mockClear();
  errors = jest.spyOn(console, "error");
  await mount();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  errors.mockRestore();
});

describe("NEST: the artifact card on the web", () => {
  it("renders every card with no button (or role=button) inside another", () => {
    const buttons = [...host.querySelectorAll<HTMLElement>(BUTTONS)];
    // The three open targets, the keep menu, the audio play button and the video play button are all there.
    expect(buttons.length).toBeGreaterThanOrEqual(6);
    const nested = buttons
      .filter((b) => b.parentElement?.closest(BUTTONS))
      .map((b) => `${b.getAttribute("aria-label") ?? b.textContent} inside ${b.parentElement!.closest(BUTTONS)!.getAttribute("aria-label")}`);
    expect(nested).toEqual([]);
    // React says it once per process, on the first draw, so this is checked here (the first test) and not alone.
    const said = errors.mock.calls.map((c) => c.map(String).join(" ")).filter((m) => /cannot contain a nested|validateDOMNesting|cannot be a descendant of/.test(m));
    expect(said).toEqual([]);
  });

  it("tapping the keep menu does not open the card", async () => {
    await click(byLabel("NAS plan: actions"));
    // The menu measures its trigger before it opens.
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(mockPush).not.toHaveBeenCalled();
    // The tap reached the menu: its one item is drawn.
    expect(document.body.textContent).toContain("Keep from agents");
  });

  it("tapping play on the audio card does not open the card", async () => {
    await click(byLabel("Play Voice memo"));
    expect(mockPush).not.toHaveBeenCalled();
    // The tap reached the player: it now offers Pause.
    expect(host.querySelector('[aria-label="Pause Voice memo"]')).not.toBeNull();
  });

  it("tapping play on the video card does not open the card", async () => {
    await click(byLabel("Play Walkthrough"));
    expect(mockPush).not.toHaveBeenCalled();
    // The tap reached the video: its play button gives way to the video's own controls.
    expect(host.querySelector('[aria-label="Play Walkthrough"]')).toBeNull();
  });

  it("tapping the card's body opens it, once, at its own viewer", async () => {
    await click(openTarget("NAS plan"));
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/artifact/[id]", params: { id: "doc" } });
    mockPush.mockClear();
    await click(openTarget("Voice memo"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/artifact/[id]", params: { id: "song" } });
  });

  it("lays the open target under the card: the card takes no pointer, its controls take them back", () => {
    for (const title of ["NAS plan", "Voice memo", "Walkthrough"]) {
      const open = openTarget(title);
      const layer = open.nextElementSibling as HTMLElement;
      // The card is the open target's sibling, never its child.
      expect(layer.querySelector('[data-testid^="card-"]')).not.toBeNull();
      expect(open.querySelector('[data-testid^="card-"]')).toBeNull();
      expect(getComputedStyle(layer).pointerEvents).toBe("none");
    }
    for (const label of ["NAS plan: actions", "Play Voice memo", "Voice memo, position", "Play Walkthrough"]) {
      expect(getComputedStyle(byLabel(label)).pointerEvents).not.toBe("none");
    }
  });

  it("keeps what the label says from screen readers, and never a control", () => {
    const hidden = (el: Element | null) => Boolean(el?.closest('[aria-hidden="true"]'));
    const byText = (text: string) => [...host.querySelectorAll("*")].find((e) => e.childElementCount === 0 && e.textContent === text) ?? null;
    for (const text of ["NAS plan", "Voice memo", "Walkthrough", "v1", "0:42"]) {
      expect([text, hidden(byText(text))]).toEqual([text, true]);
    }
    expect(hidden(host.querySelector('[data-testid="preview-markdown"]'))).toBe(true);
    for (const footer of host.querySelectorAll('[data-testid="card-footer"]')) expect(hidden(footer)).toBe(true);
    const controls = [...host.querySelectorAll('button, [role="button"], [role="slider"], [role="adjustable"], video, [tabindex="0"]')];
    expect(controls.length).toBeGreaterThanOrEqual(7);
    expect(controls.filter(hidden).map((c) => c.getAttribute("aria-label") ?? c.tagName)).toEqual([]);
  });

  it("keeps one open target per card with the existing label", () => {
    expect(openTarget("NAS plan").getAttribute("aria-label")).toBe("Open NAS plan, note, first draft");
    openTarget("Voice memo");
    openTarget("Walkthrough");
  });
});
