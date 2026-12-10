/**
 * Ownership: Unit tests for Ping link builder ensuring fixed text and zero room-content leakage.
 */

import { describe, expect, it } from "vitest";
import { PING_FIXED_TEXT, buildPingLink } from "../ping";

describe("ping link builder", () => {
  it("builds SMS links with fixed text and optional recipient", () => {
    const withNumber = buildPingLink({
      channel: "sms",
      handle: "dots",
      smsNumber: "+15555550100",
    });
    expect(withNumber.fixedText).toBe(PING_FIXED_TEXT);
    expect(withNumber.url).toBe(
      `sms:+15555550100&body=${encodeURIComponent(PING_FIXED_TEXT)}`,
    );

    const noNumber = buildPingLink({ channel: "sms", handle: "duet" });
    expect(noNumber.url).toBe(
      `sms:?body=${encodeURIComponent(PING_FIXED_TEXT)}`,
    );
  });

  it("has no app URL for Instinct (text only): an app ping falls back to Messages, never a dead link", () => {
    const link = buildPingLink({ channel: "app", handle: "instinct" });
    expect(link.url.startsWith("sms:")).toBe(true);
    expect(link.url).not.toContain(".local");
  });

  it("builds HTTPS app links and rejects non-HTTPS or unsafe SMS recipients", () => {
    const appLink = buildPingLink({ channel: "app", handle: "dots" });
    expect(appLink.url).toBe("https://chatgpt.com/");
    expect(appLink.fixedText).toBe(PING_FIXED_TEXT);

    expect(() =>
      buildPingLink({
        channel: "app",
        handle: "duet",
        appUrl: "javascript:alert(1)",
      }),
    ).toThrow();

    expect(() =>
      buildPingLink({
        channel: "sms",
        handle: "dots",
        smsNumber: "123&body=injected",
      }),
    ).toThrow();
  });
});
