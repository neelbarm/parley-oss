// Ownership: tests that unsent messages survive a restart and retry with the same clientId.
import { enqueueOutboxMessage, markOutboxFailed, markOutboxSent, type OutboxState } from "@parley/core";
import { describe, expect, it } from "vitest";
import { AUTO_RETRY_WINDOW_MS, clearOutbox, loadOutboxByRoomForLaunch, loadOutboxForLaunch, saveOutbox, saveOutboxByRoom, type KeyValueStore } from "./outboxPersistence";

function memoryStore(): KeyValueStore & { raw(): Map<string, string> } {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    raw: () => m,
  };
}

describe("outbox persistence", () => {
  it("restores pending and failed sends as pending (same clientId) on launch", () => {
    const store = memoryStore();
    let s: OutboxState = { items: [] };
    s = enqueueOutboxMessage(s, { text: "still going", clientId: "a", nowTs: 1000 }).state;
    s = enqueueOutboxMessage(s, { text: "broke", clientId: "b", nowTs: 1001 }).state;
    s = markOutboxFailed(s, "b", "offline", 1002);
    saveOutbox(store, s);
    const back = loadOutboxForLaunch(store, 2000);
    expect(back.items.map((i) => [i.clientId, i.status, i.text])).toEqual([
      ["a", "pending", "still going"],
      ["b", "pending", "broke"],
    ]);
    expect(back.items[1]?.attempts).toBe(2);
  });
  it("does not persist acknowledged (sent) items, and removes the key when nothing is active", () => {
    const store = memoryStore();
    let s: OutboxState = enqueueOutboxMessage({ items: [] }, { text: "hi", clientId: "a" }).state;
    saveOutbox(store, s);
    expect(store.raw().size).toBe(1);
    s = markOutboxSent(s, "a", { messageId: "m", seq: 1 });
    saveOutbox(store, s);
    expect(store.raw().size).toBe(0);
  });
  it("keeps day-old sends as failed so they never go out unattended", () => {
    const store = memoryStore();
    const s = enqueueOutboxMessage({ items: [] }, { text: "old", clientId: "a", nowTs: 1000 }).state;
    saveOutbox(store, s);
    const back = loadOutboxForLaunch(store, 1000 + AUTO_RETRY_WINDOW_MS + 1);
    expect(back.items[0]?.status).toBe("failed");
  });
  it("drops corrupt data and never stores a token", () => {
    const store = memoryStore();
    store.setItem("parley.outbox.v1", "{not json");
    expect(loadOutboxForLaunch(store).items).toEqual([]);
    store.setItem("parley.outbox.v1", JSON.stringify({ v: 1, items: [{ clientId: "x" }] }));
    expect(loadOutboxForLaunch(store).items).toEqual([]);
    expect(store.raw().size).toBe(0);
    saveOutbox(store, enqueueOutboxMessage({ items: [] }, { text: "t", clientId: "a" }).state);
    expect(JSON.stringify([...store.raw().values()])).not.toMatch(/session|token/i);
    clearOutbox(store);
    expect(store.raw().size).toBe(0);
  });
  it("persists and restores outbox items grouped per room", () => {
    const store = memoryStore();
    const sHealth = enqueueOutboxMessage({ items: [] }, { text: "sleep check", clientId: "c-h", nowTs: 1000 }).state;
    const sCareer = enqueueOutboxMessage({ items: [] }, { text: "arch review", clientId: "c-c", nowTs: 1005 }).state;
    saveOutboxByRoom(
      store,
      new Map([
        ["room-health", sHealth],
        ["room-career", sCareer],
      ]),
    );
    const loaded = loadOutboxByRoomForLaunch(store, 2000);
    expect(loaded.get("room-health")?.items.map((i) => i.text)).toEqual(["sleep check"]);
    expect(loaded.get("room-career")?.items.map((i) => i.text)).toEqual(["arch review"]);
  });
});
