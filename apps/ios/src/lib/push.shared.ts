// Ownership: The shapes the web-push layer shares with its native stub (`push.ts`) and its browser implementation (`push.web.ts`).
export type PushPermission = "default" | "granted" | "denied";

/** What this device can do about alerts right now. `supported` is false where there is no PushManager (the native build, an old iOS). */
export type PushEnv = { supported: boolean; standalone: boolean; permission: PushPermission };

/** `subscription.toJSON()` reduced to what `push.subscribe` takes. */
export type PushJson = { endpoint: string; keys: { p256dh: string; auth: string } };

export type SubscribeResult =
  | { ok: true; subscription: PushJson }
  | { ok: false; reason: "denied" | "dismissed" | "unsupported" | "failed" };

/** A message the service worker posts to an open page. */
export type PushMessage = { type: "parley:push"; reason: string } | { type: "parley:open"; roomId: string; messageId?: string };

export type PushPlatform = {
  env(): PushEnv;
  /** Registers the worker. Hosted web build only: false everywhere else (dev preview, demo, native). */
  registerWorker(): Promise<boolean>;
  /** Asks iOS for permission (only if it has not been asked) and subscribes. Call it from a tap handler and nowhere else. */
  subscribe(publicKey: string): Promise<SubscribeResult>;
  currentSubscription(): Promise<PushJson | null>;
  /** Drops this browser's push subscription. Never asks for anything. */
  unsubscribe(): Promise<void>;
  /** The number on the Home Screen icon; 0 clears it. No-op where the browser cannot draw one. */
  setBadge(count: number): Promise<void>;
  onMessage(cb: (m: PushMessage) => void): () => void;
};

/** `applicationServerKey` wants bytes; the server sends the base64url point. */
export function decodeBase64Url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
