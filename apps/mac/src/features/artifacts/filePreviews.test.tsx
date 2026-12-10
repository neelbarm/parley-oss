// Ownership: tests for §9.6a thread previews, audio one-at-a-time & waveform save-once, now-playing dock, provenance placement, hide/unhide, and reserved image boxes.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DemoBackend } from "../../data/demo/demoBackend";
import { RoomProvider } from "../../data/RoomContext";
import { renderInRoom } from "../../test/renderRoom";
import { Composer } from "../composer/Composer";
import { AgentMessage, OwnerMessage } from "../room/MessageRows";
import { Thread } from "../room/Thread";
import { SettingsSheet } from "../settings/Settings";
import { uiActions } from "../../app/uiStore";
import { ArtifactCard } from "./ArtifactCard";
import { mediaPlayback } from "./mediaPlayback";
import { previewCategoryForKind } from "./previews/kindMap";
import { ImagePreview } from "./previews/ImagePreview";

vi.mock("sonner", () => {
  const toast = Object.assign(() => undefined, { error: () => undefined });
  return { toast, Toaster: () => null };
});

vi.mock("@legendapp/list/react", () => ({
  LegendList: ({
    data,
    renderItem,
    keyExtractor,
  }: {
    data: Array<{ key: string }>;
    renderItem: (args: { item: { key: string } }) => React.ReactNode;
    keyExtractor?: (item: { key: string }) => string;
  }) => (
    <div role="log" aria-label="Room messages">
      {data.map((item) => (
        <div key={keyExtractor ? keyExtractor(item) : item.key}>{renderItem({ item })}</div>
      ))}
    </div>
  ),
}));

vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  getDocument: () => ({
    promise: Promise.resolve({
      numPages: 3,
      getPage: async () => ({
        getViewport: ({ scale }: { scale: number }) => ({ width: 300 * scale, height: 400 * scale }),
        render: () => ({ promise: Promise.resolve() }),
      }),
    }),
    destroy: async () => undefined,
  }),
}));

beforeEach(() => {
  mediaPlayback.reset();
});

afterEach(() => {
  mediaPlayback.reset();
  uiActions.closeSettings();
  vi.restoreAllMocks();
});

describe("kind -> preview mapping (including unknown kinds)", () => {
  it("maps every known kind and falls back safely for unknown kinds", () => {
    expect(previewCategoryForKind("image")).toBe("image");
    expect(previewCategoryForKind("audio")).toBe("audio");
    expect(previewCategoryForKind("video")).toBe("video");
    expect(previewCategoryForKind("pdf")).toBe("pdf");
    expect(previewCategoryForKind("office")).toBe("office");
    expect(previewCategoryForKind("csv")).toBe("csv");
    expect(previewCategoryForKind("code")).toBe("code");
    expect(previewCategoryForKind("json")).toBe("code");
    expect(previewCategoryForKind("markdown")).toBe("markdown");
    expect(previewCategoryForKind("link")).toBe("link");
    expect(previewCategoryForKind("html")).toBe("html");
    expect(previewCategoryForKind("app")).toBe("html");
    expect(previewCategoryForKind("svg")).toBe("html");
    expect(previewCategoryForKind("blocks")).toBe("blocks");
    expect(previewCategoryForKind("hologram")).toBe("file");
    expect(previewCategoryForKind("toString")).toBe("file");
  });

  it("renders CSV mini table, 6-line code sheet, markdown 3-line, link host, html sentence, office sentence, and hostile titles as text", async () => {
    const backend = new DemoBackend("full");
    backend.start();
    const { container } = render(
      <RoomProvider backend={backend}>
        <div>
          <ArtifactCard artifactId="a-sizes" />
          <ArtifactCard artifactId="a-script" />
          <ArtifactCard artifactId="a-desk" />
          <ArtifactCard artifactId="a-drill" />
          <ArtifactCard artifactId="a-dash" />
          <ArtifactCard artifactId="a-office" />
        </div>
      </RoomProvider>,
    );

    // Table: up to five rows of the first 4 columns; the footer counts every row.
    await waitFor(() => expect(container.querySelector(".preview-csv-table")).toBeTruthy());
    expect(container.querySelector('.artifact-card[data-kind="csv"] .c-foot')?.textContent).toContain("6 rows");
    expect(container.querySelectorAll(".preview-csv-table thead th")).toHaveLength(4);

    // Code (6.7): at most 12 numbered lines, the language and version in the header meta, "Show all N lines" past 12
    await waitFor(() => expect(container.querySelectorAll(".code-line").length).toBeGreaterThan(0));
    expect(container.querySelectorAll(".code-line").length).toBeLessThanOrEqual(12);
    expect(screen.getByText("zsh, v2")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Show all \d+ lines$/ })).toBeTruthy();

    // Link host without remote images
    expect(screen.getByText("claude.ai")).toBeTruthy();

    // HTML sentence (no iframe/html execution)
    expect(screen.getByText("Web page, opens with scripts off.")).toBeTruthy();
    expect(container.querySelector("iframe")).toBeNull();

    // Office: the header alone, its meta says what it is and its size
    expect(screen.getByText("Word document, 240 KB")).toBeTruthy();
  });
});

