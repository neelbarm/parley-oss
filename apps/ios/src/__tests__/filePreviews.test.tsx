// Ownership: WEB1 file previews — kind → preview mapping (unknown kinds included), one thing plays at a time, a 401
// mid-play re-mints and resumes, the Range probe's headers, waveform saved once, signed-URL cache, reserved media box,
// provenance placement, hostile titles, upload caps for audio/video, and the hosted web CSP.
import { MAX_AUDIO_UPLOAD_BYTES, MAX_UPLOAD_BYTES, MAX_VIDEO_UPLOAD_BYTES, signedFileTtlMs } from "@parley/core";
import { act, render, screen } from "@testing-library/react-native";
import fs from "node:fs";
import path from "node:path";
import { ArtifactCard, FILED_BY_YOU } from "../components/room/ArtifactCard";
import { AgentMessage, OwnerMessage } from "../components/room/Messages";
import { showsNowPlaying } from "../components/room/NowPlaying";
import { barHeight } from "../components/previews/AudioPreview";
import { MEDIA_MAX_HEIGHT, MEDIA_RADIUS, reservedHeight } from "../components/previews/media";
import type { ArtifactSummary, FeedMessage, VersionMeta } from "../data/types";
import { formatBytes, formatDuration } from "../lib/format";
import { precheckPicked, SHARE_ERRORS } from "../lib/upload";
import { createUrlCache, isOwnFileUrl, URL_EXPIRY_MARGIN_MS } from "../media/fileUrls";
import { PDF_WORKER_PATH } from "../media/pdf.web";
import { MAX_RECOVERIES, PLAY_ERROR, Playback, rangeProbe, type AudioEngine, type EngineEvents, type Track } from "../media/playback";
import { ensureWaveform, peaksFromChannels, resetWaveformAttempts, shouldDecodeWaveform, usableWaveform, WAVEFORM_MAX_BYTES } from "../media/waveform";
import { keepIndent } from "../components/previews/TextPreviews";
import { codeLanguage, codeLines, csvMiniTable, fileFooter, fileSentence, markdownLede, previewKindFor } from "../room/artifactPreview";
import { hiddenAgo, hiddenRowText } from "../room/hidden";
import { buildMessageMenu, HIDE_CONFIRM, isFiledLine } from "../room/messageMenu";
import { makeActions, makeState, Providers } from "./harness";

jest.mock("expo-router", () => {
  const Link = Object.assign(({ children }: { children: unknown }) => children, { AppleZoom: ({ children }: { children: unknown }) => children });
  return { useRouter: () => ({ push: jest.fn(), back: jest.fn() }), Link };
});

// ---------------------------------------------------------------- fakes

type FakeEngine = AudioEngine & { h: EngineEvents; loads: { url: string; startMs: number; autoplay: boolean }[]; plays: number; pauses: number; seeks: number[] };

function fakeEngine(): FakeEngine {
  const e = {
    h: null as unknown as EngineEvents,
    loads: [] as FakeEngine["loads"],
    plays: 0,
    pauses: 0,
    seeks: [] as number[],
    setHandlers: (h: EngineEvents) => {
      e.h = h;
    },
    prime: jest.fn(),
    load: (url: string, startMs: number, autoplay: boolean) => void e.loads.push({ url, startMs, autoplay }),
    play: () => void (e.plays += 1),
    pause: () => void (e.pauses += 1),
    seek: (ms: number) => void e.seeks.push(ms),
    unload: jest.fn(),
  };
  return e as FakeEngine;
}

const track = (id: string): Track => ({ versionId: id, artifactId: `a-${id}`, title: `${id}.mp3`, author: "muse", durationMs: 60_000 });
const flush = () => new Promise((r) => setTimeout(r, 0));

// ---------------------------------------------------------------- mapping

