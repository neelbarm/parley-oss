// Ownership: The Dynamic Type factor on the web build. react-native-web applies no system text size, so Safari's
// `-apple-system-body` (17 px at Large, 40 / 47 / 53 px at AX3 / AX4 / AX5) is measured once and slip prose multiplies
// by it. Other browsers resolve that font to their default, read as 1. `?type=ax5` forces a size for QA shots. Measured
// once in a module store, not per component (review web wave 1 #11).
import { useMemo, useSyncExternalStore } from "react";
import { readLaunchParams } from "../lib/launchParams";
import type { FontScale } from "./fontScale";

export type { FontScale };

const BODY_PX = 17;

/** Reads the system body size Safari exposes; null where the keyword is not supported. */
export function measureSystemBodyScale(doc: Document | undefined = typeof document === "undefined" ? undefined : document): number | null {
  if (!doc?.body) return null;
  const probe = doc.createElement("span");
  probe.style.font = "-apple-system-body";
  // An unsupported keyword leaves `font` empty: that browser has no Dynamic Type to read.
  if (!probe.style.font) return null;
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  probe.textContent = "x";
  doc.body.appendChild(probe);
  const px = Number.parseFloat(getComputedStyle(probe).fontSize);
  probe.remove();
  // Safari on a Mac resolves the keyword below 17 px; slips never shrink below their designed size.
  return Number.isFinite(px) && px > 0 ? Math.max(1, px / BODY_PX) : null;
}

function read(): number {
  return readLaunchParams().fontScale ?? measureSystemBodyScale() ?? 1;
}

// One measurement for the whole app (every slip, name line and the tab bar read it): measured on first use and again
// when the page is shown after being hidden (Safari re-resolves the keyword after a text-size change then). One listener.
let current: number | null = null;
const listeners = new Set<() => void>();
const onVisible = () => {
  if (document.visibilityState !== "visible") return;
  const next = read();
  if (next === current) return;
  current = next;
  for (const l of [...listeners]) l();
};

function subscribe(l: () => void): () => void {
  if (listeners.size === 0 && typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
  listeners.add(l);
  return () => {
    listeners.delete(l);
    if (listeners.size === 0 && typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible);
  };
}

function snapshot(): number {
  current ??= read();
  return current;
}

export function useFontScale(): FontScale {
  const scale = useSyncExternalStore(subscribe, snapshot, snapshot);
  return useMemo(() => ({ scale, textFactor: scale }), [scale]);
}