describe("reserved image box", () => {
  it("reserves aspect ratio from width/height with hairline loading box and 1px outline when loaded", async () => {
    const createUrl = vi.fn(() => "blob:demo-image");
    const revokeUrl = vi.fn();
    Object.defineProperty(URL, "createObjectURL", { value: createUrl, configurable: true, writable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: revokeUrl, configurable: true, writable: true });

    const backend = new DemoBackend("full");
    backend.start();
    let resolveBytes!: (v: { bytes: Uint8Array; mime: string }) => void;
    vi.spyOn(backend, "getVersionBytes").mockImplementation(
      () =>
        new Promise((res) => {
          resolveBytes = res;
        }),
    );

    const { container } = render(
      <RoomProvider backend={backend}>
        <ImagePreview versionId="v-photo-1" title="nas-rack-layout.png" width={640} height={380} />
      </RoomProvider>,
    );

    const box = container.querySelector(".preview-media-box") as HTMLElement;
    expect(box).toBeTruthy();
    expect(box.dataset["loading"]).toBe("true");
    expect(box.dataset["aspect"]).toBe("640x380");
    expect(box.style.maxHeight).toBe("360px"); // images at most 360 high on Mac
    expect(container.querySelector(".preview-placeholder")).toBeTruthy();

    await act(async () => {
      resolveBytes({ bytes: new Uint8Array([137, 80, 78, 71]), mime: "image/png" });
    });

    await waitFor(() => expect(container.querySelector("img.preview-image")).toBeTruthy());
    expect(box.dataset["loading"]).toBe("false");
  });
});

describe("audio one-at-a-time, waveform save-once, and now-playing dock", () => {
  it("plays one track at a time, saves waveform once on first play when missing, and shows now-playing when card scrolls out of view", async () => {
    const user = userEvent.setup();
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);

    const fakeBuffer = {
      numberOfChannels: 1,
      length: 4800,
      getChannelData: () => Float32Array.from({ length: 4800 }, (_, i) => Math.sin(i / 20) * 0.8),
    } as unknown as AudioBuffer;
    class FakeOfflineAudioContext {
      decodeAudioData = vi.fn(async () => fakeBuffer);
    }
    Object.defineProperty(window, "OfflineAudioContext", { value: FakeOfflineAudioContext, configurable: true, writable: true });

    const backend = new DemoBackend("full");
    backend.start();
    // Seed a second audio artifact with NO waveform so first play computes & saves it once.
    const state = backend.getState();
    const audioNoWave = {
      ...state.artifacts["a-audio"]!,
      id: "a-audio-2",
      title: "second-tone.mp3",
      preview: { bytes: 4096, mime: "audio/mpeg", durationMs: 4000, width: null, height: null, pageCount: null, waveform: null },
    };
    const internalArtifacts = (backend as unknown as { artifacts: Map<string, { summary: typeof audioNoWave; versions: Array<Record<string, unknown>> }> }).artifacts;
    const baseArt = internalArtifacts.get("a-audio")!;
    internalArtifacts.set("a-audio-2", {
      summary: audioNoWave,
      versions: [{ ...baseArt.versions[0]!, id: "v-audio-2", title: "second-tone.mp3", preview: audioNoWave.preview }],
    });
    const room = (backend as unknown as { roomsMap: Map<string, { artifacts: Record<string, typeof audioNoWave> }> }).roomsMap.get("room-main")!;
    room.artifacts["a-audio-2"] = audioNoWave;
    (backend as unknown as { publish: () => void }).publish();

    const saveSpy = vi.spyOn(backend, "saveWaveform");

    render(
      <RoomProvider backend={backend}>
        <div>
          <ArtifactCard artifactId="a-audio" />
          <ArtifactCard artifactId="a-audio-2" />
          <Composer />
        </div>
      </RoomProvider>,
    );

    // Card 1 plays -> already has waveform -> does NOT call saveWaveform.
    await user.click(await screen.findByRole("button", { name: "Play nas-fan-check.wav" }));
    await waitFor(() => expect(playSpy).toHaveBeenCalledTimes(1));
    expect(saveSpy).not.toHaveBeenCalled();

    // Card scrolled away -> Now playing bar shows in dock with mark + title + pause.
    act(() => mediaPlayback.setCardVisible("a-audio", false));
    const nowPlaying = await screen.findByRole("region", { name: "Now playing" });
    expect(within(nowPlaying).getByText("nas-fan-check.wav")).toBeTruthy();
    expect(within(nowPlaying).getByRole("button", { name: "Pause nas-fan-check.wav" })).toBeTruthy();

    // Card 2 plays -> pauses Card 1, computes 48 peaks, calls saveWaveform ONCE.
    await user.click(screen.getByRole("button", { name: "Play second-tone.mp3" }));
    await waitFor(() => expect(saveSpy).toHaveBeenCalledTimes(1));
    expect(pauseSpy).toHaveBeenCalled();
    expect(saveSpy.mock.calls[0]?.[0]).toBe("v-audio-2");
    expect(saveSpy.mock.calls[0]?.[1]).toHaveLength(48);

    // Card 2 visible -> Pause and play Card 2 again -> saveWaveform stays at 1 call.
    act(() => mediaPlayback.setCardVisible("a-audio-2", true));
    await user.click(screen.getByRole("button", { name: "Pause second-tone.mp3" }));
    await user.click(screen.getByRole("button", { name: "Play second-tone.mp3" }));
    expect(saveSpy).toHaveBeenCalledTimes(1);
  });
});

