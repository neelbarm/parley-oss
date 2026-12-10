// Ownership: jsdom shims for browser APIs the app uses (matchMedia, ResizeObserver, clipboard).
import { afterEach } from "vitest";
import { cleanup, configure } from "@testing-library/react";
import { ui } from "../app/uiStore";

// A busy machine (several builders at once) made 1 s waits flaky; real failures still fail, just a little later.
configure({ asyncUtilTimeout: 4000 });

afterEach(() => {
  cleanup();
  ui.update((s) => ({ ...s, draftsByRoom: {}, composerSeed: null, activePlace: "chats", todayDesk: null, openArtifactId: null }));
});

if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }) as MediaQueryList;
}
if (!("ResizeObserver" in window)) {
  (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
if (!navigator.clipboard) {
  Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => undefined }, configurable: true, writable: true });
}

if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => undefined;
