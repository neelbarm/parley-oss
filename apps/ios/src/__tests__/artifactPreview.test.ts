// Ownership: Tests for artifact previews, CSV parsing and agent status labels.
import { MEMO_BLOCKS } from "../data/demoFixtures";
import { agentStatus } from "../room/agentStatus";
import { artifactPreview, footerLabel, isRenderedKind, kindLabel, kindWord, needsTextContent, parseCsv, unsupportedKindCopy } from "../room/artifactPreview";

describe("artifactPreview", () => {
  it("summarises each kind in one line", () => {
    expect(artifactPreview("blocks", MEMO_BLOCKS)).toMatch(/^Duet keeps Time Machine/);
    expect(artifactPreview("markdown", "# Title\n\n1. First **step**")).toBe("First step");
    expect(artifactPreview("code", "#!/bin/sh\necho hi")).toBe("echo hi");
    expect(artifactPreview("json", '{"a":1,"b":2}')).toBe("JSON, 2 keys");
    expect(artifactPreview("csv", "a,b\n1,2\n3,4")).toBe("2 rows, 2 columns");
    expect(artifactPreview("link", undefined, { url: "https://claude.ai/x" })).toBe("claude.ai");
    expect(artifactPreview("html", "<p>")).toBe("Web page, opens on your Mac with scripts off.");
    expect(artifactPreview("app", "<p>")).toBe("Web page, opens on your Mac with scripts off.");
    // Stored files draw their own preview (image, player, poster, first page): no lede sentence.
    expect(artifactPreview("pdf", undefined)).toBe("");
    expect(artifactPreview("audio", undefined)).toBe("");
    expect(artifactPreview("video", undefined)).toBe("");
    expect(artifactPreview("office", undefined, { preview: { bytes: 245_760, mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" } })).toBe("Word document, 240 KB.");
    expect(artifactPreview("hologram", undefined)).toBe("A file this app doesn't show.");
  });
  it("only renders the native kinds", () => {
    expect(isRenderedKind("blocks")).toBe(true);
    expect(isRenderedKind("app")).toBe(false);
    expect(isRenderedKind("audio")).toBe(false);
    expect(isRenderedKind("video")).toBe(false);
    expect(isRenderedKind("hologram")).toBe(false);
  });
  it("maps audio, video and unknown kinds to kind words, labels and text-fetch rules", () => {
    expect(kindWord("audio", null)).toBe("audio");
    expect(kindWord("video", null)).toBe("video");
    expect(kindWord("hologram", null)).toBe("file");
    expect(kindLabel("audio")).toBe("AUDIO");
    expect(kindLabel("video")).toBe("VIDEO");
    expect(kindLabel("hologram")).toBe("FILE");
    expect(footerLabel("audio", 1, null)).toBe("audio, first draft");
    expect(footerLabel("video", 1, null)).toBe("video, first draft");
    expect(footerLabel("hologram", 1, null)).toBe("file, first draft");
    expect(needsTextContent("markdown")).toBe(true);
    expect(needsTextContent("html")).toBe(true);
    expect(needsTextContent("link")).toBe(false);
    expect(needsTextContent("audio")).toBe(false);
    expect(needsTextContent("video")).toBe(false);
    expect(needsTextContent("hologram")).toBe(false);
  });
});

describe("unsupportedKindCopy", () => {
  it("never promises a later version and keeps agent pages un-run", () => {
    for (const kind of ["html", "app", "svg", "hologram"] as const) {
      const c = unsupportedKindCopy(kind);
      expect(`${c.card} ${c.title} ${c.body}`).not.toMatch(/later version|\byet\b/i);
      expect(c.title).toBe("Not shown on iPhone");
    }
    expect(unsupportedKindCopy("svg").card).toBe("Drawing, opens on your Mac.");
    expect(unsupportedKindCopy("html").body).toBe("Parley doesn't run pages from agents. Copy the source or open it on your Mac.");
    expect(unsupportedKindCopy("html").copySource).toBe(true);
    expect(unsupportedKindCopy("pdf").copySource).toBe(false);
  });
});

describe("parseCsv", () => {
  it("handles quotes, escaped quotes and CRLF", () => {
    expect(parseCsv('a,"b, c"\r\n"say ""hi""",2\n')).toEqual([
      ["a", "b, c"],
      ['say "hi"', "2"],
    ]);
  });
});

describe("agentStatus", () => {
  const base = { handle: "duet" as const, displayName: "Duet", mode: "connected" as const, paused: false, activeTokens: 1, lastUsedAt: null, lastPostAt: null };
  it("speaks plainly", () => {
    expect(agentStatus({ ...base, activeTokens: 0 })).toBe("new");
    expect(agentStatus(base)).toBe("waiting");
    expect(agentStatus({ ...base, lastPostAt: 1 })).toBe("connected");
    expect(agentStatus({ ...base, mode: "ping" })).toBe("ping");
    expect(agentStatus({ ...base, paused: true })).toBe("paused");
  });
});
