/**
 * Ownership: Unit tests for the idempotent outbox state machine and feed reconciliation.
 */

import { describe, expect, it } from "vitest";
import {
  createOutboxState,
  dismissOutboxMessage,
  enqueueOutboxMessage,
  getActiveOutboxItems,
  markOutboxFailed,
  markOutboxSent,
  reconcileOutboxWithFeed,
  retryOutboxMessage,
} from "../outbox";

describe("outbox state machine", () => {
  it("transitions pending -> failed -> pending (same clientId) -> sent and reconciles with feed", () => {
    let state = createOutboxState();

    const enq = enqueueOutboxMessage(state, {
      text: "Hello room",
      clientId: "cli-fixed-1",
      nowTs: 1000,
    });
    state = enq.state;
    expect(enq.item.status).toBe("pending");
    expect(enq.item.attempts).toBe(1);

    // Enqueue with identical clientId is idempotent
    const dup = enqueueOutboxMessage(state, {
      text: "Hello room",
      clientId: "cli-fixed-1",
      nowTs: 1005,
    });
    expect(dup.state.items.length).toBe(1);

    state = markOutboxFailed(state, "cli-fixed-1", "Network timeout", 2000);
    expect(state.items[0]!.status).toBe("failed");
    expect(state.items[0]!.error).toBe("Network timeout");

    state = retryOutboxMessage(state, "cli-fixed-1", 3000);
    expect(state.items[0]!.status).toBe("pending");
    expect(state.items[0]!.attempts).toBe(2);
    expect(state.items[0]!.clientId).toBe("cli-fixed-1");
    expect(getActiveOutboxItems(state).length).toBe(1);

    // Enqueue a second message while offline
    const enq2 = enqueueOutboxMessage(state, {
      text: "Second message",
      clientId: "cli-fixed-2",
      nowTs: 3500,
    });
    state = enq2.state;

    // First message confirmed via ack, but NOT yet present in feed -> MUST stay (no flicker)
    state = markOutboxSent(state, "cli-fixed-1", {
      messageId: "msg-1",
      seq: 10,
      nowTs: 4000,
    });
    state = reconcileOutboxWithFeed(state, []);
    expect(state.items.map((i) => i.clientId)).toEqual([
      "cli-fixed-1",
      "cli-fixed-2",
    ]);

    // Once feed contains cli-fixed-1, reconcile removes it cleanly
    state = reconcileOutboxWithFeed(state, [
      { id: "msg-1", seq: 10, clientId: "cli-fixed-1" },
    ]);
    expect(state.items.map((i) => i.clientId)).toEqual(["cli-fixed-2"]);

    // Dismissing second removes it cleanly
    state = dismissOutboxMessage(state, "cli-fixed-2");
    expect(state.items).toEqual([]);
  });
});
