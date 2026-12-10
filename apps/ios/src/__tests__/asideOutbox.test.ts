// Ownership: WEB13 — an aside (and a blind ask) keeps its kind on the queued line, through the saved outbox and a replay.
import { createOutboxState, enqueueOutboxMessage, markOutboxFailed, retryOutboxMessage } from "@parley/core";
import { parseOutboxMap, serializeOutboxMap } from "../data/outboxByRoom";

describe("an aside on the outbox", () => {
  it("is kept on the item, through a failure and a retry", () => {
    let s = enqueueOutboxMessage(createOutboxState(), { text: "Ask Alex tonight", clientId: "c1", aside: true }).state;
    expect(s.items[0]!.aside).toBe(true);
    s = markOutboxFailed(s, "c1", "Network lost");
    s = retryOutboxMessage(s, "c1");
    expect(s.items[0]!.aside).toBe(true);
  });

  it("is kept through the saved queue, so a replay after a relaunch is still an aside", () => {
    const s = enqueueOutboxMessage(createOutboxState(), { text: "private", clientId: "c1", aside: true }).state;
    const raw = serializeOutboxMap({ room1: s }, "dev1");
    const back = parseOutboxMap(raw, "dev1");
    expect(back?.room1?.items[0]).toMatchObject({ clientId: "c1", aside: true });
  });

  it("a blind ask keeps blind the same way; a plain line carries neither", () => {
    let s = enqueueOutboxMessage(createOutboxState(), { text: "@everyone Restic or Borg?", clientId: "b1", blind: true }).state;
    s = enqueueOutboxMessage(s, { text: "hello", clientId: "p1" }).state;
    const back = parseOutboxMap(serializeOutboxMap({ room1: s }, "dev1"), "dev1")!;
    expect(back.room1!.items[0]).toMatchObject({ blind: true });
    expect(back.room1!.items[1]).not.toHaveProperty("aside");
    expect(back.room1!.items[1]).not.toHaveProperty("blind");
  });
});