describe("kind → preview", () => {
  it("maps every known kind and sends unknown kinds to a one-sentence file card", () => {
    expect(previewKindFor("image")).toBe("image");
    expect(previewKindFor("audio")).toBe("audio");
    expect(previewKindFor("video")).toBe("video");
    expect(previewKindFor("pdf")).toBe("pdf");
    expect(previewKindFor("csv")).toBe("csv");
    expect(previewKindFor("code")).toBe("code");
    expect(previewKindFor("json")).toBe("code");
    expect(previewKindFor("markdown")).toBe("markdown");
    expect(previewKindFor("link")).toBe("link");
    expect(previewKindFor("blocks")).toBe("blocks");
    for (const k of ["html", "app", "svg", "office", "hologram", "map", "board"]) expect(previewKindFor(k)).toBe("sentence");
  });

  it("one sentence per kind it doesn't draw; sizes for binaries", () => {
    expect(fileSentence("html", null)).toBe("Web page, opens on your Mac with scripts off.");
    expect(fileSentence("office", { bytes: 245_760, mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" })).toBe("Word document, 240 KB.");
    expect(fileSentence("office", { bytes: 18_432, mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })).toBe("Spreadsheet, 18 KB.");
    expect(fileSentence("hologram", { bytes: 3_355_443, mime: "x/y" })).toBe("File, 3.2 MB.");
    expect(fileFooter("audio", 1, { bytes: 3_355_443, mime: "audio/mpeg" })).toBe("audio, 3.2 MB");
    expect(fileFooter("pdf", 1, { bytes: 1_782_579, mime: "application/pdf", pageCount: 12 })).toBe("pdf, 12 pages, 1.7 MB");
    expect(fileFooter("image", 2, { bytes: 245_760, mime: "image/png" })).toBe("image, second draft, 240 KB");
    // A document's sentence already says its size; the footer names the kind only.
    expect(fileFooter("office", 1, { bytes: 18_432, mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })).toBe("spreadsheet");
    expect(fileFooter("hologram", 1, { bytes: 512, mime: "x/y" })).toBe("file");
    expect(formatDuration(42_000)).toBe("0:42");
    expect(formatDuration(198_900)).toBe("3:18");
    expect(formatDuration(3_725_000)).toBe("1:02:05");
    expect(formatBytes(840)).toBe("840 B");
  });

  it("text previews: CSV 4 × 4 with '+ n rows', code 6 lines with its language, a note's first 3 plain lines", () => {
    const csv = ["a,b,c,d,e", ...Array.from({ length: 10 }, (_, i) => `${i},x,y,z,w`)].join("\n");
    const t = csvMiniTable(csv);
    expect(t.header).toEqual(["a", "b", "c", "d"]);
    expect(t.rows).toHaveLength(4);
    expect(t.rows[0]).toHaveLength(4);
    expect(t.more).toBe(6);
    expect(codeLines("code", "\n\n1\n2\n3\n4\n5\n6\n7\n8")).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect(codeLines("json", '{"a":1,"b":[1,2]}')[0]).toBe("{");
    expect(codeLanguage("code", "nightly-backup.sh")).toBe("bash");
    expect(codeLanguage("json", "restic config")).toBe("json");
    expect(codeLanguage("code", "notes")).toBeNull();
    expect(keepIndent("    --tag nightly")).toBe("\u00a0\u00a0\u00a0\u00a0--tag nightly");
    expect(markdownLede("# Restore drill\n\nPick a folder.\nRestore it.", 3, "Restore drill")).toEqual(["Pick a folder.", "Restore it."]);
    expect(markdownLede("# Big heading\n\n- [ ] first **step**\n\n```\ncode\n```\n> quoted <b>x</b>\nfourth")).toEqual(["Big heading", "first step", "quoted x"]);
  });
});

// ---------------------------------------------------------------- playback

describe("one thing plays at a time", () => {
  it("starting a second track replaces the first; a video starting pauses audio and audio pauses the video", () => {
    const engine = fakeEngine();
    const p = new Playback({ engine, probe: async () => null });
    const urlFor = jest.fn(async () => "u");
    p.toggle(track("a"), urlFor, "https://s/a");
    engine.h.onPlaying();
    expect(p.getSnapshot()).toMatchObject({ status: "playing", track: { versionId: "a" } });
    p.toggle(track("b"), urlFor, "https://s/b");
    expect(engine.loads.map((l) => l.url)).toEqual(["https://s/a", "https://s/b"]);
    expect(p.getSnapshot().track?.versionId).toBe("b");
    engine.h.onPlaying();
    const videoPause = jest.fn();
    p.claimExternal("video:v", videoPause);
    expect(engine.pauses).toBe(1);
    expect(p.getSnapshot().status).toBe("paused");
    p.toggle(track("a"), urlFor, "https://s/a2");
    expect(videoPause).toHaveBeenCalledTimes(1);
  });

  it("toggle on the playing track pauses; again resumes; a seek before playing sets where it starts", () => {
    const engine = fakeEngine();
    const p = new Playback({ engine, probe: async () => null });
    p.seek("a", 12_000);
    p.toggle(track("a"), async () => "u", "https://s/a");
    expect(engine.loads[0]).toEqual({ url: "https://s/a", startMs: 12_000, autoplay: true });
    engine.h.onPlaying();
    p.toggle(track("a"), async () => "u");
    expect(engine.pauses).toBe(1);
    engine.h.onPaused();
    p.toggle(track("a"), async () => "u");
    expect(engine.plays).toBe(1);
    p.seek("a", 30_000);
    expect(engine.seeks).toEqual([30_000]);
    expect(p.getSnapshot().positionMs).toBe(30_000);
  });

  it("without a minted URL the engine is primed inside the tap, then loads the minted URL", async () => {
    const engine = fakeEngine();
    const p = new Playback({ engine, probe: async () => null });
    p.toggle(track("a"), async () => "https://s/minted");
    expect(engine.prime).toHaveBeenCalled();
    await flush();
    expect(engine.loads[0]?.url).toBe("https://s/minted");
  });
});

describe("a link that expires mid-play", () => {
  it("probes with Range: bytes=0-0; on 401 it re-mints (fresh) and resumes at the same position", async () => {
    const engine = fakeEngine();
    const probe = jest.fn(async () => 401);
    const p = new Playback({ engine, probe });
    const urlFor = jest.fn(async (_id: string, fresh: boolean) => (fresh ? "https://s/fresh" : "https://s/old"));
    p.toggle(track("a"), urlFor, "https://s/old");
    engine.h.onPlaying();
    engine.h.onTime(41_500, 60_000);
    engine.h.onError();
    await flush();
    await flush();
    expect(probe).toHaveBeenCalledWith("https://s/old");
    expect(urlFor).toHaveBeenCalledWith("a", true);
    expect(engine.loads.at(-1)).toEqual({ url: "https://s/fresh", startMs: 41_500, autoplay: true });
    engine.h.onPlaying();
    expect(p.getSnapshot()).toMatchObject({ status: "playing", positionMs: 41_500 });
  });

  it("a link that still answers 206 means the file itself is broken: one sentence, no re-mint loop", async () => {
    const engine = fakeEngine();
    const urlFor = jest.fn(async () => "https://s/x");
    const p = new Playback({ engine, probe: async () => 206 });
    p.toggle(track("a"), urlFor, "https://s/x");
    engine.h.onError();
    await flush();
    expect(urlFor).not.toHaveBeenCalled();
    expect(p.getSnapshot()).toMatchObject({ status: "error", error: PLAY_ERROR });
  });

  it("gives up after the allowed recoveries", async () => {
    const engine = fakeEngine();
    const p = new Playback({ engine, probe: async () => 403 });
    p.toggle(track("a"), async () => "https://s/n", "https://s/0");
    for (let i = 0; i <= MAX_RECOVERIES; i += 1) {
      engine.h.onError();
      await flush();
      await flush();
    }
    expect(engine.loads).toHaveLength(1 + MAX_RECOVERIES);
    expect(p.getSnapshot().status).toBe("error");
  });

  it("the probe asks for one byte with a Range header and no credentials", async () => {
    const fetcher = jest.fn(async () => ({ status: 401 }) as Response);
    expect(await rangeProbe("https://deploy.convex.site/files/signed/t", fetcher as unknown as typeof fetch)).toBe(401);
    expect(fetcher).toHaveBeenCalledWith("https://deploy.convex.site/files/signed/t", expect.objectContaining({ headers: { Range: "bytes=0-0" }, credentials: "omit" }));
    expect(await rangeProbe("x", (async () => Promise.reject(new Error("cors"))) as unknown as typeof fetch)).toBeNull();
  });
});

describe("waveform", () => {
  beforeEach(resetWaveformAttempts);

  it("48 integers 0–255, the loudest bucket at 255", () => {
    const ch = new Float32Array(4800);
    for (let i = 0; i < ch.length; i += 1) ch[i] = Math.sin(i) * (i / ch.length);
    const peaks = peaksFromChannels([ch]);
    expect(peaks).toHaveLength(48);
    expect(Math.max(...peaks)).toBe(255);
    expect(peaks.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)).toBe(true);
    expect(peaks[0]!).toBeLessThan(peaks[47]!);
    expect(usableWaveform(peaks)).toEqual(peaks);
    expect(usableWaveform([1, 2])).toBeNull();
    expect(barHeight(null)).toBe(2);
    expect(barHeight(255)).toBe(28);
  });

  it("is decoded and saved once per version, however often it is played", async () => {
    const peaks = Array.from({ length: 48 }, (_, i) => i);
    const decode = jest.fn(async () => peaks);
    const save = jest.fn(async () => true);
    expect(await ensureWaveform({ artifactId: "a", versionId: "v", url: "https://s/v" }, { decode, save })).toEqual(peaks);
    expect(await ensureWaveform({ artifactId: "a", versionId: "v", url: "https://s/v" }, { decode, save })).toBeNull();
    expect(decode).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith("a", "v", peaks);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("is never decoded for big or long files (the decode is bounded; flat bars stay)", () => {
    expect(shouldDecodeWaveform({ bytes: 3_000_000, durationMs: 180_000 })).toBe(true);
    expect(shouldDecodeWaveform({ bytes: 3_000_000, durationMs: null })).toBe(true);
    expect(shouldDecodeWaveform({ bytes: WAVEFORM_MAX_BYTES + 1, durationMs: 60_000 })).toBe(false);
    expect(shouldDecodeWaveform({ bytes: 24 * 1024 * 1024, durationMs: 25 * 60_000 })).toBe(false);
    expect(shouldDecodeWaveform({ bytes: 2_000_000, durationMs: 11 * 60_000 })).toBe(false);
    expect(shouldDecodeWaveform(null)).toBe(false);
  });

  it("a failed decode (no CORS, iPhone build) saves nothing", async () => {
    const save = jest.fn(async () => true);
    expect(await ensureWaveform({ artifactId: "a", versionId: "w", url: "u" }, { decode: async () => null, save })).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });
});

describe("signed URLs", () => {
  it("are cached until a minute before expiry (5 min files, 60 min media), shared while in flight, re-minted on fresh", async () => {
    let now = 0;
    let n = 0;
    const mint = jest.fn(async (v: string) => ({ url: `https://s/files/signed/${v}-${++n}`, kind: v.startsWith("aud") ? "audio" : "image" }));
    const cache = createUrlCache(mint, () => now);
    const [x, y] = await Promise.all([cache.get("img"), cache.get("img")]);
    expect(x).toBe(y);
    expect(mint).toHaveBeenCalledTimes(1);
    now = signedFileTtlMs("image") - URL_EXPIRY_MARGIN_MS - 1;
    expect(await cache.get("img")).toBe(x);
    now += 2;
    expect(await cache.get("img")).not.toBe(x);
    const a1 = await cache.get("aud");
    now += 30 * 60_000;
    expect(await cache.get("aud")).toBe(a1);
    expect(await cache.get("aud", { fresh: true })).not.toBe(a1);
  });

  it("only the app's own file routes count", () => {
    expect(isOwnFileUrl("https://d.convex.site/files/signed/t", "https://d.convex.site")).toBe(true);
    expect(isOwnFileUrl("https://evil.example/files/signed/t", "https://d.convex.site")).toBe(false);
    expect(isOwnFileUrl("https://d.convex.site/api/other", "https://d.convex.site")).toBe(false);
    expect(isOwnFileUrl("/assets/demo/x.png", null)).toBe(true);
    expect(isOwnFileUrl("//evil.example/x", null)).toBe(false);
  });
});

describe("reserved media box", () => {
  it("reserves the stored aspect, capped at 320, with concentric corners", () => {
    expect(reservedHeight(321, 800, 480)).toBe(193);
    expect(reservedHeight(321, 1080, 1920)).toBe(MEDIA_MAX_HEIGHT);
    expect(reservedHeight(320, null, null)).toBe(240);
    expect(reservedHeight(300, 4000, 100)).toBe(120);
    expect(MEDIA_RADIUS).toBe(0);
  });
});

describe("now playing line", () => {
  it("shows only while playing (or paused mid-way) with the card off screen", () => {
    const base = { track: track("a"), status: "playing" as const, positionMs: 1000, durationMs: 60_000, error: null, onScreen: false };
    expect(showsNowPlaying(base)).toBe(true);
    expect(showsNowPlaying({ ...base, onScreen: true })).toBe(false);
    expect(showsNowPlaying({ ...base, status: "idle" })).toBe(false);
    expect(showsNowPlaying({ ...base, status: "paused", positionMs: 0 })).toBe(false);
    expect(showsNowPlaying({ ...base, track: null })).toBe(false);
  });
});

// ---------------------------------------------------------------- rendering

const NOW = Date.parse("2026-12-07T21:00:00");

function fileSeed(id: string, kind: string, title: string, preview: VersionMeta["preview"], extra: Partial<ArtifactSummary> = {}) {
  const summary: ArtifactSummary = {
    id, roomId: "demo-main", author: "muse", title, kind: kind as ArtifactSummary["kind"], currentVersion: 1, filedBy: null, ticks: {}, slug: null, createdAt: NOW, updatedAt: NOW, pinOrder: null, preview, ...extra,
  };
  const version: VersionMeta = { id: `${id}-v1`, n: 1, kind, title, mime: preview?.mime ?? "text/plain", size: preview?.bytes ?? 0, madeBy: summary.author, url: null, createdAt: NOW, preview };
  return { summary, version };
}

async function renderCards(seeds: ReturnType<typeof fileSeed>[], content: Record<string, string> = {}) {
  const state = makeState({
    artifacts: Object.fromEntries(seeds.map((s) => [s.summary.id, s.summary])),
    versions: Object.fromEntries(seeds.map((s) => [s.summary.id, [s.version]])),
    content,
  });
  const actions = makeActions();
  await render(
    <Providers state={state} actions={actions}>
      {seeds.map((s) => (
        <ArtifactCard key={s.summary.id} artifactId={s.summary.id} />
      ))}
    </Providers>,
  );
  await act(async () => undefined);
  return actions;
}

describe("cards", () => {
  it("draw each kind's preview, and an unknown kind is a file card that does not throw", async () => {
    const actions = await renderCards(
      [
        fileSeed("img", "image", "Chart", { bytes: 3707, mime: "image/png", width: 800, height: 480 }),
        fileSeed("aud", "audio", "Chime", { bytes: 50_199, mime: "audio/mpeg", durationMs: 6200, waveform: null }),
        fileSeed("vid", "video", "Drill", { bytes: 43_343, mime: "video/mp4", durationMs: 4000, width: 640, height: 360 }),
        fileSeed("csv", "csv", "Runs", null),
        fileSeed("code", "code", "nightly-backup.sh", null),
        fileSeed("future", "hologram", "Future thing", { bytes: 512, mime: "x/y" }),
      ],
      { "csv-v1": "date,files\n1,2\n3,4", "code-v1": "#!/usr/bin/env bash\nset -e\necho hi" },
    );
    expect(screen.getByTestId("card-image")).toBeTruthy();
    expect(screen.getByTestId("preview-image")).toBeTruthy();
    expect(screen.getByLabelText("Play Chime")).toBeTruthy();
    expect(screen.getByText("0:00 / 0:06")).toBeTruthy();
    expect(screen.getByLabelText("Play Drill")).toBeTruthy();
    expect(screen.getByText("0:04")).toBeTruthy();
    expect(screen.getByTestId("preview-csv")).toBeTruthy();
    // Code and audio carry their meta in the header; no footer row (polish #5).
    expect(screen.getByText("bash, v1")).toBeTruthy();
    expect(screen.getByTestId("card-sentence")).toBeTruthy();
    expect(screen.getByText("File, 512 B.")).toBeTruthy();
    expect(screen.getByText("0:06")).toBeTruthy();
    // Media mints its signed URL through the room (never an agent's address).
    expect(actions.fileUrl).toHaveBeenCalledWith("img-v1");
  });

  it("live: before the version list arrives, the media box and the player row are already drawn from the summary", async () => {
    const img = fileSeed("img2", "image", "Chart", { bytes: 3707, mime: "image/png", width: 800, height: 480 });
    const aud = fileSeed("aud2", "audio", "Memo", { bytes: 50_199, mime: "audio/mpeg", durationMs: 6200, waveform: null });
    const actions = makeActions();
    await render(
      <Providers state={makeState({ artifacts: { img2: img.summary, aud2: aud.summary }, versions: {} })} actions={actions}>
        <ArtifactCard artifactId="img2" />
        <ArtifactCard artifactId="aud2" />
      </Providers>,
    );
    expect(screen.getByTestId("preview-image")).toBeTruthy();
    expect(screen.getByText("0:00 / 0:06")).toBeTruthy();
    expect(screen.getByLabelText("Play Memo").props.accessibilityState?.disabled).toBe(true);
    expect(actions.fileUrl).not.toHaveBeenCalled();
    expect(actions.ensureArtifact).toHaveBeenCalledWith("img2");
  });

  it("a hostile title or CSV cell renders as plain text", async () => {
    const hostile = '<img src=x onerror="alert(1)"> **bold** [x](javascript:alert(1))';
    await renderCards([fileSeed("h", "csv", hostile, null)], { "h-v1": `name,v\n${'"<script>alert(1)</script>"'},1` });
    expect(screen.getByText(hostile)).toBeTruthy();
    expect(screen.getByText("<script>alert(1)</script>")).toBeTruthy();
  });

  it("provenance: 'filed by you' ends the card footer, never the title or a margin", async () => {
    await renderCards([fileSeed("pdf", "pdf", "restore-runbook.pdf", { bytes: 1757, mime: "application/pdf", pageCount: 2 }, { filedBy: "owner" })]);
    const footer = screen.getByTestId("card-footer");
    expect(footer.props.children).toBe(`pdf, 2 pages, 2 KB, ${FILED_BY_YOU}`);
    expect(screen.queryByText(new RegExp(`restore-runbook\\.pdf.*${FILED_BY_YOU}`))).toBeNull();
  });
});

const msg = (d: Partial<FeedMessage> & Pick<FeedMessage, "id" | "author" | "text">): FeedMessage => ({
  seq: 1, roomId: "demo-main", authorType: d.author === "owner" ? "human" : "agent", mentions: [], via: "mcp", hop: 0, createdAt: NOW, glyphs: [], question: null, answerToQuestionId: null, ...d,
});

describe("messages", () => {
  it("'pasted by you' sits after the author's name on the name line", async () => {
    await render(
      <Providers state={makeState()} actions={makeActions()}>
        <AgentMessage message={msg({ id: "p1", author: "dots", text: "From ChatGPT.", via: "paste" })} live={null} group={null} animateIn={false} handlers={{ onReply: jest.fn() }} />
      </Providers>,
    );
    // Provenance joins the group's one time with a comma ("pasted by you, 9:21").
    const label = screen.getByText(/^pasted by you, \d{1,2}:\d{2}(\s[AP]M)?$/);
    expect(label.props.numberOfLines).toBe(1);
    expect(screen.getByText("Dots")).toBeTruthy();
  });

  it("a file the owner shared shows its card, not the server's 'Filed …' line", async () => {
    const seed = fileSeed("runbook", "pdf", "restore-runbook.pdf", { bytes: 1757, mime: "application/pdf", pageCount: 2 }, { filedBy: "owner", author: "owner" });
    const text = 'Filed "restore-runbook.pdf" (pdf, v1) from @owner';
    expect(isFiledLine(text)).toBe(true);
    expect(isFiledLine("Filed it under misc")).toBe(false);
    await render(
      <Providers state={makeState({ artifacts: { runbook: seed.summary }, versions: { runbook: [seed.version] } })} actions={makeActions()}>
        <OwnerMessage message={msg({ id: "f1", author: "owner", text, artifactId: "runbook", artifactVersion: 1 })} group={{ showHeader: false, tightGap: false } as never} animateIn={false} handlers={{ onReply: jest.fn() }} />
      </Providers>,
    );
    expect(screen.queryByText(text)).toBeNull();
    expect(screen.getByText("restore-runbook.pdf")).toBeTruthy();
  });

  it("every message offers 'Hide from this room' behind a plain confirm; hidden rows read as who: what", () => {
    const menu = buildMessageMenu(msg({ id: "x", author: "muse", text: "hi" }), "connected");
    expect(menu.items.at(-1)).toMatchObject({ id: "hide", title: "Hide from this room" });
    expect(buildMessageMenu(msg({ id: "y", author: "owner", text: "mine" }), null).items.some((i) => i.id === "hide")).toBe(true);
    expect(HIDE_CONFIRM.confirmLabel).toBe("Hide");
    expect(hiddenRowText({ id: "x", seq: 1, author: "muse", text: "hi there", artifactId: null, createdAt: 1, hiddenAt: 2 }, null)).toBe("Muse: hi there");
    expect(hiddenAgo(1000, 30_000)).toBe("Hidden just now");
    expect(hiddenAgo(0, 5 * 60_000)).toBe("Hidden 5 min ago");
    expect(hiddenRowText({ id: "f", seq: 2, author: "owner", text: 'Filed "a.pdf" (pdf, v1) from @owner', artifactId: "a", createdAt: 1, hiddenAt: 2 }, "a.pdf")).toBe("You: a.pdf");
  });
});

// ---------------------------------------------------------------- uploads and the hosted web build

describe("upload caps for audio and video", () => {
  it("audio up to 25 MB, video up to 50 MB, everything else 10 MB, each with its own sentence", () => {
    expect(precheckPicked({ name: "clip.mov", mime: "video/quicktime", size: 10 })).toBeNull();
    expect(precheckPicked({ name: "song.mp3", mime: "audio/mpeg", size: MAX_AUDIO_UPLOAD_BYTES })).toBeNull();
    expect(precheckPicked({ name: "song.mp3", mime: "audio/mpeg", size: MAX_AUDIO_UPLOAD_BYTES + 1 })).toBe(SHARE_ERRORS.tooBigAudio);
    expect(precheckPicked({ name: "talk.m4a", mime: "", size: 12 * 1024 * 1024 })).toBeNull();
    expect(precheckPicked({ name: "clip.mp4", mime: "video/mp4", size: MAX_VIDEO_UPLOAD_BYTES })).toBeNull();
    expect(precheckPicked({ name: "clip.mp4", mime: "video/mp4", size: MAX_VIDEO_UPLOAD_BYTES + 1 })).toBe(SHARE_ERRORS.tooBigVideo);
    expect(precheckPicked({ name: "doc.pdf", mime: "application/pdf", size: MAX_UPLOAD_BYTES + 1 })).toBe(SHARE_ERRORS.tooBig);
    for (const name of ["a.wav", "a.ogg", "a.aac", "a.m4v"]) expect(precheckPicked({ name, mime: "", size: 10 })).toBeNull();
  });
});

describe("hosted web headers", () => {
  const root = path.resolve(__dirname, "../..");
  const vercel = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8")) as { headers: { source: string; headers: { key: string; value: string }[] }[] };
  const csp = vercel.headers.find((h) => h.source === "/(.*)")!.headers.find((h) => h.key === "Content-Security-Policy")!.value;
  const dir = (name: string) => csp.split(";").map((d) => d.trim()).find((d) => d.startsWith(`${name} `)) ?? "";

  it("lets pdf.js run its same-origin worker and media load from the Convex site, and nothing looser", () => {
    // The worker is a same-origin file: no blob: workers (review web wave 1 #8).
    expect(dir("worker-src")).toBe("worker-src 'self'");
    expect(dir("script-src")).not.toMatch(/unsafe-eval|unsafe-inline|wasm-unsafe-eval|blob:|data:/);
    expect(dir("media-src")).toMatch(/^media-src 'self' blob: https:\/\/[a-z0-9-]+\.convex\.site$/);
    expect(dir("img-src")).toMatch(/https:\/\/[a-z0-9-]+\.convex\.site$/);
    expect(dir("connect-src")).toMatch(/https:\/\/[a-z0-9-]+\.convex\.site/);
    expect(dir("connect-src")).not.toMatch(/blob:|\*/);
    expect(dir("object-src")).toBe("object-src 'none'");
    expect(dir("frame-ancestors")).toBe("frame-ancestors 'none'");
    expect(csp).not.toMatch(/frame-src|child-src/);
  });

  it("the export ships the worker where the loader looks for it", () => {
    const script = fs.readFileSync(path.join(root, "scripts/export-web.mjs"), "utf8");
    expect(PDF_WORKER_PATH).toBe("/pdfjs/pdf.worker.min.js");
    expect(script).toContain('path.join(dist, "pdfjs/pdf.worker.min.js")');
    expect(script).toContain("pdfjs-dist/legacy/build/pdf.worker.min.mjs");
  });
});
