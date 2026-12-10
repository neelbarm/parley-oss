// Ownership: tests for artifact content loading — no stale content across ids, deduped fetches, capped caches.
import { act, render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Store } from "../../data/store";
import { RoomProvider } from "../../data/RoomContext";
import { emptyRoomState, type ArtifactDetail, type ArtifactSummary, type RoomBackend, type RoomState } from "../../data/types";
import { loadVersionText, useArtifactContent, type ArtifactContent } from "./useArtifactContent";

const summary = (id: string): ArtifactSummary => ({
  id, author: "duet", title: `Title ${id}`, kind: "markdown", currentVersion: 1, filedBy: null, ticks: {}, slug: null, hasControlChars: false, createdAt: 1, updatedAt: 1,
});
const detail = (id: string): ArtifactDetail => ({
  artifact: summary(id),
  versions: [{ id: `v-${id}`, n: 1, kind: "markdown", title: `Title ${id}`, size: 3, madeBy: "duet", url: null, createdAt: 1 }],
});

function fakeBackend(delays: Record<string, number> = {}) {
  const state: RoomState = { ...emptyRoomState(), artifacts: { a: summary("a"), b: summary("b") } };
  const store = new Store<RoomState>(state);
  const getArtifact = vi.fn(async (id: string) => {
    await new Promise((r) => setTimeout(r, delays[id] ?? 0));
    return detail(id);
  });
  const getVersionText = vi.fn(async (vid: string) => `text of ${vid}`);
  const backend = { mode: "live", getState: store.get, subscribe: store.subscribe, getArtifact, getVersionText } as unknown as RoomBackend;
  return { backend, getArtifact, getVersionText };
}

function Probe({ id, out }: { id: string | null; out: (c: ArtifactContent) => void }) {
  out(useArtifactContent(id));
  return null;
}

describe("useArtifactContent", () => {
  it("never returns the previous artifact's content after the id changes", async () => {
    const { backend } = fakeBackend({ b: 30 });
    const seen: Array<{ id: string; title: string | null; text: string | null }> = [];
    let id = "a";
    const out = (c: ArtifactContent) => seen.push({ id, title: c.detail?.artifact.title ?? null, text: c.text });
    const { rerender } = render(
      <RoomProvider backend={backend}>
        <Probe id="a" out={out} />
      </RoomProvider>,
    );
    await waitFor(() => expect(seen.at(-1)?.text).toBe("text of v-a"));
    id = "b";
    seen.length = 0;
    rerender(
      <RoomProvider backend={backend}>
        <Probe id="b" out={out} />
      </RoomProvider>,
    );
    await waitFor(() => expect(seen.at(-1)?.text).toBe("text of v-b"));
    // Every render while B was loading showed nothing — never A's title/text.
    const whileLoading = seen.filter((s) => s.text !== "text of v-b");
    expect(whileLoading.length).toBeGreaterThan(0);
    for (const s of whileLoading) {
      expect(s.title).toBeNull();
      expect(s.text).toBeNull();
    }
  });

  it("fetches an artifact once even when several cards ask at the same time", async () => {
    const { backend, getArtifact, getVersionText } = fakeBackend({ a: 10 });
    const noop = () => undefined;
    render(
      <RoomProvider backend={backend}>
        <Probe id="a" out={noop} />
        <Probe id="a" out={noop} />
        <Probe id="a" out={noop} />
      </RoomProvider>,
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(getArtifact).toHaveBeenCalledTimes(1);
    expect(getVersionText).toHaveBeenCalledTimes(1);
  });

  it("caps the version-text cache at 50 entries", async () => {
    const { backend, getVersionText } = fakeBackend();
    for (let i = 0; i < 60; i++) await loadVersionText(backend, `v${i}`);
    expect(getVersionText).toHaveBeenCalledTimes(60);
    await loadVersionText(backend, "v59"); // still cached
    expect(getVersionText).toHaveBeenCalledTimes(60);
    await loadVersionText(backend, "v0"); // evicted
    expect(getVersionText).toHaveBeenCalledTimes(61);
  });
});
