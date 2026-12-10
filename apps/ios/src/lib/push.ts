// Ownership: Web push on the native build: none. The iPhone app waits for the Apple account and `expo-notifications`
//, so every call here is a no-op and `env().supported` is false. The browser version is `push.web.ts`.
import type { PushPlatform } from "./push.shared";

export { decodeBase64Url } from "./push.shared";
export type { PushEnv, PushJson, PushMessage, PushPermission, PushPlatform, SubscribeResult } from "./push.shared";

export const push: PushPlatform = {
  env: () => ({ supported: false, standalone: false, permission: "default" }),
  registerWorker: async () => false,
  subscribe: async () => ({ ok: false, reason: "unsupported" }),
  currentSubscription: async () => null,
  unsubscribe: async () => undefined,
  setBadge: async () => undefined,
  onMessage: () => () => undefined,
};
