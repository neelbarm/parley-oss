// Ownership: Mac wave 1 review fixes for media — fresh re-mint on audio/video errors (1, 7), one video at a time across
// thread + viewer (2), bounded waveform decode (3), now-playing outside Chats and reset on leave (4), no main-thread PDF
// fallback (5), viewport-gated video poster without canvas (8), and "Now playing" for audio only (9).
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ui, uiActions } from "../../app/uiStore";
import { DemoBackend } from "../../data/demo/demoBackend";
import { RoomProvider } from "../../data/RoomContext";
import type { RoomBackend } from "../../data/types";
import { renderInRoom } from "../../test/renderRoom";
import { AppShell } from "../shell/AppShell";
import { mediaPlayback } from "./mediaPlayback";
import { NowPlayingBar } from "./NowPlayingBar";
import { VideoPreview } from "./previews/VideoPreview";
import { decodeAudioWaveform } from "./waveform";

const pdfMock = vi.hoisted(() => ({ calls: [] as Array<Record<string, unknown>> }));
vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  getDocument: (opts: Record<string, unknown>) => {
    pdfMock.calls.push(opts);
    return { promise: Promise.reject(new Error("Invalid PDF structure")), destroy: async () => undefined };
  },
}));
vi.mock("pdfjs-dist/build/pdf.worker.min.mjs", () => ({}));

vi.mock("sonner", () => {
  const toast = Object.assign(() => undefined, { error: () => undefined });
  return { toast, Toaster: () => null };
});

vi.mock("../../platform/native", async (orig) => {
  const actual = await orig<typeof import("../../platform/native")>();
  return {
    ...actual,
    isTauri: false,
    setDockBadge: vi.fn(async () => undefined),
    notify: vi.fn(async () => undefined),
    onAttentionChange: vi.fn((cb: (attentive: boolean) => void) => {
      cb(true);
      return () => undefined;
    }),
    onNativeMenu: vi.fn(() => () => undefined),
    setPendingSends: vi.fn(async () => undefined),
  };
});

/** Controllable IntersectionObserver: nothing intersects until `io.show()`. */
const io = vi.hoisted(() => ({
  observers: [] as Array<{ cb: IntersectionObserverCallback; targets: Element[] }>,
  show() {
    for (const o of io.observers) o.cb(o.targets.map((target) => ({ isIntersecting: true, target }) as IntersectionObserverEntry), {} as IntersectionObserver);
  },
}));

class FakeIO {
  private rec: { cb: IntersectionObserverCallback; targets: Element[] };
  constructor(cb: IntersectionObserverCallback) {
    this.rec = { cb, targets: [] };
    io.observers.push(this.rec);
  }
  observe(el: Element) {
    this.rec.targets.push(el);
  }
  unobserve() {}
  disconnect() {
    this.rec.targets = [];
  }
  takeRecords() {
    return [];
  }
}

let paused = new WeakMap<HTMLMediaElement, boolean>();
const pausedEls: HTMLMediaElement[] = [];

