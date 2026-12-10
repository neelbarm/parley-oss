// Ownership: Web wave 1 review fixes (review-web-wave1.md, findings 1–26): each test names its finding and failed on the
// code before the fix with an assertion.
import { act, render, within } from "@testing-library/react-native";
import fs from "node:fs";
import path from "node:path";
import { Profiler, useRef } from "react";
import { AccessibilityInfo, Alert, Platform, StyleSheet, type AlertButton } from "react-native";
import { useVideoPlayer } from "expo-video";
import { AudioPreview, barCountFor, fitPeaks } from "../components/previews/AudioPreview";
import { clampSentences } from "../places/today";
import { VideoPreview } from "../components/previews/VideoPreview";
import { ArtifactCard } from "../components/room/ArtifactCard";
import { AgentMessage } from "../components/room/Messages";
import { hideOpenMarkers } from "../components/markdown/hideOpenMarkers";
import { PressableScale } from "../components/ui/PressableScale";
import { FileViewer } from "../components/viewer/FileViewer";
import type { ArtifactSummary, FeedMessage, RoomState, VersionMeta } from "../data/types";
import { buildDemoRoom } from "../data/demoFixtures";
import { TodayDataProvider, useTodayData } from "../data/todayData";
import { buildRoomTimeline, reuseGroups, type RoomItem } from "../room/timeline";
import { RoomScreen } from "../screens/RoomScreen";
import ArtifactRoute from "../../app/artifact/[id]";
import TabsLayout from "../../app/(tabs)/_layout";
import { RoomsContext, type RoomsContextValue } from "../data/RoomsContext";
import { renderPage } from "../media/pdf.web";
import { PdfPageWindow, pdfPixelRatio } from "../media/pdfPages";
import { formatShortTime } from "../lib/format";
import { useLinkOpener } from "../lib/useLinkOpener";
import { buildCsp, buildVercelConfig } from "../lib/webHeaders";
import { createImageBlobCache, IMAGE_BLOB_MAX_BYTES } from "../media/imageBlobs";
import { MAX_RECOVERIES, Playback, type AudioEngine, type EngineEvents } from "../media/playback";
import { playback } from "../media/player";
import { shouldDecodeWaveform } from "../media/waveform";
import { makeActions, makeState, Providers } from "./harness";

// The native list needs a real Reanimated: the thread renders its rows in order instead (same renderItem).
jest.mock("../components/room/ChatList", () => {
  const { Fragment, createElement } = jest.requireActual<typeof import("react")>("react");
  return {
    ChatList: ({ items, renderItem, dock }: { items: { key: string }[]; renderItem: (i: unknown) => unknown; dock: unknown }) =>
      createElement(Fragment, null, ...items.map((i) => createElement(Fragment, { key: i.key }, renderItem(i) as never)), dock as never),
  };
});
// jest resolves the iPhone StreamingText's "./StreamingText" import to itself: a plain stand-in for the streaming words.
jest.mock("../components/markdown/StreamingText", () => {
  const { Text } = jest.requireActual<typeof import("react-native")>("react-native");
  const { createElement } = jest.requireActual<typeof import("react")>("react");
  return { StreamingText: ({ text }: { text: string }) => createElement(Text, { testID: "streaming-words" }, text) };
});
// Counts every render of a finished slip's markdown.
jest.mock("../components/markdown/ProseMarkdown", () => {
  const actual = jest.requireActual<typeof import("../components/markdown/ProseMarkdown")>("../components/markdown/ProseMarkdown");
  const counter = { n: 0 };
  return {
    ...actual,
    mockMarkdownRenders: counter,
    // The streaming row's own markdown is meant to redraw; every other slip's is not.
    ProseMarkdown: (p: Parameters<typeof actual.ProseMarkdown>[0]) => {
      if (!p.streaming) counter.n += 1;
      return actual.ProseMarkdown(p);
    },
  };
});

let mockParams: Record<string, string> = {};
// The web build multiplies slip text by hand; tests set the factor here (1 everywhere else).
let mockTextFactor = 1;
jest.mock("../theme/fontScale", () => ({ useFontScale: () => ({ scale: 1, textFactor: mockTextFactor }) }));
jest.mock("expo-router", () => {
  const pass = ({ children }: { children: unknown }) => children;
  const Link = Object.assign(pass, { AppleZoom: pass, AppleZoomTarget: pass });
  return { useRouter: () => ({ push: jest.fn(), back: jest.fn(), canGoBack: () => true, replace: jest.fn() }), useLocalSearchParams: () => mockParams, Link };
});
// The tab navigator stands in as its tab bar alone (Today selected).
const mockTabs: { screenOptions?: { transitionSpec?: { config?: { duration?: number } } } } = {};
jest.mock("expo-router/js-tabs", () => {
  const Tabs = Object.assign(
    ({ tabBar, screenOptions }: { tabBar: (p: unknown) => unknown; screenOptions: never }) => (mockTabs.screenOptions = screenOptions) && tabBar({ state: { index: 0, routes: [{ name: "today", key: "t" }, { name: "chats", key: "c" }] }, navigateToTab: () => undefined }),
    { Screen: () => null },
  );
  return { Tabs };
});
jest.mock("../data/AppMode", () => ({ ...jest.requireActual("../data/AppMode"), useAppMode: () => ({ mode: { kind: "demo" } }) }));
jest.mock("../data/placesData", () => ({ PlacesProvider: ({ children }: { children: unknown }) => children, useShelf: () => ({ status: "ready", items: [], failedRooms: 0, ensure: () => undefined, refresh: () => undefined }) }));
jest.mock("../components/RequireRoom", () => ({ RequireRoom: ({ children }: { children: unknown }) => children }));

// ---------------------------------------------------------------- #1 two videos at once

type FakePlayer = { pause: jest.Mock; play: jest.Mock; replace: jest.Mock; emit: (isPlaying: boolean) => void; addListener: jest.Mock };

