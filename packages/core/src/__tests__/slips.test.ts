/**
 * Ownership: Unit tests for slip groups, corner roles, owner mirror, clamp, quote and unsent states (`slips.ts`).
 */

import { describe, expect, it } from "vitest";
import type { ParticipantHandle } from "../constants";
import type { RoomMessage } from "../schemas";
import {
  SLIP_CLAMP_LINES,
  buildSlipQuote,
  buildSlipTimeline,
  clampSlipText,
  slipCorners,
  slipDeliveryState,
  slipDeliveryView,
  type SlipGroup,
} from "../slips";

const MIN = 60_000;
const BASE = Date.UTC(2026, 11, 8, 14, 0, 0);

let seq = 0;
function msg(author: ParticipantHandle, at: number, extra: Partial<RoomMessage> = {}): RoomMessage {
  seq += 1;
  return {
    id: `m${seq}`,
    seq,
    author,
    authorType: author === "owner" ? "human" : "agent",
    text: `text ${seq}`,
    mentions: [],
    via: "app",
    hop: 0,
    createdAt: at,
    ...extra,
  } as RoomMessage;
}

function groups(messages: RoomMessage[]): SlipGroup[] {
  return buildSlipTimeline(messages, { nowTs: BASE, timeZone: "UTC" }).filter(
    (i): i is SlipGroup => i.kind === "group",
  );
}

describe("slip groups", () => {
  it("groups one speaker's consecutive turns within 3 minutes", () => {
    const g = groups([msg("muse", BASE), msg("muse", BASE + 2 * MIN), msg("muse", BASE + 4 * MIN)]);
    expect(g).toHaveLength(1);
    expect(g[0]!.items).toHaveLength(3);
    expect(g[0]!.time).toBe(BASE);
  });

  it("keeps exactly 3 minutes together and splits at 3 minutes and 1 ms", () => {
    expect(groups([msg("muse", BASE), msg("muse", BASE + 3 * MIN)])).toHaveLength(1);
    expect(groups([msg("muse", BASE), msg("muse", BASE + 3 * MIN + 1)])).toHaveLength(2);
  });

  it("breaks the group when another speaker talks in between, even within the window", () => {
    const g = groups([msg("muse", BASE), msg("duet", BASE + MIN), msg("muse", BASE + 2 * MIN)]);
    expect(g.map((x) => x.author)).toEqual(["muse", "duet", "muse"]);
    expect(g.every((x) => x.items.length === 1)).toBe(true);
  });

  it("breaks at a day change and emits a dateline", () => {
    const late = Date.UTC(2026, 11, 8, 23, 59, 0);
    const timeline = buildSlipTimeline([msg("muse", late), msg("muse", late + 2 * MIN)], {
      nowTs: late + 3 * MIN,
      timeZone: "UTC",
    });
    expect(timeline.map((i) => i.kind)).toEqual(["day_divider", "group", "day_divider", "group"]);
  });

  it("does not break a group for replies, artifacts or asks", () => {
    const g = groups([
      msg("muse", BASE),
      msg("muse", BASE + MIN, { replyTo: "m1" }),
      msg("muse", BASE + 2 * MIN, { artifactId: "a1" }),
      msg("muse", BASE + 2.5 * MIN, { askId: "k1" }),
    ]);
    expect(g).toHaveLength(1);
    expect(g[0]!.items).toHaveLength(4);
  });

  it("sorts by seq and gives agents a name line, you none", () => {
    const a = msg("owner", BASE);
    const b = msg("duet", BASE + 10 * MIN);
    const g = groups([b, a]);
    expect(g.map((x) => x.author)).toEqual(["owner", "duet"]);
    expect(g[0]!.showNameLine).toBe(false);
    expect(g[1]!.showNameLine).toBe(true);
  });

  it("assigns corner roles single, first, middle, last", () => {
    const single = groups([msg("dots", BASE)])[0]!;
    expect(single.items.map((i) => i.role)).toEqual(["single"]);
    const two = groups([msg("dots", BASE), msg("dots", BASE + MIN)])[0]!;
    expect(two.items.map((i) => i.role)).toEqual(["first", "last"]);
    const four = groups([0, 1, 2, 3].map((n) => msg("dots", BASE + n * MIN)))[0]!;
    expect(four.items.map((i) => i.role)).toEqual(["first", "middle", "middle", "last"]);
    expect(four.items.map((i) => i.tightGap)).toEqual([false, true, true, true]);
  });

  it("a wordless message has no slip and does not take a corner role", () => {
    const g = groups([msg("muse", BASE), msg("muse", BASE + MIN, { text: "  ", artifactId: "a1" }), msg("muse", BASE + 2 * MIN)])[0]!;
    expect(g.items.map((i) => i.role)).toEqual(["first", null, "last"]);
    expect(g.items[1]!.hasSlip).toBe(false);
    expect(g.items[1]!.corners).toBeNull();
  });
});