beforeEach(() => {
  mediaPlayback.reset();
  pdfMock.calls = [];
  io.observers = [];
  paused = new WeakMap();
  pausedEls.length = 0;
  vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockImplementation(function (this: HTMLMediaElement) {
    return paused.get(this) ?? true;
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
    paused.set(this, false);
    this.dispatchEvent(new Event("play"));
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (this: HTMLMediaElement) {
    paused.set(this, true);
    pausedEls.push(this);
    this.dispatchEvent(new Event("pause"));
  });
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
});

afterEach(() => {
  mediaPlayback.reset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  uiActions.openPlace("chats");
});

type MintFn = (versionId: string, opts?: { fresh?: boolean }) => Promise<{ signedUrl: string } | null>;

/** A demo backend whose cached URL is the stale one, and whose fresh mint returns a new URL every call. */
function mediaBackend() {
  const backend = new DemoBackend("full");
  const stop = backend.start();
  let n = 0;
  const signed = (url: string) => ({ versionId: "v", artifactId: "a", kind: "audio", title: "t", mime: "audio/mpeg", size: 1, signedUrl: url, url: null, inlineContent: null, untrusted: false });
  const mint = vi.fn<MintFn>(async (_versionId, opts) => signed(opts?.fresh ? `https://site.test/files/signed/fresh-${++n}` : "https://site.test/files/signed/stale"));
  const b = backend as unknown as Record<string, unknown>;
  b["mintSignedUrl"] = mint;
  // The pre-fix name, so the old code path finds a URL too (and gets the stale one back on its "force").
  b["getSignedUrl"] = vi.fn(async () => signed("https://site.test/files/signed/stale"));
  return { backend: backend as unknown as RoomBackend, mint, stop };
}

function audioEl(): HTMLAudioElement {
  const el = (mediaPlayback as unknown as { audioEl: HTMLAudioElement | null }).audioEl;
  if (!el) throw new Error("no audio element");
  return el;
}

/** Records every assignment to `currentTime` on one element. */
function recordSeeks(el: HTMLMediaElement): number[] {
  const sets: number[] = [];
  let value = 0;
  Object.defineProperty(el, "currentTime", {
    configurable: true,
    get: () => value,
    set: (v: number) => {
      value = v;
      sets.push(v);
    },
  });
  return sets;
}

const target = { artifactId: "a-audio", versionId: "v-audio-1", title: "nas-fan-check.wav", author: "muse" as const, durationSec: 30, hasWaveform: true };

describe("1 + 7: an audio error re-mints a fresh URL, resumes after metadata, and can re-mint again after resuming", () => {
  it("handleAudioError calls mintSignedUrl({fresh:true}), swaps src, seeks on loadedmetadata, and re-mints on a later error", async () => {
    const { backend, mint } = mediaBackend();
    await mediaPlayback.toggleAudio(backend, target);
    const el = audioEl();
    expect(el.src).toContain("/stale");
    const seeks = recordSeeks(el);
    el.currentTime = 12;
    el.dispatchEvent(new Event("timeupdate"));
    seeks.length = 0;

    el.dispatchEvent(new Event("error"));
    await waitFor(() => expect(el.src).toContain("/fresh-1"));
    expect(mint).toHaveBeenCalledWith("v-audio-1", { fresh: true });
    // The seek waits for the new source's metadata; set before it, WebKit drops it.
    expect(seeks).not.toContain(12);
    el.dispatchEvent(new Event("loadedmetadata"));
    expect(seeks).toContain(12);

    // Resumed: a second expiry later in the same track re-mints again instead of failing.
    el.dispatchEvent(new Event("playing"));
    el.dispatchEvent(new Event("error"));
    await waitFor(() => expect(el.src).toContain("/fresh-2"));
    expect(mediaPlayback.getState().active?.error).toBeNull();
  });
});

describe("1 + 7: a video error re-mints a fresh URL and can re-mint again after resuming", () => {
  it("video onError calls mintSignedUrl({fresh:true}) and seeks once metadata loads", async () => {
    const { backend, mint } = mediaBackend();
    vi.stubGlobal("IntersectionObserver", FakeIO);
    const { container } = render(
      <RoomProvider backend={backend}>
        <VideoPreview artifactId="a-video" versionId="v-video-1" title="clip.mp4" author="duet" width={640} height={360} durationMs={8000} viewer />
      </RoomProvider>,
    );
    act(() => io.show());
    const video = await waitFor(() => {
      const v = container.querySelector<HTMLVideoElement>("video.preview-video");
      if (!v) throw new Error("no player yet");
      return v;
    });
    const seeks = recordSeeks(video);
    video.currentTime = 4;
    seeks.length = 0;

    fireEvent.error(video);
    await waitFor(() => expect(container.querySelector<HTMLVideoElement>("video.preview-video")?.getAttribute("src")).toContain("/fresh-1"));
    expect(mint).toHaveBeenCalledWith("v-video-1", { fresh: true });
    const v2 = container.querySelector<HTMLVideoElement>("video.preview-video")!;
    if (v2 !== video) recordSeeks(v2);
    expect(seeks).not.toContain(4);
    fireEvent.loadedMetadata(v2);
    expect(v2.currentTime).toBe(4);

    fireEvent.playing(v2);
    fireEvent.error(v2);
    await waitFor(() => expect(container.querySelector("video.preview-video")?.getAttribute("src")).toContain("/fresh-2"));
    expect(container.querySelector(".preview-error")).toBeNull();
  });
});

describe("2: one video at a time, even when the thread and the viewer show the same video", () => {
  it("playing the viewer's copy pauses the thread's copy; unmounting a playing video clears the store", async () => {
    const { backend } = mediaBackend();
    const { container, unmount } = render(
      <RoomProvider backend={backend}>
        <div data-testid="thread">
          <VideoPreview artifactId="a-video" versionId="v-video-1" title="clip.mp4" author="duet" width={640} height={360} durationMs={8000} viewer />
        </div>
        <div data-testid="viewer">
          <VideoPreview artifactId="a-video" versionId="v-video-1" title="clip.mp4" author="duet" width={640} height={360} durationMs={8000} viewer />
        </div>
      </RoomProvider>,
    );
    const [first, second] = await waitFor(() => {
      const vs = Array.from(container.querySelectorAll<HTMLVideoElement>("video.preview-video"));
      if (vs.length !== 2) throw new Error("players not ready");
      return vs as [HTMLVideoElement, HTMLVideoElement];
    });
    await act(async () => {
      await first.play();
    });
    expect(first.paused).toBe(false);
    await act(async () => {
      await second.play();
    });
    expect(first.paused).toBe(true);
    expect(second.paused).toBe(false);
    expect(mediaPlayback.getState().active?.playing).toBe(true);

    unmount();
    expect(mediaPlayback.getState().active?.playing ?? false).toBe(false);
  });
});

describe("3: waveform decode stays small", () => {
  it("decodes in a 1-channel 8 kHz OfflineAudioContext and hands over the bytes' own buffer (no copy)", async () => {
    const ctorArgs: unknown[][] = [];
    const received: unknown[] = [];
    class FakeOffline {
      constructor(...args: unknown[]) {
        ctorArgs.push(args);
      }
      decodeAudioData(buf: ArrayBuffer) {
        received.push(buf);
        return Promise.resolve({ numberOfChannels: 1, length: 96, getChannelData: () => new Float32Array(96).fill(0.5) } as unknown as AudioBuffer);
      }
    }
    vi.stubGlobal("OfflineAudioContext", FakeOffline);
    vi.stubGlobal("AudioContext", undefined);
    const bytes = new Uint8Array(64);
    const peaks = await decodeAudioWaveform(bytes);
    expect(ctorArgs).toEqual([[1, 1, 8000]]);
    expect(received[0]).toBe(bytes.buffer);
    expect(peaks).toHaveLength(48);
  });

  it("never downloads audio over 15 MB to compute a waveform", async () => {
    const { backend } = mediaBackend();
    const bytesSpy = vi.spyOn(backend, "getVersionBytes");
    await mediaPlayback.toggleAudio(backend, { ...target, hasWaveform: false, sizeBytes: 25 * 1024 * 1024 } as typeof target);
    await new Promise((r) => setTimeout(r, 20));
    expect(bytesSpy).not.toHaveBeenCalled();
  });
});

describe("4: playback outside Chats", () => {
  it("the now-playing line follows you to Today, and leaving the signed-in shell stops the audio", async () => {
    const { unmount, backend } = renderInRoom(<AppShell />, "full");
    await act(async () => {
      await mediaPlayback.toggleAudio(backend, target);
    });
    act(() => mediaPlayback.setCardVisible("a-audio", false));
    act(() => uiActions.openPlace("today"));
    await waitFor(() => expect(ui.get().activePlace).toBe("today"));
    // The room column (and its composer) is gone once the cross-fade ends.
    await waitFor(() => expect(document.querySelector('[data-place="chats"]')).toBeNull());
    expect(await screen.findByRole("region", { name: "Now playing" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: `Pause ${target.title}` }));
    expect(mediaPlayback.getState().active?.playing).toBe(false);

    await act(async () => {
      await mediaPlayback.toggleAudio(backend, target);
    });
    unmount();
    expect(mediaPlayback.getState().active).toBeNull();
  });
});

describe("5: a bad PDF never moves pdf.js onto the UI thread", () => {
  it("one getDocument with eval and XFA off; a failure is not retried on the main thread", async () => {
    const { loadPdfDocument } = await import("./pdfRender");
    await expect(loadPdfDocument(new Uint8Array([1, 2, 3]))).rejects.toThrow();
    expect(pdfMock.calls).toHaveLength(1);
    expect(pdfMock.calls[0]).toMatchObject({ isEvalSupported: false, enableXfa: false });
    expect((globalThis as { pdfjsWorker?: unknown }).pdfjsWorker).toBeUndefined();
  });
});

describe("8: video cards are viewport-gated and the poster is a muted video, not a canvas", () => {
  it("mints nothing off screen; on screen, the poster is <video preload=metadata src=url#t=0.1>", async () => {
    const { backend, mint } = mediaBackend();
    vi.stubGlobal("IntersectionObserver", FakeIO);
    const canvasSpy = vi.spyOn(document, "createElement");
    const { container } = render(
      <RoomProvider backend={backend}>
        <VideoPreview artifactId="a-video" versionId="v-video-1" title="clip.mp4" author="duet" width={640} height={360} durationMs={8000} />
      </RoomProvider>,
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(mint).not.toHaveBeenCalled();
    expect((backend as unknown as { getSignedUrl: ReturnType<typeof vi.fn> }).getSignedUrl).not.toHaveBeenCalled();

    act(() => io.show());
    const poster = await waitFor(() => {
      const v = container.querySelector<HTMLVideoElement>("video.preview-video-poster");
      if (!v) throw new Error("no poster yet");
      return v;
    });
    expect(poster.getAttribute("src")).toMatch(/#t=0\.1$/);
    expect(poster.getAttribute("preload")).toBe("metadata");
    expect(poster.muted).toBe(true);
    expect(canvasSpy.mock.calls.some(([tag]) => tag === "canvas")).toBe(false);
  });
});

describe("9: 'Now playing' is for audio only", () => {
  it("a playing video never shows the now-playing line", () => {
    const backend = new DemoBackend("full");
    act(() => mediaPlayback.notifyVideoPlay({ artifactId: "a-video", versionId: "v-video-1", title: "clip.mp4", author: "duet", durationSec: 8 }));
    render(
      <RoomProvider backend={backend}>
        <NowPlayingBar />
      </RoomProvider>,
    );
    expect(screen.queryByRole("region", { name: "Now playing" })).toBeNull();
  });
});
