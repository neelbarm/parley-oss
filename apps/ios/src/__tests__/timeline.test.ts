// Ownership: Tests for room timeline composition on core's slips (grouping, unread divider, read line, outbox, live rows, Host chips).
import { createOutboxState, enqueueOutboxMessage } from "@parley/core";
import { buildDemoRoom } from "../data/demoFixtures";
import { buildRoomTimeline, readLineLabel, type RoomItem, type SlipGroupItem } from "../room/timeline";
import { buildMessageMenu, codeOf } from "../room/messageMenu";

const now = Date.parse("2026-12-07T21:00:00");
const seed = buildDemoRoom(now);

const groupOf = (items: RoomItem[], seq: number) =>
  items.find((i): i is SlipGroupItem => i.kind === "group" && i.rows.some((r) => r.message.seq === seq));
const rowOf = (items: RoomItem[], seq: number) => groupOf(items, seq)?.rows.find((r) => r.message.seq === seq);

function build(overrides: Partial<Parameters<typeof buildRoomTimeline>[0]> = {}) {
  return buildRoomTimeline({
    messages: seed.messages,
    outbox: [],
    live: [],
    notices: seed.notices,
    asks: [seed.ask],
    cursors: seed.cursors,
    unreadAnchorSeq: 9,
    hostChipsDismissedFor: null,
    nowTs: now,
    ...overrides,
  });
}

describe("buildRoomTimeline", () => {
  it("adds day dividers, one unread divider before the first unread agent message, and the roll-call after its ask", () => {
    const items = build();
    expect(items.filter((i) => i.kind === "day").map((i) => (i.kind === "day" ? i.label : ""))).toEqual(["Yesterday", "Today"]);
    const kinds = items.map((i) => i.kind);
    expect(kinds.filter((k) => k === "unread")).toHaveLength(1);
    const unreadIdx = kinds.indexOf("unread");
    const next = items[unreadIdx + 1];
    expect(next?.kind === "group" && next.rows[0]!.message.seq).toBe(10);
    const askIdx = items.findIndex((i) => i.kind === "group" && i.rows.some((r) => r.message.id === "m7"));
    expect(items[askIdx + 1]?.kind).toBe("rollcall");
  });

  it("groups owner bursts and lets an agent's artifact post continue its group", () => {
    const items = build();
    // m3 + m4: one owner group, two slips meeting on 8 px joins, the tight corner bottom-right on the last.
    expect(groupOf(items, 3)).toBe(groupOf(items, 4));
    expect(rowOf(items, 3)?.slip.role).toBe("first");
    expect(rowOf(items, 4)?.slip.role).toBe("last");
    expect(rowOf(items, 4)?.slip.tightGap).toBe(true);
    expect(rowOf(items, 4)?.slip.corners?.bottomRight).toBe(5);
    expect(groupOf(items, 4)?.showNameLine).toBe(false);
    // m6 is Duet's bare artifact: same group as m5, a sheet with no slip, no second name line.
    expect(groupOf(items, 6)).toBe(groupOf(items, 5));
    expect(rowOf(items, 6)?.slip.hasSlip).toBe(false);
    expect(groupOf(items, 5)?.showNameLine).toBe(true);
    expect(rowOf(items, 5)?.slip.corners?.topLeft).toBe(5);
  });

  it("a card or notice inside a group splits it for display only; the continuation keeps core's corners", () => {
    const items = build();
    // Dots m16 (pasted) is followed by a notice, then Dots' two sheets continue the same group.
    const head = groupOf(items, 16)!;
    const tail = groupOf(items, 17)!;
    expect(head).not.toBe(tail);
    // build's core (b0ffffd): a pasted slip never shares a group with a live one, so the name line restarts.
    expect(head.groupKey).not.toBe(tail.groupKey);
    expect(head.provenance).toBe("pasted by you");
    expect(tail.continues).toBe(false);
    expect(tail.showNameLine).toBe(true);
    expect(items[items.indexOf(head) + 1]?.kind).toBe("notice");
  });

  it("an Ask reads as the owner wrote it and a 'Filed …' line is a sheet with no slip", () => {
    const items = build();
    expect(rowOf(items, 7)?.shownText).toBe("@everyone Should I keep Time Machine on alongside restic, or pick one?");
    expect(rowOf(items, 24)?.shownText).toBe("");
    expect(rowOf(items, 24)?.slip.hasSlip).toBe(false);
  });

  it("places the read line without message numbers", () => {
    expect(readLineLabel(seed.cursors)?.label).toBe("Duet & Muse are caught up");
    expect(build().some((i) => i.kind === "readline")).toBe(true);
  });

  it("appends outbox and live rows last and shows Host chips only when Host has the latest turn", () => {
    const outbox = enqueueOutboxMessage(createOutboxState(), { text: "hi", clientId: "c1" }).state.items;
    const live = [{ id: "l1", author: "instinct" as const, phase: "thinking" as const, text: "", label: null, startedAt: now }];
    const items = build({ outbox, live });
    expect(items.slice(-2).map((i) => i.kind)).toEqual(["outbox", "live"]);
    // The last message is the owner's (m27): the unsent slip joins that group as its last slip, the sent one becomes first.
    const out = items[items.length - 2];
    expect(out?.kind === "outbox" && [out.role, out.tightGap, out.corners.bottomRight]).toEqual(["last", true, 5]);
    expect(rowOf(items, 27)?.slip.role).toBe("first");
    expect(items.some((i) => i.kind === "hostChips")).toBe(false);

    const hostLast = seed.messages.filter((m) => m.seq <= 11);
    const withHost = build({ messages: hostLast });
    expect(withHost[withHost.length - 1]?.kind).toBe("hostChips");
    expect(build({ messages: hostLast, hostChipsDismissedFor: "m11" }).some((i) => i.kind === "hostChips")).toBe(false);
  });
});

describe("message menu", () => {
  it("offers Copy code only when the message has a fenced block", () => {
    const base = { id: "m1", seq: 1, author: "duet", text: "Try this:\n\n```sh\necho hi\n```", createdAt: 0, glyphs: [], question: null, answerToQuestionId: null } as unknown as Parameters<typeof buildMessageMenu>[0];
    expect(buildMessageMenu(base, "connected").items.map((i) => i.id)).toContain("copy-code");
    expect(codeOf(base.text)).toBe("echo hi");
    expect(buildMessageMenu({ ...base, text: "No code here." }, "connected").items.map((i) => i.id)).not.toContain("copy-code");
  });
});
