/**
 * Ownership: MAC13 core tests (`packages/core/src/alerts.ts`): the one Needs-you sentence the Mac says for an approval in any room,
 * and the pure pick of approval rows `today.get` returns for alerts (approvals only, never the owner's own, newest first, capped, short titles).
 */

import { describe, expect, it } from "vitest";
import { APPROVAL_ALERT_LIMITS, approvalAlertSentence, buildPushPayload, pickApprovalAlerts } from "../index";

type Row = Parameters<typeof pickApprovalAlerts<string, string>>[0][number];

const row = (over: Partial<Row> & { id?: string } = {}): Row => {
  const { id, ...rest } = over;
  return {
    kind: "action",
    roomId: "room-health",
    agent: "muse",
    sentence: "Muse wants to post as you.",
    createdAt: 1000,
    target: { type: "action", actionId: id ?? "a1" },
    ...rest,
  };
};

describe("approvalAlertSentence (MAC13)", () => {
  it("names who waits and where, without a full stop (the Mac table)", () => {
    expect(approvalAlertSentence("Muse", "Health")).toBe("Muse is waiting for your approval in Health");
    expect(approvalAlertSentence("Host", "Main")).toBe("Host is waiting for your approval in Main");
  });

  it("leaves the push's Needs-you words as they were (B11)", () => {
    expect(buildPushPayload({ reason: "needs", agent: "muse", roomName: "Health", previews: false }).body).toBe("Muse needs your word in Health");
  });
});

describe("pickApprovalAlerts (MAC13)", () => {
  it("keeps approvals and connection calls with a room, drops every other kind and the owner's own", () => {
    const out = pickApprovalAlerts([
      row({ id: "a1" }),
      row({ id: "c1", kind: "connection_call", agent: "host", sentence: "Host wants to run search on Drive." }),
      row({ id: "own", agent: "owner", sentence: "You want to ping Muse." }),
      row({ kind: "question", target: { type: "question" } }),
      row({ kind: "suggestion", target: { type: "suggestion" } }),
      row({ kind: "proposal", target: { type: "proposal" } }),
      row({ kind: "loose", target: { type: "loose" } }),
      row({ kind: "flag", roomId: null, target: { type: "flag" } }),
      row({ id: "noroom", roomId: null }),
    ]);
    expect(out.map((r) => r.id).sort()).toEqual(["a1", "c1"]);
    expect(out.find((r) => r.id === "c1")).toEqual({ id: "c1", roomId: "room-health", agent: "host", title: "Host wants to run search on Drive.", createdAt: 1000 });
  });

  it("is newest first and capped, so a new approval is never the one cut", () => {
    const many = Array.from({ length: APPROVAL_ALERT_LIMITS.rows + 5 }, (_, i) => row({ id: `a${i}`, createdAt: 1000 + i }));
    const out = pickApprovalAlerts(many);
    expect(out).toHaveLength(APPROVAL_ALERT_LIMITS.rows);
    expect(out[0]!.id).toBe(`a${APPROVAL_ALERT_LIMITS.rows + 4}`);
    expect(out.map((r) => r.id)).not.toContain("a0");
  });

  it("clips the title on a code point with an ellipsis, plain and one line", () => {
    const long = `Muse wants to run ${"x".repeat(300)}\n‮on Drive.`;
    const [out] = pickApprovalAlerts([row({ sentence: long })]);
    expect(out!.title.length).toBeLessThanOrEqual(APPROVAL_ALERT_LIMITS.titleChars);
    expect(out!.title.endsWith("…")).toBe(true);
    expect(out!.title).not.toMatch(/[\n‮]/);
  });
});
