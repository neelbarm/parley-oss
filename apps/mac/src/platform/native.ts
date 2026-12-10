// Ownership: platform adapter. Tauri APIs on the Mac, safe browser fallbacks for `pnpm mac:web` preview.
import { isOpenableExternal } from "./links";

export const isTauri: boolean =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Device session storage: macOS Keychain (Rust command) in Tauri, sessionStorage in the browser preview. */
export const sessionVault = {
  async get(): Promise<string | null> {
    if (isTauri) {
      const { invoke } = await import("@tauri-apps/api/core");
      return (await invoke<string | null>("session_get")) ?? null;
    }
    try {
      return window.sessionStorage.getItem("parley.session");
    } catch {
      return null;
    }
  },
  async set(token: string): Promise<void> {
    if (isTauri) {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("session_set", { token });
      return;
    }
    try {
      window.sessionStorage.setItem("parley.session", token);
    } catch {
      /* private mode: session lives in memory only */
    }
  },
  async clear(): Promise<void> {
    if (isTauri) {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("session_clear");
      return;
    }
    try {
      window.sessionStorage.removeItem("parley.session");
    } catch {
      /* ignore */
    }
  },
};

/** Opens a URL outside the app. Callers must have shown a confirm first (links are untrusted). */
export async function openExternal(url: string): Promise<void> {
  if (!isOpenableExternal(url)) throw new Error("Parley only opens https links.");
  if (isTauri) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

/** Tells the shell how many sends are still pending so Quit can warn. No-op outside the Mac app. */
export async function setPendingSends(count: number): Promise<void> {
  if (!isTauri) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("set_pending_sends", { count });
}

/** Dock/tab badge text. Per-room counts are capped server-side, so the sum is clamped to "99+" for display. */
export function badgeLabel(count: number): string {
  return count > 99 ? "99+" : String(count);
}

export async function setDockBadge(count: number): Promise<void> {
  if (!isTauri) {
    document.title = count > 0 ? `(${badgeLabel(count)}) Parley` : "Parley";
    return;
  }
  // `setBadgeLabel` would render a literal "99+" but isn't in the capability set (src-tauri is out of scope), so the Dock clamps at 99.
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().setBadgeCount(count > 0 ? Math.min(count, 99) : undefined);
}

/** Who opens a room when the owner clicks an alert (MAC13). The newest subscriber is the one; `null` when nobody listens. */
let alertClickHandler: ((roomId: string) => void) | null = null;

/**
 * Calls `cb` with the room of an alert the owner clicks (an alert sent with `roomId`), in the browser preview (the banner's `onclick`).
 * The Mac app deliberately registers no notification-plugin `onAction` listener (MAC13 review): with one, plugin 2.8.1 shows every
 * banner through `show_tracked`, which parks one OS thread per banner until the owner clicks it or clears it from Notification Center and
 * polls Notification Center every 0.5 s meanwhile, with no timeout. A click there activates Parley (macOS's default) and opens no
 * particular room. The room still rides in the notification's `extra`, inert, for when this is revisited on a Mac.
 */
export function onAlertClick(cb: (roomId: string) => void): () => void {
  alertClickHandler = cb;
  return () => {
    if (alertClickHandler === cb) alertClickHandler = null;
  };
}

/**
 * Posts a local notification (Mac) when permitted. Browser preview uses the Notification API if granted. The rundown goes out
 * `silent` (no sound); everything else plays the system "Ping". `roomId` is the room a click opens (`onAlertClick`).
 */
export async function notify(title: string, body: string, opts: { silent?: boolean; roomId?: string } = {}): Promise<void> {
  const extra = opts.roomId !== undefined ? { extra: { roomId: opts.roomId } } : {};
  if (isTauri) {
    const n = await import("@tauri-apps/plugin-notification");
    let granted = await n.isPermissionGranted();
    if (!granted) granted = (await n.requestPermission()) === "granted";
    if (granted) n.sendNotification(opts.silent ? { title, body, ...extra } : { title, body, sound: "Ping", ...extra });
    return;
  }
  if (typeof Notification !== "undefined" && Notification.permission === "granted") {
    const shown = new Notification(title, { body, silent: opts.silent === true });
    const roomId = opts.roomId;
    if (roomId !== undefined) {
      shown.onclick = () => {
        window.focus();
        alertClickHandler?.(roomId);
        shown.close();
      };
    }
  }
}

/** Whether macOS lets Parley alert. The Mac app can only tell allowed from not allowed (`default` covers both "not asked" and "off"). */
export type NotificationAccess = "granted" | "denied" | "default";
export async function notificationAccess(): Promise<NotificationAccess> {
  if (isTauri) {
    const n = await import("@tauri-apps/plugin-notification");
    return (await n.isPermissionGranted()) ? "granted" : "default";
  }
  if (typeof Notification === "undefined") return "default";
  return Notification.permission;
}

/**
 * macOS System Settings, Notifications. The app's opener capability allows exactly this URL (MAC11 review), not the
 * `x-apple.systempreferences:` scheme; it skips `openExternal`, whose filter is https and sms only.
 */
export const NOTIFICATION_SETTINGS_URL = "x-apple.systempreferences:com.apple.preference.notifications";

/** Opens macOS Notifications settings. `false` outside the Mac app or if macOS refuses: the caller then says where to look. */
export async function openNotificationSettings(): Promise<boolean> {
  if (!isTauri) return false;
  try {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(NOTIFICATION_SETTINGS_URL);
    return true;
  } catch {
    return false;
  }
}

export const launchAtLogin = {
  supported: isTauri,
  async get(): Promise<boolean> {
    if (!isTauri) return false;
    const { isEnabled } = await import("@tauri-apps/plugin-autostart");
    return isEnabled();
  },
  async set(on: boolean): Promise<void> {
    if (!isTauri) return;
    const a = await import("@tauri-apps/plugin-autostart");
    if (on) await a.enable();
    else await a.disable();
  },
};

/** Saves text through the native save panel (Mac) or a download (browser). Returns false when cancelled. */
export async function saveTextFile(suggestedName: string, contents: string): Promise<boolean> {
  if (isTauri) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const path = await save({ defaultPath: suggestedName });
    if (!path) return false;
    const { writeTextFile } = await import("@tauri-apps/plugin-fs");
    await writeTextFile(path, contents);
    return true;
  }
  const blob = new Blob([contents], { type: "text/plain;charset=utf-8" });
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = suggestedName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
  return true;
}

