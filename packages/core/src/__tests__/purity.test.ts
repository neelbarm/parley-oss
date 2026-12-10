/**
 * Ownership: Unit tests verifying `packages/core` purity (no React, DOM, RN, or Tauri imports) and copy exports.
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { COPY, PING_FIXED_TEXT, UNTRUSTED_DATA_NOTICE } from "../index";

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__") continue;
      out.push(...walkTsFiles(full));
    } else if (entry.name.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out;
}

describe("packages/core purity & copy", () => {
  it("contains zero React, DOM, React Native, Expo, or Tauri imports or globals", () => {
    const srcDir = path.resolve(__dirname, "..");
    const files = walkTsFiles(srcDir);
    expect(files.length).toBeGreaterThan(10);

    const forbiddenImport =
      /from\s+["'](?:react|react-dom|react-native|expo[^"']*|\u0040tauri-apps[^"']*)["']/;
    const forbiddenDomGlobal = /\b(?:window|document|HTMLElement|localStorage)\b/;

    for (const file of files) {
      const text = fs.readFileSync(file, "utf8");
      expect(text, `Forbidden import in ${file}`).not.toMatch(forbiddenImport);
      // Generated token data has names like `window` (glass.window); it holds no code.
      if (path.basename(file) === "tokens.generated.ts") continue;
      // glass.ts names a material "window" (a string literal and object keys, never the global).
      const code = path.basename(file) === "glass.ts" ? text.replace(/(["'])window\1|\bwindow(?=\s*:)/g, "") : text;
      expect(code, `Forbidden DOM global in ${file}`).not.toMatch(forbiddenDomGlobal);
    }
  });

  it("exposes expected canonical copy strings", () => {
    expect(PING_FIXED_TEXT).toBe("Check Parley, your reply is needed");
    expect(COPY.emptyRoom.heading).toBe("One quiet room for five minds.");
    expect(COPY.questions.asksTemplate.replace("{name}", "Muse")).toBe("Muse asks");
    expect(COPY.questions.askedTemplate.replace("{name}", "Muse")).toBe("Muse asked");
    expect(COPY.questions.closedThreeDaysReplyTemplate.replace("{name}", "Duet")).toBe(
      "Nobody answered in three days, so this closed. Reply to Duet if it still matters.",
    );
    expect(COPY.questions.askerLeftTemplate.replace("{name}", "Muse")).toBe("Closed when Muse left the room.");
    expect(COPY.questions.offline).toBe("You're offline. Answer when you're back.");
    // No question sentence is an approval verb.
    expect(JSON.stringify(COPY.questions)).not.toMatch(/\b(?:Run|Approve|Allow)\b/);
    expect(UNTRUSTED_DATA_NOTICE.toLowerCase()).toContain("untrusted data");
  });
});
