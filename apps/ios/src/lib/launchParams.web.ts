// Ownership: Web-preview launch parameters (`?demo=1&theme=light&state=empty|loading|offline|paused|make|long&room=health&type=ax5`). The hosted
// build reads no `demo` or `state` from its URL.
import type { LaunchParams } from "./launchParams";
import { HOSTED_WEB } from "./webStore";

export type { LaunchParams };

/** iOS body sizes over 17 px for the accessibility sizes (`-apple-system-body`). */
const AX: Record<string, number> = { ax1: 28 / 17, ax2: 33 / 17, ax3: 40 / 17, ax4: 47 / 17, ax5: 53 / 17 };

export function parseFontScale(v: string | null): number | null {
  if (!v) return null;
  const named = AX[v.toLowerCase()];
  if (named) return named;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0.8 && n <= 4 ? n : null;
}

export function readLaunchParams(): LaunchParams {
  if (typeof window === "undefined") return { demo: false, theme: null, demoState: null, room: null, fontScale: null };
  const q = new URLSearchParams(window.location.search);
  const theme = q.get("theme");
  // The hosted build is the owner's live app: a URL never swaps a paired session for demo data, and no demo seed (`?state=`) loads there.
  // The demo is still one tap away on the pairing screen, behind the demo strip (B10 UI review).
  return {
    demo: !HOSTED_WEB && q.get("demo") === "1",
    theme: theme === "dark" || theme === "light" ? theme : null,
    demoState: HOSTED_WEB ? null : q.get("state"),
    room: q.get("room"),
    fontScale: parseFontScale(q.get("type")),
  };
}
