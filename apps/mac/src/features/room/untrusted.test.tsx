// Ownership: tests that agent text is inspected client-side even when the server's hasControlChars flag says clean.
import type { RoomMessage } from "@parley/core";
import { describe, expect, it } from "vitest";
import { renderInRoom } from "../../test/renderRoom";
import { AgentMessage } from "./MessageRows";

describe("agent text", () => {
  it("strips bidi/control characters and renders plain text even if the server flag is false", () => {
    const m: RoomMessage = {
      id: "m1", seq: 1, author: "duet", authorType: "agent", text: "safe‮txt.exe **bold**", mentions: [], via: "mcp", hop: 0,
      createdAt: Date.now(), status: "sent", hasControlChars: false,
    };
    const { container } = renderInRoom(
      <AgentMessage m={m} group={{ showHeader: true, tightGap: false } as never} fresh={false} streaming={false} />,
    );
    const body = container.querySelector(".agent-text");
    expect(body?.classList.contains("plain")).toBe(true);
    expect(body?.textContent).toBe("safetxt.exe **bold**");
    expect(container.textContent).not.toContain("‮");
  });
});
