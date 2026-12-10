// Ownership: The web audio engine — one shared HTMLAudioElement, created on first use and kept for the app's life, so
// iPhone Safari's gesture unlock carries over to later plays. No crossOrigin (plain playback needs no CORS); the
// browser itself sends `Range` requests while loading and seeking (the file routes answer 206).
import type { AudioEngine, EngineEvents } from "./playback";

export function createAudioEngine(): AudioEngine {
  let el: HTMLAudioElement | null = null;
  let h: EngineEvents | null = null;
  let pendingSeekMs: number | null = null;
  const finite = (n: number) => (Number.isFinite(n) && n > 0 ? n * 1000 : null);

  const start = (a: HTMLAudioElement) => {
    void a.play().catch((err: unknown) => {
      // A newer load interrupted this play (AbortError): nothing to report.
      if (err && typeof err === "object" && "name" in err && (err as { name: string }).name === "AbortError") return;
      h?.onBlocked();
    });
  };

  const ensure = (): HTMLAudioElement => {
    if (el) return el;
    const a = document.createElement("audio");
    a.preload = "auto";
    a.addEventListener("timeupdate", () => h?.onTime(a.currentTime * 1000, finite(a.duration)));
    a.addEventListener("loadedmetadata", () => {
      if (pendingSeekMs !== null) {
        a.currentTime = pendingSeekMs / 1000;
        pendingSeekMs = null;
      }
      h?.onTime(a.currentTime * 1000, finite(a.duration));
    });
    a.addEventListener("playing", () => h?.onPlaying());
    a.addEventListener("pause", () => h?.onPaused());
    a.addEventListener("ended", () => h?.onEnded());
    a.addEventListener("error", () => {
      if (a.getAttribute("src")) h?.onError();
    });
    el = a;
    return a;
  };

  return {
    setHandlers: (next) => {
      h = next;
    },
    prime: () => {
      const a = ensure();
      if (a.getAttribute("src")) return;
      a.load();
      // play() inside the tap is what iOS Safari records as the gesture for this element; with no source yet it rejects,
      // which is expected and ignored (not "blocked"). The minted URL then plays on this same element. Not checked on a
      // device (no iPhone in this session).
      void a.play().catch(() => undefined);
    },
    load: (url, startMs, autoplay) => {
      const a = ensure();
      pendingSeekMs = startMs > 0 ? startMs : null;
      a.src = url;
      a.load();
      if (autoplay) start(a);
    },
    play: () => start(ensure()),
    pause: () => el?.pause(),
    seek: (ms) => {
      if (!el) return;
      if (el.readyState >= 1) el.currentTime = ms / 1000;
      else pendingSeekMs = ms;
    },
    unload: () => {
      if (!el) return;
      el.pause();
      el.removeAttribute("src");
      el.load();
    },
  };
}
