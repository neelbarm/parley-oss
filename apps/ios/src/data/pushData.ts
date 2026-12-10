// Ownership: Everything Settings, Alerts talks to: the server calls (`push.*`), the browser (`push.ts` or `push.web.ts`) and a small
// store for what only this device knows. One bundle (`AlertsDeps`) so the screen is tested against fakes and the demo room can
// drive every state without a push service. The server never sees a subscription's contents again: `status` is `{subscribed, previews}`.
import type { ConvexReactClient } from "convex/react";
import { useMemo } from "react";
import { STORE_KEYS } from "../lib/alertsState";
import { push as realPush } from "../lib/push";
import type { PushEnv, PushJson, PushMessage, PushPlatform } from "../lib/push.shared";
import { deleteItem, readItem, writeItem } from "../lib/storage";
import { HOSTED_WEB } from "../lib/webStore";
import { api, getConvexClient } from "./convexApi";
import { useAppMode } from "./AppMode";

export type QuietHours = { startMin: number; endMin: number; isDefault: boolean };

export type PushBackend = {
  status(): Promise<{ subscribed: boolean; previews: boolean }>;
  /** The VAPID public key, or null until the server has one: the Allow row stays hidden meanwhile. */
  publicKey(): Promise<string | null>;
  subscribe(sub: PushJson): Promise<void>;
  unsubscribe(): Promise<void>;
  setPreviews(on: boolean): Promise<void>;
  quietHours(): Promise<QuietHours>;
  setQuietHours(q: { startMin: number; endMin: number } | null): Promise<QuietHours>;
  /** Asks the server to push one test alert to this device. */
  sendTest(): Promise<void>;
  /** `today.summary`: what the badge sentence spells out. */
  summary(): Promise<{ needs: number; dueToday: number }>;
};

export type AlertsStore = { read(key: string): Promise<string | null>; write(key: string, value: string): Promise<void>; remove(key: string): Promise<void> };

export type AlertsDeps = {
  push: PushPlatform;
  backend: PushBackend;
  store: AlertsStore;
  now: () => number;
  /** How long a test alert is waited for before it counts as never arrived. */
  testWaitMs: number;
  /** The demo's stand-in for this device's revoke time (`?alerts=revoked`); a live device reads it from the room's device list. */
  demoRevokedAt?: number;
};

export { STORE_KEYS };

export const realStore: AlertsStore = {
  read: (k) => readItem(k),
  write: (k, v) => writeItem(k, v),
  remove: (k) => deleteItem(k),
};

export function createLivePush(client: Pick<ConvexReactClient, "query" | "mutation">, sessionToken: string): PushBackend {
  return {
    status: () => client.query(api.push.status, { sessionToken }),
    publicKey: async () => (await client.query(api.push.publicKey, { sessionToken })).publicKey,
    subscribe: async (sub) => void (await client.mutation(api.push.subscribe, { sessionToken, endpoint: sub.endpoint, keys: sub.keys })),
    unsubscribe: async () => void (await client.mutation(api.push.unsubscribe, { sessionToken })),
    setPreviews: async (previews) => void (await client.mutation(api.push.setPreviews, { sessionToken, previews })),
    quietHours: () => client.query(api.push.quietHours, { sessionToken }),
    setQuietHours: (quietHours) => client.mutation(api.push.setQuietHours, { sessionToken, quietHours }),
    sendTest: async () => void (await client.mutation(api.push.sendTest, { sessionToken })),
    summary: async () => {
      const s = await client.query(api.today.summary, { sessionToken });
      return { needs: s.needs.count, dueToday: s.due.open };
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The demo room, and the dev preview's `?alerts=` states: no server, no push service. Never in the hosted build's live room.
// ---------------------------------------------------------------------------------------------

export type DemoAlertsKind = "install" | "ask" | "on" | "denied" | "none" | "revoked";

export function demoAlertsKind(): DemoAlertsKind {
  if (HOSTED_WEB || typeof window === "undefined") return "ask";
  const v = new URLSearchParams(window.location.search).get("alerts");
  return v === "install" || v === "on" || v === "denied" || v === "none" || v === "revoked" ? v : "ask";
}

export function createDemoAlertsDeps(kind: DemoAlertsKind, now: () => number = Date.now): AlertsDeps {
  let env: PushEnv = {
    supported: true,
    standalone: kind !== "install",
    permission: kind === "on" || kind === "none" ? "granted" : kind === "denied" ? "denied" : "default",
  };
  let subscribed = kind === "on" || kind === "none";
  let previews = false;
  let quiet: QuietHours = { startMin: 1320, endMin: 420, isDefault: true };
  const listeners = new Set<(m: PushMessage) => void>();
  const platform: PushPlatform = {
    env: () => env,
    registerWorker: async () => false,
    subscribe: async () => {
      env = { ...env, permission: "granted" };
      return { ok: true, subscription: { endpoint: "https://web.push.apple.com/demo", keys: { p256dh: "demo", auth: "demo" } } };
    },
    currentSubscription: async () => (subscribed ? { endpoint: "https://web.push.apple.com/demo", keys: { p256dh: "demo", auth: "demo" } } : null),
    unsubscribe: async () => undefined,
    setBadge: async () => undefined,
    onMessage: (cb) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
  };
  const backend: PushBackend = {
    status: async () => ({ subscribed, previews }),
    publicKey: async () => "BAUG",
    subscribe: async () => void (subscribed = true),
    unsubscribe: async () => void (subscribed = false),
    setPreviews: async (on) => void (previews = on),
    quietHours: async () => quiet,
    setQuietHours: async (q) => (quiet = q ? { ...q, isDefault: false } : { startMin: 1320, endMin: 420, isDefault: true }),
    sendTest: async () => void setTimeout(() => listeners.forEach((l) => l({ type: "parley:push", reason: "test" })), 600),
    summary: async () => ({ needs: 2, dueToday: 1 }),
  };
  const mem = new Map<string, string>();
  if (kind === "none") mem.set(STORE_KEYS.undelivered, "1");
  if (kind === "on" || kind === "none") mem.set(STORE_KEYS.since, String(now() - 60_000));
  const store: AlertsStore = { read: async (k) => mem.get(k) ?? null, write: async (k, v) => void mem.set(k, v), remove: async (k) => void mem.delete(k) };
  return { push: platform, backend, store, now, testWaitMs: 5000, ...(kind === "revoked" ? { demoRevokedAt: now() - 2 * 3_600_000 } : {}) };
}

/** The deps for the screen: the server for a paired device, the demo's for the demo room. */
export function useAlertsDeps(): AlertsDeps | null {
  const { mode } = useAppMode();
  const token = mode.kind === "live" ? mode.session.sessionToken : null;
  const demo = mode.kind === "demo";
  return useMemo(() => {
    if (token) {
      const client = getConvexClient();
      return client ? { push: realPush, backend: createLivePush(client, token), store: realStore, now: Date.now, testWaitMs: 25_000 } : null;
    }
    return demo ? createDemoAlertsDeps(demoAlertsKind()) : null;
  }, [token, demo]);
}
