// Ownership: Which browser storage the web build persists to. The hosted production build (EXPO_PUBLIC_PARLEY_HOSTED=1 at
// build time, i.e. the Home Screen web app) uses localStorage so a pairing survives closing the app; the dev preview keeps
// sessionStorage so a pairing ends with the tab. Never used on iPhone (the native build uses the Keychain and kv-store).
export const HOSTED_WEB = process.env.EXPO_PUBLIC_PARLEY_HOSTED === "1";

export function webStore(): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return HOSTED_WEB ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}
