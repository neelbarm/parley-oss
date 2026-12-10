// Ownership: No keyboard jump on the web build (iPhone Safari / Home Screen app). When the composer takes focus, Safari
// shrinks the visual viewport and scrolls the page up to reveal the field, which drags the room bar off screen and lets
// the thread jump. The app instead sizes its root to the visible viewport and pins the page at the top, so the dock
// sits on the keyboard, the bar stays put, and the list (pinned to its end) keeps the last slip above the dock.
import { useEffect } from "react";

type VisualViewportLike = Pick<VisualViewport, "height" | "offsetTop" | "addEventListener" | "removeEventListener">;

/** Applies one viewport reading: the root takes the visible height and the page is held at the top. */
export function fitToViewport(
  vv: Pick<VisualViewport, "height"> & Partial<Pick<VisualViewport, "scale" | "offsetTop">>,
  root: HTMLElement | null,
  win: Pick<Window, "scrollY" | "scrollTo">,
): void {
  // A pinch zoom also shrinks the visual viewport: leave the layout alone until the owner zooms back out.
  if (vv.scale !== undefined && Math.abs(vv.scale - 1) > 0.01) return;
  if (root) root.style.height = `${Math.round(vv.height)}px`;
  if (win.scrollY !== 0 || (vv.offsetTop ?? 0) !== 0) win.scrollTo(0, 0);
}

/** How long after a field loses focus the fit runs again: some iOS builds leave the visual viewport offset after the keyboard closes. */
export const FOCUSOUT_REAPPLY_MS = 300;

export function attachKeyboardViewport(win: Window & { visualViewport?: VisualViewportLike | null }, doc: Document): () => void {
  const vv = win.visualViewport;
  if (!vv) return () => undefined;
  const root = doc.getElementById("root");
  const apply = () => fitToViewport(vv as VisualViewport, root, win);
  // Re-apply once the keyboard has finished closing (design review WebKit risk 7); a second blur restarts the wait.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onFocusOut = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      apply();
    }, FOCUSOUT_REAPPLY_MS);
  };
  const canListen = typeof win.addEventListener === "function";
  vv.addEventListener("resize", apply);
  vv.addEventListener("scroll", apply);
  if (canListen) win.addEventListener("focusout", onFocusOut);
  apply();
  return () => {
    vv.removeEventListener("resize", apply);
    vv.removeEventListener("scroll", apply);
    if (canListen) win.removeEventListener("focusout", onFocusOut);
    if (timer !== undefined) clearTimeout(timer);
    if (root) root.style.height = "";
  };
}

/** Called once from the root layout, so a text field in a sheet (new room, add a connection) fits the keyboard too, not only the room's composer. */
export function useKeyboardViewport(): void {
  useEffect(() => (typeof window === "undefined" ? undefined : attachKeyboardViewport(window, document)), []);
}
