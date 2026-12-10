// Ownership: Classifies errors from the Convex owner API — only an explicit server UNAUTHORIZED code ends the device session.

export const SESSION_REVOKED_NOTICE = "This iPhone's session was revoked. Pair again with a new setup code.";

/** True only for a Convex error whose structured data carries `code: "UNAUTHORIZED"` (or the bare string). */
export function isUnauthorizedError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const data = (error as { data?: unknown }).data;
  if (data === "UNAUTHORIZED") return true;
  return Boolean(data && typeof data === "object" && (data as { code?: unknown }).code === "UNAUTHORIZED");
}

/** Signs out immediately and fires a best-effort revoke of this device's row (it may already be revoked or offline). */
export function handleUnauthorized(deps: { revoke: () => Promise<unknown>; signOut: (notice: string) => void }): void {
  void Promise.resolve()
    .then(deps.revoke)
    .catch(() => undefined);
  deps.signOut(SESSION_REVOKED_NOTICE);
}
