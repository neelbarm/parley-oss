/**
 * Ownership: markdown-to-plain preview stripping (`apps/ios/src/lib/stripMarkdown.ts`); moved here from core when build's text.ts replaced ours.
 */

import { inspectUntrustedText } from "@parley/core";
import { stripMarkdownForPreview } from "../lib/stripMarkdown";

describe("stripMarkdownForPreview", () => {
  it("strips bold, italic, inline code, links, headings, lists, and code fences", () => {
    expect(
      stripMarkdownForPreview(
        "Restic over SFTP plus a user **LaunchAgent** is the cleanest path — zero daemon overhead.\n\n```bash\nrestic -r sftp:nas.local:/volume1/restic init\n```",
      ),
    ).toBe(
      "Restic over SFTP plus a user LaunchAgent is the cleanest path — zero daemon overhead. restic -r sftp:nas.local:/volume1/restic init",
    );

    expect(stripMarkdownForPreview("### Heading\n> Quote with [link](https://example.com) and `code_var`")).toBe(
      "Heading Quote with link and code_var",
    );
    expect(stripMarkdownForPreview("- First *item*\n- Second _item_ and foo_bar_baz")).toBe(
      "First item Second item and foo_bar_baz",
    );
  });

  it("finding 12: removes an unpaired marker left by the server cutting a preview at 120 chars", () => {
    expect(stripMarkdownForPreview("Plan: **bold start that was cut")).toBe("Plan: bold start that was cut");
    expect(stripMarkdownForPreview("see `code that was cut")).toBe("see code that was cut");
    expect(stripMarkdownForPreview("a ~~struck")).toBe("a struck");
  });

  it("also strips control/bidi characters via inspectUntrustedText", () => {
    const dirty = "**Hi**\u202E there";
    expect(inspectUntrustedText(dirty).hasControlChars).toBe(true);
    expect(stripMarkdownForPreview(dirty)).toBe("Hi there");
  });
});