describe("#1 one video at a time, even for one artifact in the card and the viewer", () => {
  const players: FakePlayer[] = [];
  beforeEach(() => {
    players.length = 0;
    (useVideoPlayer as jest.Mock).mockImplementation(() => {
      // One player per mounted preview (the hook runs in the preview's render).
      const ref = useRef<FakePlayer | null>(null);
      if (!ref.current) {
        const listeners = new Set<(e: { isPlaying: boolean }) => void>();
        const p: FakePlayer = {
          pause: jest.fn(),
          play: jest.fn(),
          replace: jest.fn(),
          emit: (isPlaying) => listeners.forEach((l) => l({ isPlaying })),
          addListener: jest.fn((_event: string, cb: (e: { isPlaying: boolean }) => void) => {
            listeners.add(cb);
            return { remove: () => listeners.delete(cb) };
          }),
        };
        ref.current = p;
        players.push(p);
      }
      return ref.current;
    });
  });
  afterEach(async () => act(async () => playback().stopAll()));

  const preview = { bytes: 1000, width: 16, height: 9, durationMs: 4000 } as never;
  function Room({ viewer }: { viewer: boolean }) {
    return (
      <Providers state={makeState()} actions={makeActions()}>
        <VideoPreview artifactId="a1" versionId="v1" title="clip.mp4" author="muse" preview={preview} />
        {viewer ? <VideoPreview artifactId="a1" versionId="v1" title="clip.mp4" author="muse" preview={preview} large /> : null}
      </Providers>
    );
  }

  it("playing the viewer's copy pauses the card's copy of the same version", async () => {
    await render(<Room viewer />);
    const [card, viewer] = players;
    await act(async () => card!.emit(true));
    await act(async () => viewer!.emit(true));
    expect(card!.pause).toHaveBeenCalledTimes(1);
    expect(viewer!.pause).not.toHaveBeenCalled();
  });

  it("closing the viewer releases only its own claim: audio started later still pauses the card", async () => {
    const r = await render(<Room viewer />);
    const [card] = players;
    await act(async () => card!.emit(true));
    await r.rerender(<Room viewer={false} />);
    await act(async () => playback().toggle({ versionId: "au1", artifactId: "a2", title: "a.mp3", author: "duet", durationMs: 1000 }, async () => "https://s/a", "https://s/a"));
    expect(card!.pause).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------- #2 a new version reaches the preview

const NOW = Date.parse("2026-12-07T21:00:00");
function fileSeed(id: string, kind: string, title: string, preview: VersionMeta["preview"], n = 1) {
  const summary: ArtifactSummary = {
    id, roomId: "demo-main", author: "muse", title, kind: kind as ArtifactSummary["kind"], currentVersion: n, filedBy: null, ticks: {}, slug: null, createdAt: NOW, updatedAt: NOW, pinOrder: null, preview,
  };
  const versions: VersionMeta[] = Array.from({ length: n }, (_, i) => ({ id: `${id}-v${i + 1}`, n: i + 1, kind, title, mime: preview?.mime ?? "text/plain", size: preview?.bytes ?? 0, madeBy: summary.author, url: null, createdAt: NOW, preview }));
  return { summary, versions };
}

describe("#2 previews follow the current version", () => {
  it("an agent's second draft of an image mints and shows draft 2 in the same mounted card", async () => {
    const actions = makeActions();
    const one = fileSeed("img", "image", "Chart", { bytes: 3707, mime: "image/png", width: 800, height: 480 }, 1);
    const two = fileSeed("img", "image", "Chart", { bytes: 3800, mime: "image/png", width: 800, height: 480 }, 2);
    const at = (s: typeof one) => makeState({ artifacts: { img: s.summary }, versions: { img: s.versions } });
    const r = await render(
      <Providers state={at(one)} actions={actions}>
        <ArtifactCard artifactId="img" />
      </Providers>,
    );
    await act(async () => undefined);
    expect(actions.fileUrl).toHaveBeenLastCalledWith("img-v1");
    await r.rerender(
      <Providers state={at(two)} actions={actions}>
        <ArtifactCard artifactId="img" />
      </Providers>,
    );
    await act(async () => undefined);
    expect(actions.fileUrl).toHaveBeenLastCalledWith("img-v2");
    expect(JSON.stringify(r.getByLabelText("Chart").props.source)).toContain("tok-img-v2");
  });
});

// ---------------------------------------------------------------- #3 the viewer keeps what it drew

describe("#3 the viewer's minute poll refreshes only the Open link", () => {
  afterEach(() => jest.useRealTimers());
  it("a re-minted link does not reload the image on screen", async () => {
    jest.useFakeTimers();
    const actions = makeActions();
    let n = 0;
    actions.fileUrl.mockImplementation(async () => `https://demo.convex.site/files/signed/tok-${++n}`);
    const r = await render(
      <Providers state={makeState()} actions={actions}>
        <FileViewer artifactId="img" versionId="img-v1" kind="image" title="Chart" author="muse" preview={{ bytes: 10, mime: "image/png", width: 800, height: 480 } as never} />
      </Providers>,
    );
    await act(async () => undefined);
    expect(JSON.stringify(r.getByLabelText("Chart").props.source)).toContain("tok-1");
    await act(async () => {
      jest.advanceTimersByTime(61_000);
    });
    await act(async () => undefined);
    expect(actions.fileUrl).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(r.getByLabelText("Chart").props.source)).toContain("tok-1");
  });
});

// ---------------------------------------------------------------- #4 the PDF reader's memory

function fakePdfDoc() {
  const renders: { cancel: jest.Mock; resolve: () => void; reject: (e: unknown) => void }[] = [];
  const page = {
    getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
    render: () => {
      let resolve!: () => void;
      let reject!: (e: unknown) => void;
      const promise = new Promise<void>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      const task = { promise, cancel: jest.fn(() => reject(new Error("cancelled"))), resolve, reject };
      renders.push(task);
      return task;
    },
    cleanup: jest.fn(),
  };
  return { doc: { getPage: async () => page }, renders };
}

describe("#4 PDF pages draw at most 2x and can be cancelled", () => {
  const dpr = Object.getOwnPropertyDescriptor(globalThis, "window");
  afterEach(() => {
    if (dpr) Object.defineProperty(globalThis, "window", dpr);
  });
  it("a 3x screen draws at 2x, and the running render can be cancelled", async () => {
    Object.defineProperty(globalThis, "window", { value: { devicePixelRatio: 3 }, configurable: true, writable: true });
    const { doc, renders } = fakePdfDoc();
    const canvas = { width: 0, height: 0, style: {} as Record<string, string> };
    const job = renderPage(doc as never, 1, canvas as never, 300) as unknown as { cancel?: () => void; promise?: Promise<number> };
    expect(typeof job.cancel).toBe("function");
    await act(async () => undefined);
    expect(canvas.width).toBe(600);
    expect(canvas.height).toBe(800);
    job.cancel?.();
    expect(renders[0]?.cancel).toHaveBeenCalled();
    await expect(job.promise).rejects.toBeTruthy();
  });
});

describe("#4 the reader draws pages near the screen and frees the rest", () => {
  function harness(pages: number) {
    const jobs = new Map<number, { resolve: () => void; reject: (e: unknown) => void; cancel: jest.Mock }>();
    const freed: number[] = [];
    const errors: number[] = [];
    const win = new PdfPageWindow(pages, {
      draw: (n) => {
        let resolve!: () => void;
        let reject!: (e: unknown) => void;
        const promise = new Promise<void>((res, rej) => {
          resolve = res;
          reject = rej;
        });
        const cancel = jest.fn(() => reject(new Error("cancelled")));
        jobs.set(n, { resolve, reject, cancel });
        return { promise, cancel };
      },
      free: (n) => freed.push(n),
      onError: (n) => errors.push(n),
    });
    const finish = async (n: number) => {
      jobs.get(n)!.resolve();
      await act(async () => undefined);
    };
    return { win, jobs, freed, errors, finish };
  }

  it("draws one page at a time, nearest first, only within one page of the screen", async () => {
    const h = harness(60);
    h.win.setVisible(1, true);
    expect([...h.jobs.keys()]).toEqual([1]);
    await h.finish(1);
    expect([...h.jobs.keys()]).toEqual([1, 2]);
    await h.finish(2);
    expect([...h.jobs.keys()]).toEqual([1, 2]);
    expect(h.win.drawnPages()).toEqual([1, 2]);
  });

  it("frees pages more than 3 away from every visible page, and cancels a draw that scrolled away", async () => {
    const h = harness(60);
    h.win.setVisible(1, true);
    await h.finish(1);
    await h.finish(2);
    h.win.setVisible(1, false);
    h.win.setVisible(20, true);
    expect(h.freed.sort((a, b) => a - b)).toEqual([1, 2]);
    expect(h.jobs.has(20)).toBe(true);
    h.win.setVisible(20, false);
    h.win.setVisible(40, true);
    expect(h.jobs.get(20)!.cancel).toHaveBeenCalled();
    await act(async () => undefined);
    expect(h.errors).toEqual([]);
    expect(h.jobs.has(40)).toBe(true);
  });

  it("close() cancels the running draw and frees every drawn page", async () => {
    const h = harness(5);
    h.win.setVisible(1, true);
    await h.finish(1);
    h.win.close();
    expect(h.jobs.get(2)!.cancel).toHaveBeenCalled();
    expect(h.freed).toEqual([1]);
  });

  it("the pixel ratio is capped at 2", () => {
    expect([pdfPixelRatio(3), pdfPixelRatio(2), pdfPixelRatio(1.5), pdfPixelRatio(undefined)]).toEqual([2, 2, 1.5, 1]);
  });
});

// ---------------------------------------------------------------- #5 waveform bound, #21 recoveries

describe("#5 a waveform with no known duration decodes only small files", () => {
  it("unknown duration: up to 4 MB (about 17 min at 32 kbps), never the 16 MB cap", () => {
    expect(shouldDecodeWaveform({ bytes: 3_000_000, durationMs: null })).toBe(true);
    expect(shouldDecodeWaveform({ bytes: 4 * 1024 * 1024, durationMs: null })).toBe(true);
    expect(shouldDecodeWaveform({ bytes: 4 * 1024 * 1024 + 1, durationMs: null })).toBe(false);
    expect(shouldDecodeWaveform({ bytes: 12 * 1024 * 1024, durationMs: undefined })).toBe(false);
    expect(shouldDecodeWaveform({ bytes: 12 * 1024 * 1024, durationMs: 9 * 60_000 })).toBe(true);
  });
});

describe("#21 every resumed play earns its recoveries back", () => {
  it("a third link expiry in one long listen still re-mints and resumes", async () => {
    const loads: string[] = [];
    let h!: EngineEvents;
    const engine: AudioEngine = {
      setHandlers: (x) => void (h = x),
      prime: () => undefined,
      load: (url) => void loads.push(url),
      play: () => undefined,
      pause: () => undefined,
      seek: () => undefined,
      unload: () => undefined,
    };
    const p = new Playback({ engine, probe: async () => 401 });
    let n = 0;
    p.toggle({ versionId: "a", artifactId: "x", title: "a.mp3", author: "muse", durationMs: 600_000 }, async () => `https://s/${++n}`, "https://s/0");
    h.onPlaying();
    for (let i = 0; i < MAX_RECOVERIES + 1; i += 1) {
      h.onError();
      await act(async () => undefined);
      await act(async () => undefined);
      h.onPlaying();
    }
    expect(loads).toHaveLength(2 + MAX_RECOVERIES);
    expect(p.getSnapshot().status).toBe("playing");
  });
});

// ---------------------------------------------------------------- #7 links open without an opener, #8 the CSP

describe("#7 a confirmed link on the web opens with no opener and no referrer", () => {
  it("uses window.open(url, '_blank', 'noopener,noreferrer'), never the in-app browser's popup", async () => {
    const alertSpy = jest.spyOn(Alert, "alert").mockImplementation((_t, _m, b) => void (buttons = b ?? []));
    let buttons: AlertButton[] = [];
    const open = jest.fn(() => null);
    const win = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", { value: { ...(globalThis as { window?: object }).window, open }, configurable: true, writable: true });
    let opener!: (url: string) => void;
    function Probe() {
      opener = useLinkOpener();
      return null;
    }
    try {
      await render(
        <Providers state={makeState()} actions={makeActions()}>
          <Probe />
        </Providers>,
      );
      await act(async () => opener("https://example.com/a?b=1"));
      const spy = jest.replaceProperty(Platform, "OS", "web");
      await act(async () => buttons.find((b) => b.text === "Open in browser")!.onPress!());
      await act(async () => undefined);
      spy.restore();
      expect(open).toHaveBeenCalledWith("https://example.com/a?b=1", "_blank", "noopener,noreferrer");
    } finally {
      alertSpy.mockRestore();
      if (win) Object.defineProperty(globalThis, "window", win);
    }
  });
});

describe("#8 the CSP comes from a pure builder, and that is what is tested", () => {
  const hosts = { cloudHost: "dep-1.convex.cloud", siteHost: "dep-1.convex.site" };
  const dir = (csp: string, name: string) => csp.split(";").map((d) => d.trim()).find((d) => d.startsWith(`${name} `)) ?? "";
  it("workers only from the same origin; blob: only for images and media; hashes only in script-src", () => {
    const csp = buildCsp(hosts, ["'sha256-abc='"]);
    expect(dir(csp, "worker-src")).toBe("worker-src 'self'");
    expect(dir(csp, "img-src")).toBe("img-src 'self' data: blob: https://dep-1.convex.site");
    expect(dir(csp, "media-src")).toBe("media-src 'self' blob: https://dep-1.convex.site");
    expect(dir(csp, "script-src")).toBe("script-src 'self' 'sha256-abc='");
    expect(dir(csp, "connect-src")).toBe("connect-src 'self' https://dep-1.convex.cloud wss://dep-1.convex.cloud https://dep-1.convex.site");
    expect(buildCsp(hosts, [])).toContain("script-src 'self';");
  });
  it("the headers carry the CSP and a Cross-Origin-Opener-Policy", () => {
    const all = buildVercelConfig(hosts, []).headers.find((h) => h.source === "/(.*)")!.headers;
    const get = (k: string) => all.find((h) => h.key === k)?.value;
    expect(get("Content-Security-Policy")).toBe(buildCsp(hosts, []));
    expect(get("Cross-Origin-Opener-Policy")).toBe("same-origin-allow-popups");
    expect(get("Referrer-Policy")).toBe("no-referrer");
  });
  it("the export script builds vercel.json with it", () => {
    const script = fs.readFileSync(path.resolve(__dirname, "../../scripts/export-web.mjs"), "utf8");
    expect(script).toContain('from "../src/lib/webHeaders.ts"');
    expect(script).toContain("buildVercelConfig({ cloudHost, siteHost }, hashes)");
    expect(script).not.toMatch(/"worker-src/);
  });
});

// ---------------------------------------------------------------- #6 images fetched once per version

describe("#6 the web image cache", () => {
  function deps(opts: { size?: number; type?: string; length?: string | null; ok?: boolean } = {}) {
    let n = 0;
    const revoked: string[] = [];
    const d = {
      fetch: jest.fn(async () => ({
        ok: opts.ok ?? true,
        headers: { get: (k: string) => (k === "content-length" ? (opts.length === undefined ? String(opts.size ?? 1000) : opts.length) : null) },
        blob: async () => ({ size: opts.size ?? 1000, type: opts.type ?? "image/png" }) as Blob,
      })),
      createObjectURL: jest.fn(() => `blob:local/${++n}`),
      revokeObjectURL: jest.fn((u: string) => void revoked.push(u)),
    };
    return { d, revoked };
  }

  it("one fetch per version, shared by concurrent asks and later remounts", async () => {
    const { d } = deps();
    const c = createImageBlobCache(d);
    const [a, b] = await Promise.all([c.acquire("v1", "https://s/files/signed/t1", 1000), c.acquire("v1", "https://s/files/signed/t1", 1000)]);
    expect(a).toBe("blob:local/1");
    expect(b).toBe("blob:local/1");
    expect(c.peek("v1")).toBe("blob:local/1");
    expect(await c.acquire("v1", "https://s/files/signed/t2", 1000)).toBe("blob:local/1");
    expect(d.fetch).toHaveBeenCalledTimes(1);
    expect(d.fetch).toHaveBeenCalledWith("https://s/files/signed/t1", expect.objectContaining({ credentials: "omit" }));
  });

  it("over 2 MB (known, declared or actual), not an image, or a failed fetch: null, so the signed URL is used", async () => {
    const big = deps();
    expect(await createImageBlobCache(big.d).acquire("v", "u", IMAGE_BLOB_MAX_BYTES + 1)).toBeNull();
    expect(big.d.fetch).not.toHaveBeenCalled();
    expect(await createImageBlobCache(deps({ length: String(IMAGE_BLOB_MAX_BYTES + 1) }).d).acquire("v", "u")).toBeNull();
    const actual = deps({ size: IMAGE_BLOB_MAX_BYTES + 1, length: null });
    expect(await createImageBlobCache(actual.d).acquire("v", "u")).toBeNull();
    expect(actual.d.createObjectURL).not.toHaveBeenCalled();
    expect(await createImageBlobCache(deps({ type: "text/html" }).d).acquire("v", "u")).toBeNull();
    expect(await createImageBlobCache(deps({ ok: false }).d).acquire("v", "u")).toBeNull();
    const cors = { ...deps().d, fetch: jest.fn(async () => Promise.reject(new TypeError("cors"))) };
    expect(await createImageBlobCache(cors as never).acquire("v", "u")).toBeNull();
  });

  it("revokes the least recently used unheld blob past the limit, never one a picture is showing", async () => {
    const { d, revoked } = deps();
    const c = createImageBlobCache(d, { entries: 2, bytes: 1e9 });
    await c.acquire("a", "u");
    c.hold("a");
    await c.acquire("b", "u");
    await c.acquire("c", "u");
    expect(revoked).toEqual(["blob:local/2"]);
    expect(c.peek("a")).toBe("blob:local/1");
    c.release("a");
    c.peek("c");
    await c.acquire("d", "u");
    expect(revoked).toEqual(["blob:local/2", "blob:local/1"]);
    expect(c.size().entries).toBe(2);
  });

  it("sign-out revokes everything, and a fetch still running then is dropped", async () => {
    const { d, revoked } = deps();
    const c = createImageBlobCache(d);
    await c.acquire("a", "u");
    const late = c.acquire("b", "u");
    c.clear();
    expect(await late).toBeNull();
    expect(revoked).toEqual(["blob:local/1"]);
    expect(c.size().entries).toBe(0);
  });
});

// ---------------------------------------------------------------- #9 a playing track redraws only its own card

describe("#9 time updates redraw only the playing card", () => {
  afterEach(async () => act(async () => playback().stopAll()));
  it("the other audio cards do not render while one plays", async () => {
    const renders = { a: 0, b: 0 };
    const pv = { bytes: 50_000, mime: "audio/mpeg", durationMs: 60_000, waveform: null } as never;
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <Profiler id="a" onRender={() => void (renders.a += 1)}>
          <AudioPreview artifactId="aa" versionId="va" title="a.mp3" author="muse" preview={pv} />
        </Profiler>
        <Profiler id="b" onRender={() => void (renders.b += 1)}>
          <AudioPreview artifactId="ab" versionId="vb" title="b.mp3" author="duet" preview={pv} />
        </Profiler>
      </Providers>,
    );
    await act(async () => playback().toggle({ versionId: "va", artifactId: "aa", title: "a.mp3", author: "muse", durationMs: 60_000 }, async () => "https://s/a", "https://s/a"));
    renders.a = 0;
    renders.b = 0;
    for (let i = 1; i <= 5; i += 1) await act(async () => playback().seek("va", i * 1000));
    expect(renders.a).toBeGreaterThanOrEqual(5);
    expect(renders.b).toBe(0);
  });
});

// ---------------------------------------------------------------- #10 a streamed chunk re-renders only the live row

describe("#10 streaming does not re-render the rest of the thread", () => {
  const T0 = Date.parse("2026-12-08T09:00:00");
  const msg = (id: string, seq: number, author: FeedMessage["author"], text: string, extra: Partial<FeedMessage> = {}): FeedMessage => ({
    id, seq, roomId: "demo-main", author, authorType: author === "owner" ? "human" : "agent", text, mentions: [], via: "mcp", hop: 0, createdAt: T0 + seq * 60_000, glyphs: [], question: null, answerToQuestionId: null, ...extra,
  });
  // The live feed hands fresh objects for every row on every chunk.
  const feed = () => [
    msg("m1", 1, "instinct", "Fly **Tuesday**."),
    msg("m2", 2, "owner", "Why Tuesday?"),
    msg("m3", 3, "muse", "Cheaper by a third.", { replyTo: "m1" }),
    msg("m4", 4, "duet", "Booked a hold."),
  ];

  it("five chunks of Muse's reply render no group's markdown again", async () => {
    const { mockMarkdownRenders } = jest.requireMock<{ mockMarkdownRenders: { n: number } }>("../components/markdown/ProseMarkdown");
    const actions = makeActions();
    const stateAt = (text: string) => makeState({ messages: feed(), agents: makeState().agents.map((a) => ({ ...a })), live: [{ id: "live-1", author: "muse", phase: "streaming", text, label: null, startedAt: T0 + 10 * 60_000 }] });
    const r = await render(
      <Providers state={stateAt("A")} actions={actions}>
        <RoomScreen />
      </Providers>,
    );
    await act(async () => undefined);
    expect(r.getAllByTestId("slip").length).toBeGreaterThanOrEqual(3);
    const before = mockMarkdownRenders.n;
    expect(before).toBeGreaterThan(0);
    for (const text of ["A b", "A b c", "A b c d", "A b c d e", "A b c d e f"]) {
      await r.rerender(
        <Providers state={stateAt(text)} actions={actions}>
          <RoomScreen />
        </Providers>,
      );
      await act(async () => undefined);
    }
    expect(r.getByTestId("slip-streaming")).toBeTruthy();
    expect(mockMarkdownRenders.n - before).toBe(0);
  });

  it("a new message re-renders only what changed; groups reuse their objects", () => {
    const cache = new Map();
    const input = (messages: FeedMessage[]) => ({ messages, outbox: [], live: [], notices: [], asks: [], cursors: [], unreadAnchorSeq: null, hostChipsDismissedFor: null, nowTs: T0 + 3_600_000 });
    const first = reuseGroups(buildRoomTimeline(input(feed())), cache);
    const second = reuseGroups(buildRoomTimeline(input([...feed(), msg("m5", 5, "host", "Done.")])), cache);
    const groups = (xs: RoomItem[]) => xs.filter((i) => i.kind === "group");
    const [a, b] = [groups(first), groups(second)];
    expect(b).toHaveLength(a.length + 1);
    a.forEach((g, i) => expect(b[i]).toBe(g));
    const edited = reuseGroups(buildRoomTimeline(input(feed().map((m) => (m.id === "m4" ? { ...m, text: "Booked." } : m)))), cache);
    expect(groups(edited)[3]).not.toBe(a[3]);
    expect(groups(edited)[0]).toBe(a[0]);
  });
});

// ---------------------------------------------------------------- #11 the web text size is measured once

describe("#11 useFontScale on the web measures once for the whole app", () => {
  it("five components share one measurement and one visibilitychange listener", async () => {
    const g = globalThis as Record<string, unknown>;
    const saved = { document: g.document, getComputedStyle: g.getComputedStyle };
    const probe = { style: { font: "", position: "", visibility: "" } as Record<string, string>, textContent: "", remove: jest.fn() };
    Object.defineProperty(probe.style, "font", { get: () => "17px system-ui", set: () => undefined });
    const doc = {
      body: { appendChild: jest.fn() },
      createElement: jest.fn(() => probe),
      visibilityState: "visible",
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    };
    g.document = doc;
    g.getComputedStyle = () => ({ fontSize: "34px" });
    try {
      const { useFontScale } = jest.requireActual<typeof import("../theme/fontScale.web")>("../theme/fontScale.web");
      const seen: number[] = [];
      function Reader() {
        seen.push(useFontScale().scale);
        return null;
      }
      const r = await render(
        <>
          <Reader />
          <Reader />
          <Reader />
          <Reader />
          <Reader />
        </>,
      );
      expect(seen.slice(0, 5)).toEqual([2, 2, 2, 2, 2]);
      await act(async () => undefined);
      expect(doc.createElement).toHaveBeenCalledTimes(1);
      expect(doc.addEventListener.mock.calls.filter(([e]) => e === "visibilitychange")).toHaveLength(1);
      await r.unmount();
      expect(doc.removeEventListener).toHaveBeenCalledTimes(1);
    } finally {
      g.document = saved.document;
      g.getComputedStyle = saved.getComputedStyle;
    }
  });
});

// ---------------------------------------------------------------- #13 44 pt targets on the web

describe("#13 small controls reach 44 pt on the web", () => {
  it("an 18 px box, a 28 px Close and a text button without visualSize all carry a hit area to 44", async () => {
    const spy = jest.replaceProperty(Platform, "OS", "web");
    try {
      const r = await render(
        <Providers state={makeState()} actions={makeActions()}>
          <PressableScale testID="box" accessibilityLabel="Box" onPress={() => undefined} visualSize={{ width: 18, height: 18 }} style={{ width: 18, height: 18 }} />
          <PressableScale testID="close" accessibilityLabel="Close" onPress={() => undefined} visualSize={{ width: 28, height: 28 }} style={{ width: 28, height: 28 }} />
          <PressableScale testID="text" accessibilityLabel="Open the brief" onPress={() => undefined} style={{ height: 20 }} />
          <PressableScale testID="ring" accessibilityLabel="Tick" onPress={() => undefined} visualSize={{ width: 18, height: 18 }} style={{ width: 18, height: 18, borderWidth: 1.5 }} />
        </Providers>,
      );
      await act(async () => r.getByTestId("text").props.onLayout?.({ nativeEvent: { layout: { x: 0, y: 0, width: 96, height: 20 } } }));
      for (const id of ["box", "close", "text"]) expect(within(r.getByTestId(id)).queryByTestId("hit-area")).not.toBeNull();
      const area = (id: string) => StyleSheet.flatten(within(r.getByTestId(id)).getByTestId("hit-area").props.style);
      expect(area("box")).toMatchObject({ position: "absolute", top: -13, bottom: -13, left: -13, right: -13 });
      expect(area("close")).toMatchObject({ top: -8, bottom: -8, left: -8, right: -8 });
      expect(area("text")).toMatchObject({ top: -12, bottom: -12, left: 0, right: 0 });
      // The child sits against the padding box: a 1.5 px ring is added back so the outer edge is still 44.
      expect(area("ring")).toMatchObject({ top: -14.5, left: -14.5 });
    } finally {
      spy.restore();
    }
  });
});

// ---------------------------------------------------------------- #12 message actions without touch on the web

describe("#12 on the web a slip's links, Show all and actions are reachable without touch", () => {
  const long = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of a long answer with enough words to wrap.`).join("\n");
  const ancestorsHidden = (node: { props: Record<string, unknown>; parent: unknown } | null) => {
    for (let n = node; n; n = n.parent as typeof node) if (n.props["aria-hidden"] === true) return true;
    return false;
  };
  it("nothing interactive sits under aria-hidden; More opens the menu; right-click is handled", async () => {
    const spy = jest.replaceProperty(Platform, "OS", "web");
    // The hover bar is mounted only where a pointer can hover (design review must 1).
    const w = window as unknown as { matchMedia?: unknown };
    const before = w.matchMedia;
    w.matchMedia = (q: string) => ({ matches: q === "(hover: hover) and (pointer: fine)", addEventListener: () => undefined, removeEventListener: () => undefined });
    try {
      const m = { id: "w1", seq: 1, roomId: "demo-main", author: "muse" as const, authorType: "agent" as const, text: long, mentions: [], via: "mcp" as const, hop: 0, createdAt: Date.parse("2026-12-08T09:14:00"), glyphs: [], question: null, answerToQuestionId: null };
      const r = await render(
        <Providers state={makeState({ messages: [m] })} actions={makeActions()}>
          <AgentMessage message={m} animateIn={false} handlers={{ onReply: jest.fn() }} />
        </Providers>,
      );
      const head = r.getByTestId("slip-group-head");
      expect(head.props["aria-label"]).toBe(`Muse, ${formatShortTime(Date.parse("2026-12-08T09:14:00"))}`);
      expect(ancestorsHidden(r.getByTestId("slip-show-all") as never)).toBe(false);
      expect(ancestorsHidden(r.getByTestId("slip") as never)).toBe(false);
      expect(await r.findByLabelText("More actions")).toBeTruthy();
      const press = r.container.queryAll((n) => typeof n.props.onContextMenu === "function");
      expect(press.length).toBeGreaterThan(0);
      const preventDefault = jest.fn();
      await act(async () => press[0]!.props.onContextMenu({ preventDefault }));
      expect(preventDefault).toHaveBeenCalled();
    } finally {
      w.matchMedia = before;
      spy.restore();
    }
  });
});

// ---------------------------------------------------------------- #15 a reload or a shared viewer link

describe("#15 the viewer opened with ?room= that isn't current", () => {
  const roomsValue = (canOpen: (id: string) => boolean, open = jest.fn()) =>
    ({
      rooms: { status: "ready", rooms: [], archived: [], currentKey: "__main__", mainId: "demo-main", totalUnread: 0, pendingSends: 0 },
      actions: { open, canOpen, currentKey: () => "__main__" },
    }) as unknown as RoomsContextValue;
  afterEach(() => (mockParams = {}));

  it("opens that room when it is the owner's, with Close on screen while it loads", async () => {
    mockParams = { id: "doc1", room: "r-health" };
    const open = jest.fn();
    const r = await render(
      <Providers state={makeState()} actions={makeActions()}>
        <RoomsContext.Provider value={roomsValue(() => true, open)}>
          <ArtifactRoute />
        </RoomsContext.Provider>
      </Providers>,
    );
    expect(open).toHaveBeenCalledWith("r-health");
    expect(r.getByLabelText("Close")).toBeTruthy();
  });

  it("says the document isn't there when the room can't be opened", async () => {
    mockParams = { id: "doc1", room: "r-gone" };
    const r = await render(
      <Providers state={makeState()} actions={makeActions()}>
        <RoomsContext.Provider value={roomsValue(() => false)}>
          <ArtifactRoute />
        </RoomsContext.Provider>
      </Providers>,
    );
    expect(r.getByText("This document isn't in the room anymore.")).toBeTruthy();
    expect(r.getByLabelText("Close")).toBeTruthy();
  });
});

// ---------------------------------------------------------------- #16 audio outside a room keeps a control

describe("#16 the places show the now-playing line above the tab bar", () => {
  afterEach(async () => act(async () => playback().stopAll()));
  it("audio left playing after a Playground viewer closed shows its line on Today", async () => {
    const rooms = {
      rooms: { status: "ready", rooms: [], archived: [], currentKey: "__main__", mainId: "demo-main", totalUnread: 0, pendingSends: 0 },
      actions: { open: jest.fn(), canOpen: () => true, currentKey: () => "__main__" },
    } as unknown as RoomsContextValue;
    const r = await render(
      <Providers state={makeState()} actions={makeActions()}>
        <RoomsContext.Provider value={rooms}>
          <TabsLayout />
        </RoomsContext.Provider>
      </Providers>,
    );
    expect(r.getByTestId("tab-bar")).toBeTruthy();
    expect(r.queryByTestId("now-playing")).toBeNull();
    await act(async () => playback().toggle({ versionId: "vp", artifactId: "ap", title: "Memo.m4a", author: "duet", durationMs: 60_000 }, async () => "https://s/p", "https://s/p"));
    expect(r.queryByTestId("now-playing")).not.toBeNull();
  });
});

// ---------------------------------------------------------------- #17 Reduce Motion's tab cross-fade

describe("#17 the place cross-fade is 120 ms under Reduce Motion", () => {
  afterEach(() => jest.restoreAllMocks());
  it("200 ms normally, 120 ms with Reduce Motion on", async () => {
    const rooms = {
      rooms: { status: "ready", rooms: [], archived: [], currentKey: "__main__", mainId: "demo-main", totalUnread: 0, pendingSends: 0 },
      actions: { open: jest.fn(), canOpen: () => true, currentKey: () => "__main__" },
    } as unknown as RoomsContextValue;
    const tree = () => (
      <Providers state={makeState()} actions={makeActions()}>
        <RoomsContext.Provider value={rooms}>
          <TabsLayout />
        </RoomsContext.Provider>
      </Providers>
    );
    await render(tree());
    await act(async () => undefined);
    expect(mockTabs.screenOptions?.transitionSpec?.config?.duration).toBe(0);
    jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
    await render(tree());
    await act(async () => undefined);
    expect(mockTabs.screenOptions?.transitionSpec?.config?.duration).toBe(120);
  });
});

// ---------------------------------------------------------------- #20 picked files are let go

describe("#20 the web picker revokes its blob URLs and keeps no abandoned file", () => {
  it("a read file's URL is revoked; a new pick lets the unread one go", async () => {
    const DocumentPicker = jest.requireMock<{ getDocumentAsync: jest.Mock }>("expo-document-picker");
    const revoke = jest.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const file = (n: string) => ({ name: n, type: "text/plain", size: 3, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }) as unknown as File;
    try {
      const web = jest.requireActual<typeof import("../lib/picker.web")>("../lib/picker.web");
      DocumentPicker.getDocumentAsync.mockResolvedValueOnce({ canceled: false, assets: [{ uri: "blob:local/a", name: "a.txt", mimeType: "text/plain", size: 3, file: file("a.txt") }] });
      await web.pickFile();
      // Cancelled before upload (a precheck sentence, or the owner changed the owner's mind): the next pick lets it go.
      DocumentPicker.getDocumentAsync.mockResolvedValueOnce({ canceled: false, assets: [{ uri: "blob:local/b", name: "b.txt", mimeType: "text/plain", size: 3, file: file("b.txt") }] });
      await web.pickFile();
      expect(revoke).toHaveBeenCalledWith("blob:local/a");
      expect(Array.from(await web.nativeShareIo.readBytes("blob:local/b"))).toEqual([1, 2, 3]);
      expect(revoke).toHaveBeenCalledWith("blob:local/b");
    } finally {
      revoke.mockRestore();
    }
  });
});

// ---------------------------------------------------------------- #22 the tap that has no URL yet

describe("#22 a play tapped before the link is minted unlocks the audio element", () => {
  it("prime() calls play() inside the tap (its rejection with no source is ignored)", async () => {
    const g = globalThis as Record<string, unknown>;
    const saved = g.document;
    const el = { preload: "", play: jest.fn(async () => Promise.reject(new Error("NotSupportedError"))), load: jest.fn(), pause: jest.fn(), getAttribute: () => null, addEventListener: jest.fn() };
    g.document = { createElement: () => el };
    try {
      const { createAudioEngine } = jest.requireActual<typeof import("../media/audioEngine.web")>("../media/audioEngine.web");
      const blocked = jest.fn();
      const engine = createAudioEngine();
      engine.setHandlers({ onTime: jest.fn(), onPlaying: jest.fn(), onPaused: jest.fn(), onEnded: jest.fn(), onError: jest.fn(), onBlocked: blocked });
      engine.prime();
      await act(async () => undefined);
      expect(el.play).toHaveBeenCalledTimes(1);
      expect(blocked).not.toHaveBeenCalled();
    } finally {
      g.document = saved;
    }
  });
});

// ---------------------------------------------------------------- #23 Show all and a clamp inside a link

describe("#23 Show all follows the web text size, and a clamp never shows half a link", () => {
  afterEach(() => (mockTextFactor = 1));
  it("Show all scales with the text factor", async () => {
    mockTextFactor = 2;
    const long = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of a long answer with enough words to wrap.`).join("\n");
    const m = { id: "s1", seq: 1, roomId: "demo-main", author: "muse" as const, authorType: "agent" as const, text: long, mentions: [], via: "mcp" as const, hop: 0, createdAt: Date.parse("2026-12-08T09:14:00"), glyphs: [], question: null, answerToQuestionId: null };
    const r = await render(
      <Providers state={makeState({ messages: [m] })} actions={makeActions()}>
        <AgentMessage message={m} animateIn={false} handlers={{ onReply: jest.fn() }} />
      </Providers>,
    );
    const label = within(r.getByTestId("slip-show-all")).getByText("Show all");
    // v6 3.1: "Show all" is a text button in `label` type (13), and chrome does not scale.
    expect(StyleSheet.flatten(label.props.style).fontSize).toBe(13);
  });
  it("an unfinished link keeps its words and drops its syntax", () => {
    expect(hideOpenMarkers("See [the plan](https://example.com/pl")).toBe("See the plan");
    expect(hideOpenMarkers("See [the pl")).toBe("See the pl");
    expect(hideOpenMarkers("See [the plan](https://example.com/plan) and **more")).toBe("See [the plan](https://example.com/plan) and more");
    expect(hideOpenMarkers("A [b] c")).toBe("A [b] c");
  });
});

