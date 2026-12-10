// Ownership: Web push in the browser (WEB12, owner decision O1): the service worker's registration, the
// PushManager subscription, the Home Screen check and the app badge.
//
// - Permission is asked in exactly one place, `subscribe`, which only the owner's tap on "Turn on alerts" calls. Nothing here asks on load,
//   on pairing, from a banner or from a retry. `env()` only reads.
// - The worker is registered only by the hosted web build (`HOSTED_WEB`): never the dev preview, the demo or the native app.
//   `updateViaCache: "none"` plus an `update()` on each open means a new deploy's worker is fetched next time the owner opens the app.
import { decodeBase64Url, type PushEnv, type PushJson, type PushPermission, type PushPlatform, type SubscribeResult } from "./push.shared";
import { HOSTED_WEB } from "./webStore";

export { decodeBase64Url } from "./push.shared";
export type { PushEnv, PushJson, PushMessage, PushPermission, PushPlatform, SubscribeResult } from "./push.shared";

type Nav = Navigator & { standalone?: boolean; setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
type NotificationApi = { permission: PushPermission; requestPermission: () => Promise<PushPermission> };

const nav = (): Nav | null => (typeof navigator === "undefined" ? null : (navigator as Nav));
const notificationApi = (): NotificationApi | null => {
  const n = (globalThis as { Notification?: NotificationApi }).Notification;
  return n && typeof n.requestPermission === "function" ? n : null;
};
const hasPushManager = (): boolean => typeof window !== "undefined" && "PushManager" in window && Boolean(nav()?.serviceWorker);

function readPermission(): PushPermission {
  const p = notificationApi()?.permission;
  return p === "granted" || p === "denied" ? p : "default";
}

function isStandalone(): boolean {
  if (nav()?.standalone === true) return true;
  try {
    return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(display-mode: standalone)").matches;
  } catch {
    return false;
  }
}

function toJson(sub: PushSubscription): PushJson | null {
  const j = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  if (!j.endpoint || !j.keys?.p256dh || !j.keys.auth) return null;
  return { endpoint: j.endpoint, keys: { p256dh: j.keys.p256dh, auth: j.keys.auth } };
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  try {
    return (await nav()?.serviceWorker?.getRegistration("/")) ?? null;
  } catch {
    return null;
  }
}

async function registerWorker(): Promise<boolean> {
  if (!HOSTED_WEB) return false;
  const sw = nav()?.serviceWorker;
  if (!sw) return false;
  try {
    const reg = await sw.register("/sw.js", { scope: "/", updateViaCache: "none" });
    // A worker that changed since the last open is fetched now, not at the browser's next check.
    void reg.update().catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}

async function subscribe(publicKey: string): Promise<SubscribeResult> {
  if (!HOSTED_WEB || !hasPushManager()) return { ok: false, reason: "unsupported" };
  const api = notificationApi();
  if (!api) return { ok: false, reason: "unsupported" };
  const before = readPermission();
  if (before === "denied") return { ok: false, reason: "denied" };
  // Asked before the first await: iOS only shows the prompt for a call that is still inside the owner's tap.
  const asked = before === "default" ? api.requestPermission() : null;
  try {
    const after = asked ? await asked : before;
    if (after === "denied") return { ok: false, reason: "denied" };
    if (after !== "granted") return { ok: false, reason: "dismissed" };
    if (!(await registerWorker())) return { ok: false, reason: "failed" };
    const reg = await nav()!.serviceWorker.ready;
    const key = decodeBase64Url(publicKey);
    const existing = await reg.pushManager.getSubscription();
    if (existing) await existing.unsubscribe().catch(() => undefined);
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key as BufferSource });
    const json = toJson(sub);
    return json ? { ok: true, subscription: json } : { ok: false, reason: "failed" };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

export const push: PushPlatform = {
  env: (): PushEnv => ({ supported: HOSTED_WEB && hasPushManager() && notificationApi() !== null, standalone: isStandalone(), permission: readPermission() }),
  registerWorker,
  subscribe,
  currentSubscription: async () => {
    try {
      const sub = await (await registration())?.pushManager.getSubscription();
      return sub ? toJson(sub) : null;
    } catch {
      return null;
    }
  },
  unsubscribe: async () => {
    try {
      const sub = await (await registration())?.pushManager.getSubscription();
      await sub?.unsubscribe();
    } catch {
      // Nothing to drop, or the browser refused: the server row is already gone or goes with the device.
    }
  },
  setBadge: async (count) => {
    const n = nav();
    try {
      if (count > 0) await n?.setAppBadge?.(count);
      else await n?.clearAppBadge?.();
    } catch {
      // A browser that cannot draw a badge simply has none.
    }
  },
  onMessage: (cb) => {
    const sw = nav()?.serviceWorker;
    if (!sw) return () => undefined;
    const handler = (e: MessageEvent) => {
      const d = e.data as { type?: unknown; reason?: unknown; roomId?: unknown; messageId?: unknown } | null;
      if (!d || typeof d !== "object") return;
      if (d.type === "parley:push") cb({ type: "parley:push", reason: typeof d.reason === "string" ? d.reason : "" });
      else if (d.type === "parley:open" && typeof d.roomId === "string") {
        cb({ type: "parley:open", roomId: d.roomId, ...(typeof d.messageId === "string" ? { messageId: d.messageId } : {}) });
      }
    };
    sw.addEventListener("message", handler);
    return () => sw.removeEventListener("message", handler);
  },
};