/** Fetches an owner-only artifact file. Tauri uses the http plugin (no CORS); the browser preview uses the Vite proxy. */
export async function fetchArtifactFile(
  siteUrl: string,
  versionId: string,
  sessionToken: string,
): Promise<Response> {
  const path = `/files/${encodeURIComponent(versionId)}`;
  const init: RequestInit = {
    headers: { Authorization: `Bearer ${sessionToken}` },
    cache: "no-store",
    referrerPolicy: "no-referrer",
  };
  if (isTauri) {
    const { fetch: tauriFetch } = await import("@tauri-apps/plugin-http");
    return tauriFetch(`${siteUrl}${path}`, init);
  }
  return fetch(`/__convex-site${path}`, init);
}

/** True only for `<siteUrl origin>/files/<id>`: the owner path that needs the session token. Signed URLs carry their own. */
export function isOwnerFilePath(url: string, siteUrl: string): boolean {
  try {
    const u = new URL(url);
    const site = new URL(siteUrl);
    return u.origin === site.origin && u.pathname.startsWith("/files/") && !u.pathname.startsWith("/files/signed/");
  } catch {
    return false;
  }
}

/**
 * Fetches a signed `/files/signed/:token` (or owner `/files/:versionId`) URL.
 * In Tauri uses `@tauri-apps/plugin-http` (bypasses webview `connect-src`); in the Vite browser preview
 * routes matching `siteUrl` go through `/__convex-site` so Range requests never trip CORS.
 */
export async function fetchSignedResource(
  url: string,
  init: RequestInit,
  siteUrl: string,
  sessionToken: string,
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (sessionToken && isOwnerFilePath(url, siteUrl)) headers.set("Authorization", `Bearer ${sessionToken}`);
  const nextInit: RequestInit = { ...init, headers, cache: "no-store", referrerPolicy: "no-referrer" };
  if (isTauri) {
    const { fetch: tauriFetch } = await import("@tauri-apps/plugin-http");
    return tauriFetch(url, nextInit);
  }
  const onDevServer =
    typeof window !== "undefined" &&
    (window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost") &&
    (window.location.port === "5173" || window.location.port === "1420");
  if (onDevServer && siteUrl && url.startsWith(siteUrl)) {
    return fetch(`/__convex-site${url.slice(siteUrl.length)}`, nextInit);
  }
  return fetch(url, nextInit);
}

/** Subscribes to window focus/visibility so notifications fire only while the app is unfocused or hidden. */
export function onAttentionChange(cb: (attentive: boolean) => void): () => void {
  const update = () => cb(document.visibilityState === "visible" && document.hasFocus());
  window.addEventListener("focus", update);
  window.addEventListener("blur", update);
  document.addEventListener("visibilitychange", update);
  update();
  return () => {
    window.removeEventListener("focus", update);
    window.removeEventListener("blur", update);
    document.removeEventListener("visibilitychange", update);
  };
}

/** Native menu → app commands (Tauri emits `parley:menu` with an id). Returns an unsubscribe. */
export function onNativeMenu(cb: (id: string) => void): () => void {
  if (!isTauri) return () => undefined;
  let unlisten: (() => void) | null = null;
  let cancelled = false;
  void import("@tauri-apps/api/event").then(({ listen }) =>
    listen<string>("parley:menu", (e) => cb(e.payload)).then((u) => {
      if (cancelled) u();
      else unlisten = u;
    }),
  );
  return () => {
    cancelled = true;
    unlisten?.();
  };
}

/** Navigation the shell blocked (a link inside rendered content). Shows a confirm instead. */
export function onBlockedNavigation(cb: (url: string) => void): () => void {
  if (!isTauri) return () => undefined;
  let unlisten: (() => void) | null = null;
  let cancelled = false;
  void import("@tauri-apps/api/event").then(({ listen }) =>
    listen<{ url: string }>("parley:blocked-navigation", (e) => cb(e.payload.url)).then((u) => {
      if (cancelled) u();
      else unlisten = u;
    }),
  );
  return () => {
    cancelled = true;
    unlisten?.();
  };
}

/** Matches the native window appearance (vibrancy material, traffic lights) to the app theme. */
export async function setWindowTheme(theme: "dark" | "light"): Promise<void> {
  if (!isTauri) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().setTheme(theme);
}
