/**
 * Ownership: Unit tests for Artifact card/viewer and Ask-everyone roll-call view-models.
 */

import { describe, expect, it } from "vitest";
import type { ArtifactVersionMeta, RoomArtifact, RoomAsk } from "../schemas";
import { buildArtifactCardViewModel, buildAskRollCallViewModel } from "../viewModels";

describe("artifact and ask viewModels", () => {
  it("computes checklist progress, attribution, undo eligibility, and security state", () => {
    const blocksJson = JSON.stringify({
      blocks: [
        { type: "heading", text: "Today" },
        {
          type: "checklist",
          items: [
            { id: "item-1", text: "One", done: false },
            { id: "item-2", text: "Two", done: true },
          ],
        },
      ],
    });
    const artifact: RoomArtifact = {
      id: "art-1",
      roomId: "room-1",
      author: "duet",
      title: "Launch checklist",
      kind: "blocks",
      currentVersion: 2,
      filedBy: "owner",
      ticks: { "item-1": true },
      createdAt: 1000,
      updatedAt: 2000,
    };

    const vm = buildArtifactCardViewModel({
      artifact,
      blocksJsonText: blocksJson,
      isPinned: true,
    });

    expect(vm.icon).toBe("check-square");
    expect(vm.versionLabel).toBe("v2");
    expect(vm.canUndo).toBe(true);
    expect(vm.isPinned).toBe(true);
    expect(vm.attributionLabel).toBe("Duet · filed by you");
    expect(vm.checklistProgress).toEqual({ done: 2, total: 2 });
    expect(vm.security).toEqual({ mode: "native" });
  });

  it("classifies html/app/link security states safely", () => {
    const appArt: RoomArtifact = {
      id: "art-app",
      roomId: "room-1",
      author: "muse",
      title: "Widget",
      kind: "app",
      currentVersion: 1,
      createdAt: 1000,
      updatedAt: 1000,
    };
    const appVm = buildArtifactCardViewModel({ artifact: appArt, isPinned: false });
    expect(appVm.security).toMatchObject({ mode: "sandboxed_app", allowRun: true });

    const linkArt: RoomArtifact = {
      id: "art-link",
      roomId: "room-1",
      author: "dots",
      title: "Shared Canvas",
      kind: "link",
      currentVersion: 1,
      createdAt: 1000,
      updatedAt: 1000,
    };
    const linkVersion: ArtifactVersionMeta = {
      id: "ver-1",
      artifactId: "art-link",
      n: 1,
      kind: "link",
      title: "Shared Canvas",
      mime: "text/uri-list; charset=utf-8",
      size: 32,
      sha256: "a".repeat(64),
      madeBy: "dots",
      url: "https://claude.ai/artifact/xyz",
      createdAt: 1000,
    };
    const linkVm = buildArtifactCardViewModel({
      artifact: linkArt,
      latestVersion: linkVersion,
      isPinned: false,
    });
    expect(linkVm.security).toEqual({
      mode: "external_link",
      host: "claude.ai",
      url: "https://claude.ai/artifact/xyz",
    });
  });

  it("builds Ask-everyone roll-call cells and unlocks Compare at >= 2 answers", () => {
    const ask: RoomAsk = {
      id: "ask-1",
      messageId: "m-10",
      question: "Which DB index?",
      targets: ["duet", "muse", "instinct", "dots"],
      answers: { duet: "m-11", instinct: "m-12" },
      compareArtifactId: null,
      createdAt: 1000,
      updatedAt: 2000,
    };

    const vm = buildAskRollCallViewModel({
      ask,
      messages: [
        { id: "m-11", seq: 11 },
        { id: "m-12", seq: 12 },
      ],
      thinkingAgents: ["muse"],
    });

    expect(vm.answeredCount).toBe(2);
    expect(vm.canCompare).toBe(true);
    expect(vm.cells.map((c) => c.status)).toEqual([
      "answered",
      "thinking",
      "answered",
      "pending_ping",
    ]);
    expect(vm.cells[0]!.statusLabel).toBe("Answered (#11)");
  });
});

describe("artifact kinds from newer servers", () => {
  const base = {
    id: "art-x",
    roomId: "room-1",
    author: "muse" as const,
    title: "Lisbon",
    currentVersion: 1,
    createdAt: 1,
    updatedAt: 2,
  };

  it("knows map, board and list for parsers", async () => {
    const { LIVE_ARTIFACT_KINDS, KNOWN_ARTIFACT_KINDS, ALL_ARTIFACT_KINDS, isKnownArtifactKind, normalizeArtifactKind } = await import("../constants");
    const { artifactSchema } = await import("../schemas");
    expect([...LIVE_ARTIFACT_KINDS]).toEqual(["map", "board", "list"]);
    expect(KNOWN_ARTIFACT_KINDS.length).toBe(ALL_ARTIFACT_KINDS.length + 3);
    // Stored kinds are unchanged: the backend still refuses to create live kinds.
    expect((ALL_ARTIFACT_KINDS as readonly string[]).includes("map")).toBe(false);
    for (const kind of ["map", "board", "list"]) {
      expect(isKnownArtifactKind(kind)).toBe(true);
      expect(artifactSchema.safeParse({ ...base, kind }).success).toBe(true);
    }
    expect(artifactSchema.safeParse({ ...base, kind: "hologram" }).success).toBe(false);
    expect(normalizeArtifactKind("hologram")).toBe("file");
  });

  it("an unknown kind draws a file card and does not throw; live kinds do not throw either", () => {
    for (const kind of ["hologram", "", "map", "board", "list"]) {
      const vm = buildArtifactCardViewModel({
        artifact: { ...base, kind } as unknown as RoomArtifact,
        isPinned: false,
      });
      expect(vm.icon).toBe("file");
      expect(vm.security).toEqual({ mode: "native" });
      expect(vm.kind).toBe(["map", "board", "list"].includes(kind) ? kind : "file");
    }
  });
});
