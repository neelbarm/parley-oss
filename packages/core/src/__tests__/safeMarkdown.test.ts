/**
 * Ownership: Unit tests for safe markdown prep (segments, HTML/image neutralising, mention links, link classes).
 */

import { describe, expect, it } from "vitest";
import {
  classifyLinkUrl,
  linkifyMentions,
  neutralizeProse,
  prepareProseMarkdown,
  splitMarkdownSegments,
} from "../safeMarkdown";

describe("splitMarkdownSegments", () => {
  it("separates prose from fenced code and keeps the language", () => {
    const md = "Use this:\n\n```bash nightly.sh\necho hi\n```\nDone.";
    expect(splitMarkdownSegments(md)).toEqual([
      { type: "prose", text: "Use this:" },
      { type: "code", language: "bash", info: "bash nightly.sh", code: "echo hi", closed: true },
      { type: "prose", text: "Done." },
    ]);
  });
  it("marks an unfinished streaming fence as open", () => {
    const segs = splitMarkdownSegments("```ts\nconst a = 1");
    expect(segs).toEqual([
      { type: "code", language: "ts", info: "ts", code: "const a = 1", closed: false },
    ]);
  });
});

describe("neutralizeProse", () => {
  it("drops remote images to alt text and escapes raw HTML outside code", () => {
    expect(neutralizeProse("See ![chart](https://x.test/a.png) <script>x</script>")).toBe(
      "See chart \\<script>x\\</script>",
    );
    expect(neutralizeProse("keep `<b>` as code")).toBe("keep `<b>` as code");
  });
  it("neutralises every markdown image form (no `![` survives unescaped)", () => {
    const bypasses = [
      "![a](https://x.test/p.png)",
      "![a](https://x.test/p.png \"title\")",
      "![a][ref]\n\n[ref]: https://x.test/p.png",
      "![a][]\n\n[a]: https://x.test/p.png",
      "![a]\n\n[a]: https://x.test/p.png",
      "![outer ![inner](https://x.test/i.png) tail](https://x.test/o.png)",
      "![multi\nline alt](https://x.test/p.png)",
      "![![x](u)](v)",
      "`` ![a](https://x.test/p.png) `",
      "`foo\nbar` ![a](https://x.test/p.png) `",
      "`\n- ![a](https://x.test/p.png)\n`",
      "> ![a](https://x.test/p.png)",
      "# ![a](https://x.test/p.png)",
      "- ![a](https://x.test/p.png)",
      "\\\\![a](https://x.test/p.png)",
      "!\u200B[a](https://x.test/p.png)",
      "!![a](https://x.test/p.png)",
    ];
    for (const input of bypasses) {
      const out = neutralizeProse(input);
      // Every `![` that remains is preceded by an odd number of backslashes (i.e. escaped).
      for (const m of out.matchAll(/(\\*)!\[/g)) {
        expect((m[1] ?? "").length % 2, `unescaped image opener in: ${JSON.stringify(out)} (from ${JSON.stringify(input)})`).toBe(1);
      }
    }
  });
  it("does not double-escape an already escaped bang and keeps inline code intact otherwise", () => {
    expect(neutralizeProse("\\![a](u)")).toBe("\\![a](u)");
    expect(neutralizeProse("use `a < b` here")).toBe("use `a < b` here");
    expect(neutralizeProse("x ![a][r]")).toBe("x \\![a][r]");
  });
  it("strips bidi overrides", () => {
    expect(neutralizeProse("a‮b")).toBe("ab");
  });
});

describe("linkifyMentions", () => {
  it("turns mentions into inert parley links but not inside code", () => {
    expect(linkifyMentions("ping @dots and `@duet`")).toBe(
      "ping [@Dots](parley://mention/dots) and `@duet`",
    );
    expect(prepareProseMarkdown("@everyone ok")).toBe("[@everyone](parley://mention/everyone) ok");
  });
});

describe("classifyLinkUrl", () => {
  it("only lets https through, mentions are inert", () => {
    expect(classifyLinkUrl("parley://mention/muse")).toEqual({ kind: "mention", handle: "muse" });
    expect(classifyLinkUrl("https://claude.ai/x")).toMatchObject({ kind: "https", host: "claude.ai" });
    expect(classifyLinkUrl("javascript:alert(1)").kind).toBe("blocked");
    expect(classifyLinkUrl("http://plain.test").kind).toBe("blocked");
  });
});