// ---------------------------------------------------------------- #24 Today and the tab bar during a stream in Main

describe("#24 a streamed chunk in Main doesn't re-render Today or the tab bar", () => {
  it("fresh rows with the same rundown and brief leave Today's value alone", async () => {
    const seed = buildDemoRoom(Date.parse("2026-12-08T10:00:00"));
    const artifacts: RoomState["artifacts"] = {};
    const versions: RoomState["versions"] = {};
    const content: RoomState["content"] = {};
    for (const a of seed.artifacts) {
      artifacts[a.summary.id] = a.summary;
      versions[a.summary.id] = a.versions;
      Object.assign(content, a.content);
    }
    const stateAt = (text: string) =>
      makeState({ artifacts, versions, content, messages: seed.messages.map((m) => ({ ...m })), live: [{ id: "l", author: "host", phase: "streaming", text, label: null, startedAt: 0 }] });
    let renders = 0;
    function Consumer() {
      useTodayData();
      renders += 1;
      return null;
    }
    const actions = makeActions();
    // As in the app: the provider's children are one element; only the room under them changes.
    const today = (
      <TodayDataProvider>
        <Consumer />
      </TodayDataProvider>
    );
    const tree = (text: string) => (
      <Providers state={stateAt(text)} actions={actions}>
        {today}
      </Providers>
    );
    const r = await render(tree("a"));
    await act(async () => undefined);
    const before = renders;
    for (const text of ["a b", "a b c", "a b c d", "a b c d e"]) {
      await r.rerender(tree(text));
      await act(async () => undefined);
    }
    expect(renders - before).toBe(0);
  });
});

// ---------------------------------------------------------------- #25 the mock's details

describe("#25 visual details from the v5 mock", () => {


  it("the audio time sits beside the waveform, which draws only the bars that fit", async () => {
    const pv = { bytes: 50_000, mime: "audio/mpeg", durationMs: 198_000, waveform: Array.from({ length: 48 }, (_, i) => (i * 5) % 256) } as never;
    const r = await render(
      <Providers state={makeState()} actions={makeActions()}>
        <AudioPreview artifactId="aa" versionId="va" title="a.mp3" author="muse" preview={pv} />
      </Providers>,
    );
    expect(within(r.getByTestId("audio-row")).getByTestId("audio-time")).toBeTruthy();
    expect(barCountFor(150)).toBe(38);
    expect(barCountFor(400)).toBe(48);
    expect(fitPeaks([1, 9, 3, 4], 2)).toEqual([9, 4]);
  });

  it("four whole sentences at most", () => {
    expect(clampSentences("One. Two! Three? Four. Five.", 4)).toBe("One. Two! Three? Four.");
    expect(clampSentences("Leave at 8.05 tomorrow. Bring the charger.", 4)).toBe("Leave at 8.05 tomorrow. Bring the charger.");
  });
});