describe("slip corners", () => {
  it("agent single: one tight corner top-left, everything else far", () => {
    expect(slipCorners("single", "left")).toEqual({ topLeft: 5, topRight: 18, bottomRight: 18, bottomLeft: 18 });
  });

  it("agent first, middle and last", () => {
    expect(slipCorners("first", "left")).toEqual({ topLeft: 5, topRight: 18, bottomRight: 18, bottomLeft: 8 });
    expect(slipCorners("middle", "left")).toEqual({ topLeft: 8, topRight: 18, bottomRight: 18, bottomLeft: 8 });
    // The last slip rounds its bottom-left back to 18 so the group closes.
    expect(slipCorners("last", "left")).toEqual({ topLeft: 8, topRight: 18, bottomRight: 18, bottomLeft: 18 });
  });

  it("owner mirror: right side, tight corner bottom-right on the last slip", () => {
    expect(slipCorners("single", "right")).toEqual({ topLeft: 18, topRight: 18, bottomRight: 5, bottomLeft: 18 });
    expect(slipCorners("first", "right")).toEqual({ topLeft: 18, topRight: 18, bottomRight: 8, bottomLeft: 18 });
    expect(slipCorners("middle", "right")).toEqual({ topLeft: 18, topRight: 8, bottomRight: 8, bottomLeft: 18 });
    expect(slipCorners("last", "right")).toEqual({ topLeft: 18, topRight: 8, bottomRight: 5, bottomLeft: 18 });
  });

  it("owner groups sit on the right and agent groups on the left, with corners attached", () => {
    const owner = groups([msg("owner", BASE), msg("owner", BASE + MIN)])[0]!;
    expect(owner.side).toBe("right");
    expect(owner.isOwner).toBe(true);
    expect(owner.items[1]!.corners).toEqual(slipCorners("last", "right"));
    const agent = groups([msg("instinct", BASE + 20 * MIN)])[0]!;
    expect(agent.side).toBe("left");
    expect(agent.items[0]!.corners).toEqual(slipCorners("single", "left"));
  });
});

describe("long-slip clamp", () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\n");

  it("uses 14 lines on iPhone and 18 on Mac", () => {
    expect(SLIP_CLAMP_LINES).toEqual({ iphone: 14, mac: 18 });
  });

  it("14 lines stay whole on iPhone and 15 clamp", () => {
    expect(clampSlipText(lines(14), "iphone").clamped).toBe(false);
    const c = clampSlipText(lines(15), "iphone");
    expect(c.clamped).toBe(true);
    expect(c.hiddenLines).toBe(1);
    expect(c.visibleText).toBe(lines(14));
  });

  it("18 lines stay whole on Mac and 19 clamp", () => {
    expect(clampSlipText(lines(18), "mac").clamped).toBe(false);
    const c = clampSlipText(lines(19), "mac");
    expect(c.clamped).toBe(true);
    expect(c.visibleText).toBe(lines(18));
    // The same 15 lines clamp on iPhone but not on Mac.
    expect(clampSlipText(lines(15), "mac").clamped).toBe(false);
  });

  it("wraps long paragraphs by the characters-per-line measure", () => {
    const words = Array.from({ length: 200 }, () => "word").join(" "); // 999 chars
    const c = clampSlipText(words, "iphone", 40);
    expect(c.clamped).toBe(true);
    expect(c.totalLines).toBeGreaterThan(14);
    expect(c.visibleText.length).toBeLessThanOrEqual(14 * 40);
    expect(words.startsWith(c.visibleText)).toBe(true);
    expect(clampSlipText("short", "iphone").clamped).toBe(false);
  });

  it("counts blank lines and survives unbroken text", () => {
    expect(clampSlipText(`${lines(7)}\n\n${lines(7)}`, "iphone").totalLines).toBe(15);
    const c = clampSlipText("x".repeat(500), "iphone", 10);
    expect(c.totalLines).toBe(50);
    expect(c.visibleText.length).toBe(140);
  });
});

describe("quote inset and unsent states", () => {
  it("quotes the first line of the original, clamped", () => {
    const q = buildSlipQuote(msg("muse", BASE, { text: `${"a".repeat(200)}\nsecond` }));
    expect(q.author).toBe("muse");
    expect(q.text.length).toBe(140);
    expect(q.text.endsWith("…")).toBe(true);
    expect(buildSlipQuote(msg("duet", BASE, { text: "short\nmore" })).text).toBe("short");
  });

  it("maps outbox status to delivery and delivery to its look", () => {
    expect(slipDeliveryState("pending", true)).toBe("sending");
    expect(slipDeliveryState("pending", false)).toBe("queued");
    expect(slipDeliveryState("failed", true)).toBe("failed");
    expect(slipDeliveryState("sent", true)).toBe("sent");
    expect(slipDeliveryView("sending").fillOpacity).toBe(0.6);
    expect(slipDeliveryView("queued")).toMatchObject({ dashedOutline: true, sentence: "Sends when you're back online." });
    expect(slipDeliveryView("failed")).toMatchObject({ sentence: "Didn't send.", actions: ["retry", "discard"] });
    expect(slipDeliveryView("sent").dashedOutline).toBe(false);
  });
});

describe("slip timeline review fixes", () => {
  it("keeps day divider keys unique when createdAt does not rise with seq", () => {
    const NY = "America/New_York";
    const day1late = Date.UTC(2026, 11, 9, 4, 59, 0); // 23:59 on 8 Dec in New York
    const day2early = Date.UTC(2026, 11, 9, 5, 1, 0); // 00:01 on 9 Dec
    const items = buildSlipTimeline(
      [msg("muse", day1late), msg("duet", day2early), msg("dots", day1late + 30_000)],
      { nowTs: day2early, timeZone: NY },
    );
    const keys = items.map((i) => i.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(items.filter((i) => i.kind === "day_divider").length).toBe(3);
  });

  it("does not merge a pasted slip with a live slip from the same agent", () => {
    const g = groups([msg("muse", BASE, { via: "paste" }), msg("muse", BASE + MIN, { via: "mcp" })]);
    expect(g).toHaveLength(2);
    const same = groups([msg("muse", BASE, { via: "paste" }), msg("muse", BASE + MIN, { via: "paste" })]);
    expect(same).toHaveLength(1);
  });
});
