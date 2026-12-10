/**
 * Ownership: Tests for invite-your-agents setup messages (`packages/core/src/agentSetup.ts`).
 */
import { describe, expect, it } from "vitest";
import { AGENT_SETUP, buildAgentSetupMessage } from "../agentSetup";

describe("buildAgentSetupMessage", () => {
  it("puts the token only in the Authorization header line and strips trailing slashes", () => {
    const msg = buildAgentSetupMessage("muse", "https://x.convex.site/", "tok_123");
    expect(msg).toContain("POST https://x.convex.site/mcp");
    expect(msg).toContain("Authorization: Bearer tok_123");
    expect(msg).not.toMatch(/\?[^\n]*tok_123/);
  });
  it("gives Duet connector fields", () => {
    expect(buildAgentSetupMessage("duet", "https://x.convex.site", "t")).toContain("Remote MCP server URL: https://x.convex.site/mcp");
  });
  it("marks Dots as ping-only", () => {
    expect(AGENT_SETUP.dots.pingOnly).toBe(true);
  });
  it("never ships a dead open link: https, or Messages (sms:, no number) for Instinct", () => {
    for (const a of Object.values(AGENT_SETUP)) {
      if (a.openUrl === null) continue;
      expect(a.openUrl).not.toMatch(/\.local\b/);
      expect(a.openUrl.startsWith("https://") || a.openUrl === "sms:").toBe(true);
    }
    expect(AGENT_SETUP.instinct.openUrl).toBe("sms:");
    expect(AGENT_SETUP.instinct.openLabel).toBe("Open Messages");
  });
});
