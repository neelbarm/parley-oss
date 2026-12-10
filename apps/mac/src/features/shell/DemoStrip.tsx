// Ownership: the demo strip. Demo mode must be impossible to miss: the owner once accepted two real-looking results in demo and nothing
// reached the server. While the backend is the demo one, a persistent strip sits first in the window, in Parley's own fixed words (no
// agent text, ever), with "Pair this Mac", which leaves demo for the pairing screen. A paired, live session never draws it.
import { useBackend } from "../../data/RoomContext";
import { Icon } from "../../ui/icons";

/** The demo address without its demo switches (every query key but `theme`): the app then opens its pairing gate. */
export function leaveDemoUrl(href: string): string {
  const url = new URL(href);
  const theme = url.searchParams.get("theme");
  url.search = "";
  if (theme) url.searchParams.set("theme", theme);
  return url.toString();
}

/** How the strip leaves demo (a seam for tests: jsdom has no navigation). */
export const demoStripNav = { go: (href: string): void => window.location.assign(href) };

export function DemoStrip() {
  const backend = useBackend();
  if (backend.mode === "live") return null;
  return (
    <section className="demo-strip" role="region" aria-label="Demo" data-tauri-drag-region>
      <Icon name="alert-circle" size={14} />
      <span className="demo-strip-text">Demo — nothing here reaches your agents.</span>
      <button type="button" className="btn-well btn-compact" onClick={() => demoStripNav.go(leaveDemoUrl(window.location.href))}>
        Pair this Mac
      </button>
    </section>
  );
}
