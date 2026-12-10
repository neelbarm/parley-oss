// Ownership: tests for tolerant artifact kinds (audio, video, unknown → FILE) and hidden-message removal in rendered rooms.
import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Tooltip } from "@base-ui/react/tooltip";

type Handler = (value: unknown) => void;
const fake = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  details: new Map<string, unknown>(),
}));

vi.mock("convex/browser", async () => {
  const { getFunctionName: nameOf } = await import("convex/server");
  class ConvexClient {
    onUpdate(ref: never, _args: Record<string, unknown>, cb: Handler) {
      fake.handlers.set(nameOf(ref), cb);
      return () => undefined;
    }
    subscribeToConnectionState() {
      return () => undefined;
    }
    connectionState() {
      return { isWebSocketConnected: true, hasEverConnected: true };
    }
    async query(ref: never, args: Record<string, unknown>) {
      if (nameOf(ref) === "artifacts:get") {
        return fake.details.get(String(args["artifactId"])) ?? null;
      }
      return null;
    }
    async mutation() {
      return null;
    }
    async close() {
      return undefined;
    }
  }
  return { ConvexClient };
});

import { RoomProvider, useRoom } from "../../data/RoomContext";
import { LiveBackend } from "../../data/live/liveBackend";
import { RowView } from "../room/Thread";
import { buildThreadRows, groupThreadRows } from "../room/threadRows";
import { ArtifactPane } from "./ArtifactPane";
import { cardKindWord } from "./ArtifactCard";
import { kindIcon, kindLabel } from "./kinds";

function RoomThreadPreview() {
  const state = useRoom((s) => s);
  const rows = groupThreadRows(buildThreadRows(state, 0, Date.now()));
  return (
    <div>
      {rows.map((r) => (
        <RowView key={r.key} row={r} />
      ))}
    </div>
  );
}

beforeEach(() => {
  fake.handlers.clear();
  fake.details.clear();
});

describe("artifact kind fallbacks", () => {
  it("maps audio, video, and unknown future kinds cleanly", () => {
    expect(kindLabel("audio")).toBe("AUDIO");
    expect(kindLabel("video")).toBe("VIDEO");
    expect(kindLabel("hologram")).toBe("FILE");
    expect(kindLabel("toString")).toBe("FILE");

    expect(cardKindWord("audio", "Voice memo")).toBe("audio");
    expect(cardKindWord("video", "Demo")).toBe("video");
    expect(cardKindWord("hologram", "Future")).toBe("file");

    // Header icons.
    expect(kindIcon("audio")).toBe("audio-lines");
    expect(kindIcon("video")).toBe("video");
    expect(kindIcon("hologram")).toBe("file");
  });
});

describe("room with audio, video, unknown-kind artifacts and hidden messages", () => {
  it("loads and renders audio, video, and unknown-kind file cards, then removes a hidden message locally", async () => {
    const backend = new LiveBackend("https://x.convex.cloud", "https://x.convex.site", "t".repeat(20), () => undefined, null);
    const stop = backend.start();

    const artifacts = [
      {
        id: "art-audio",
        author: "muse",
        title: "Voice memo.wav",
        kind: "audio",
        currentVersion: 1,
        filedBy: "owner",
        ticks: {},
        slug: null,
        pinOrder: null,
        hasControlChars: false,
        createdAt: 1000,
        updatedAt: 1000,
        preview: { bytes: 2048, mime: "audio/wav", durationMs: 2500, width: null, height: null, pageCount: null, waveform: new Array(48).fill(50) },
      },
      {
        id: "art-video",
        author: "duet",
        title: "Walkthrough.mp4",
        kind: "video",
        currentVersion: 1,
        filedBy: null,
        ticks: {},
        slug: null,
        pinOrder: null,
        hasControlChars: false,
        createdAt: 2000,
        updatedAt: 2000,
        preview: { bytes: 65536, mime: "video/mp4", durationMs: 8000, width: 1080, height: 1920, pageCount: null, waveform: null },
      },
      {
        id: "art-holo",
        author: "instinct",
        title: "Spatial scene",
        kind: "hologram",
        currentVersion: 1,
        filedBy: null,
        ticks: {},
        slug: null,
        pinOrder: null,
        hasControlChars: false,
        createdAt: 3000,
        updatedAt: 3000,
        preview: { bytes: 512, mime: "application/x-hologram", durationMs: null, width: null, height: null, pageCount: null, waveform: null },
      },
    ];

    for (const a of artifacts) {
      fake.details.set(a.id, {
        artifact: a,
        versions: [
          {
            id: `ver-${a.id}`,
            n: 1,
            kind: a.kind,
            title: a.title,
            size: a.preview.bytes,
            madeBy: a.author,
            url: null,
            createdAt: a.createdAt,
            preview: a.preview,
          },
        ],
      });
    }

    const msg = (seq: number, author: string, text: string, artifactId: string | null) => ({
      id: `m${seq}`,
      seq,
      author,
      authorType: author === "owner" ? "human" : "agent",
      text,
      replyTo: null,
      mentions: [],
      artifactId,
      artifactVersion: artifactId ? 1 : null,
      askId: null,
      topic: null,
      via: "mcp",
      clientId: null,
      status: "sent",
      hop: 0,
      hasControlChars: false,
      createdAt: seq * 1000,
    });

    const initialMessages = [
      msg(1, "muse", "Here is the recording", "art-audio"),
      msg(2, "duet", "Here is the video", "art-video"),
      msg(3, "instinct", "Here is the future file", "art-holo"),
      msg(4, "owner", "Hide this test message later", null),
    ];

    render(
      <Tooltip.Provider>
        <RoomProvider backend={backend}>
          <RoomThreadPreview />
          <ArtifactPane artifactId="art-holo" />
        </RoomProvider>
      </Tooltip.Provider>,
    );

    act(() => {
      fake.handlers.get("artifacts:list")?.(artifacts);
      fake.handlers.get("messages:feed")?.({
        roomName: "Main",
        roomPaused: false,
        nextSeq: 5,
        hasMore: false,
        messages: initialMessages,
      });
    });

    expect(screen.getByRole("button", { name: "Open AUDIO Voice memo.wav" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open VIDEO Walkthrough.mp4" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open FILE Spatial scene" })).toBeTruthy();
    // Every kind, known or not, is the one card with a header; no caps kind line, no draft ordinal.
    for (const kind of ["audio", "video", "hologram"]) {
      const head = document.querySelector(`.artifact-card[data-kind="${kind}"] .c-head`);
      expect(head).toBeTruthy();
      expect(head?.textContent ?? "").not.toMatch(/draft|AUDIO|VIDEO|FILE/);
    }
    await waitFor(() => expect(screen.getByText(/FILE preview opens in a later version/)).toBeTruthy());
    expect(screen.getByText("Hide this test message later")).toBeTruthy();

    // Server hides m4: feed update omits it, so it disappears locally.
    act(() => {
      fake.handlers.get("messages:feed")?.({
        roomName: "Main",
        roomPaused: false,
        nextSeq: 5,
        hasMore: false,
        messages: initialMessages.slice(0, 3),
      });
    });
    expect(screen.queryByText("Hide this test message later")).toBeNull();
    expect(screen.getByRole("button", { name: "Open FILE Spatial scene" })).toBeTruthy();
    stop();
  });
});
