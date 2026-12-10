// Ownership: Single import point for the generated Convex owner API and the shared React client.
import { ConvexReactClient } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { CONVEX_URL } from "./session";

export { api };

let client: ConvexReactClient | null = null;

export function getConvexClient(): ConvexReactClient | null {
  if (!CONVEX_URL) return null;
  client ??= new ConvexReactClient(CONVEX_URL, { unsavedChangesWarning: false });
  return client;
}

/** Reads a user-facing message out of a Convex error without leaking internals. */
export function errorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === "object" && "data" in err) {
    const data = (err as { data?: unknown }).data;
    if (data && typeof data === "object" && "message" in data && typeof (data as { message: unknown }).message === "string") {
      return (data as { message: string }).message;
    }
  }
  return fallback;
}
