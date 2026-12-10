// Ownership: build-time config (Convex URLs are public client endpoints, never secrets).
export const CONVEX_URL: string = import.meta.env.VITE_CONVEX_URL ?? "";
export const CONVEX_SITE_URL: string = import.meta.env.VITE_CONVEX_SITE_URL ?? "";
export const APP_VERSION: string = import.meta.env.VITE_APP_VERSION ?? "0.1.0";

export function isDemo(): boolean {
  return new URLSearchParams(window.location.search).get("demo") === "1";
}