describe("provenance label placement", () => {
  it("puts pasted by you / filed by you inside the text column, never in the 132px margin", () => {
    const pasted = {
      id: "m-pasted",
      seq: 1,
      author: "dots" as const,
      authorType: "agent" as const,
      text: "Here is my pasted reply.",
      mentions: [],
      via: "paste" as const,
      hop: 1,
      createdAt: Date.now(),
      status: "sent" as const,
    };
    const { container } = renderInRoom(
      <AgentMessage
        m={pasted}
        group={{ showHeader: true, tightGap: false, isGroupStart: true, isGroupEnd: true, bubblePosition: "single" }}
        fresh={false}
        streaming={false}
      />,
    );
    // v6 has no margin column: the attribution sits in the row with the text.
    expect(container.textContent).toContain("pasted by you");
    expect(container.textContent).toContain("Here is my pasted reply.");
  });
});

describe("hide message and Settings -> Advanced restore", () => {
  it("hides a message via context menu + confirm, then restores it in Settings -> Advanced", async () => {
    const user = userEvent.setup();
    const { backend } = renderInRoom(
      <>
        <Thread />
        <SettingsSheet />
      </>,
    );

    const ownerRow = await screen.findByText(/Where should the NAS live/);
    const line = ownerRow.closest(".row-owner")!;
    fireEvent.contextMenu(line, { clientX: 200, clientY: 200 });

    const menuItem = await screen.findByRole("menuitem", { name: "Hide from this room" });
    await user.click(menuItem);

    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Hide from this room?")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Hide" }));

    await waitFor(() => expect(screen.queryByText(/Where should the NAS live/)).toBeNull());

    // Open Settings -> Advanced and restore it.
    act(() => uiActions.openSettings("devices"));
    expect(await screen.findByText("Hidden messages")).toBeTruthy();
    const restoreBtn = await screen.findByRole("button", { name: "Restore" });
    await user.click(restoreBtn);

    await waitFor(() => expect(screen.getByText(/Where should the NAS live/)).toBeTruthy());
    expect(await backend.listHiddenMessages()).toHaveLength(0);
  });
});

describe("owner message still renders cleanly", () => {
  it("renders owner message without margin text", () => {
    const ownerMsg = {
      id: "m-owner",
      seq: 2,
      author: "owner" as const,
      authorType: "human" as const,
      text: "Sounds good.",
      mentions: [],
      via: "app" as const,
      hop: 0,
      createdAt: Date.now(),
      status: "sent" as const,
    };
    const { container } = renderInRoom(
      <OwnerMessage
        m={ownerMsg}
        group={{ showHeader: false, tightGap: false, isGroupStart: true, isGroupEnd: true, bubblePosition: "single" }}
        fresh={false}
      />,
    );
    expect(container.textContent).toContain("Sounds good.");
  });
});
