// Ownership: card → pane spatial transition (signature moment 6) via the View Transitions API.
// The open-artifact state lives in an external store, so React <ViewTransition> (transition-driven) can't see it;
// we wrap the synchronous update in document.startViewTransition + flushSync instead.
import { flushSync } from "react-dom";
import { ui, uiActions } from "../../app/uiStore";

export function openArtifactWithTransition(id: string | null): void {
  const same = ui.get().openArtifactId === id;
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (same || reduce || typeof doc.startViewTransition !== "function") {
    uiActions.openArtifact(same && id ? null : id);
    return;
  }
  doc.startViewTransition(() => flushSync(() => uiActions.openArtifact(id)));
}
