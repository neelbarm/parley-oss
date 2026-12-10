// Ownership: NEST on iPhone — the card keeps its native shape (the open link wraps the card so Link.AppleZoom has a source):
// a press on the body opens the viewer, a press on play does not, and VoiceOver meets one "Open …" element.
import { act, fireEvent, render } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { ArtifactCard } from "../components/room/ArtifactCard";
import type { ArtifactSummary, VersionMeta } from "../data/types";
import { makeActions, makeState, Providers } from "./harness";

const mockOpen = jest.fn();
jest.mock("expo-router", () => {
  // `Link asChild` hands its press to the child, as expo-router does.
  const { cloneElement } = jest.requireActual<typeof import("react")>("react");
  const Link = Object.assign(
    ({ href, onPress, children }: { href: unknown; onPress?: () => void; children: ReactElement<{ onPress?: () => void }> }) =>
      cloneElement(children, {
        onPress: () => {
          onPress?.();
          mockOpen(href);
        },
      }),
    { AppleZoom: ({ children }: { children: unknown }) => children },
  );
  return { useRouter: () => ({ push: jest.fn(), back: jest.fn() }), Link };
});

const NOW = Date.parse("2026-12-07T21:00:00");
const preview = { bytes: 3_200_000, mime: "audio/mpeg", durationMs: 42_000, waveform: Array.from({ length: 48 }, (_, i) => (i % 7) / 7) };
const summary: ArtifactSummary = {
  id: "song", roomId: "demo-main", author: "muse", title: "Voice memo", kind: "audio", currentVersion: 1, filedBy: null, ticks: {}, slug: null, createdAt: NOW, updatedAt: NOW, pinOrder: null, preview,
};
const versions: VersionMeta[] = [{ id: "song-v1", n: 1, kind: "audio", title: "Voice memo", mime: "audio/mpeg", size: preview.bytes, madeBy: "muse", url: null, createdAt: NOW, preview }];

async function mount() {
  const r = await render(
    <Providers state={makeState({ artifacts: { song: summary }, versions: { song: versions } })} actions={makeActions()}>
      <ArtifactCard artifactId="song" />
    </Providers>,
  );
  await act(async () => undefined);
  return r;
}

beforeEach(() => mockOpen.mockClear());

describe("NEST: the artifact card on iPhone", () => {
  it("a press on the card's body opens its viewer", async () => {
    const r = await mount();
    fireEvent.press(r.getByLabelText("Open Voice memo, audio, 3.1 MB"));
    expect(mockOpen).toHaveBeenCalledTimes(1);
    expect(mockOpen).toHaveBeenCalledWith({ pathname: "/artifact/[id]", params: { id: "song" } });
  });

  it("a press on play plays and does not open the viewer", async () => {
    const r = await mount();
    fireEvent.press(r.getByLabelText("Play Voice memo"));
    expect(mockOpen).not.toHaveBeenCalled();
  });

  it("the open element is one button carrying the card's label", async () => {
    const r = await mount();
    const open = r.getByLabelText("Open Voice memo, audio, 3.1 MB");
    expect(open.props.accessibilityRole).toBe("button");
    expect(r.getAllByLabelText(/^Open Voice memo/)).toHaveLength(1);
  });
});
