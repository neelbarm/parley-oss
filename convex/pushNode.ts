"use node";

/**
 * Ownership: The web-push sender (`convex/pushNode.ts`). One internal
 * action: read the payload and the subscriptions (`push.prepareSend`), encrypt per subscription
 * (RFC 8291), sign VAPID (RFC 8292) with the keys in Convex env, POST with TTL 1 hour (urgency
 * normal, high for due items), and record each outcome (`push.recordResults`). The endpoint is
 * re-checked against the allowlist before every request and redirects are never followed. Logs
 * carry a status code or an error class only: never an endpoint, a key or payload text.
 */

import { classifyPushResponse, checkPushEndpoint } from "@parley/core";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { encryptPushPayload, vapidAuthorization } from "./pushCrypto";
import { pushSourceValidator } from "./schema";

export const PUSH_TTL_SECONDS = 3600;

export const send = internalAction({
  args: { source: pushSourceValidator },
  returns: v.null(),
  handler: async (ctx, args) => {
    const publicKey = process.env.PUSH_VAPID_PUBLIC;
    const privateKey = process.env.PUSH_VAPID_PRIVATE;
    const subject = process.env.PUSH_VAPID_SUBJECT;
    if (!publicKey || !privateKey || !subject) {
      console.warn("push: VAPID keys are not set; nothing sent");
      return null;
    }
    const prep = await ctx.runQuery(internal.push.prepareSend, { source: args.source });
    if (prep.payload === null || prep.subscriptions.length === 0) return null;
    const plaintext = new TextEncoder().encode(JSON.stringify(prep.payload));

    const results: Array<{ id: (typeof prep.subscriptions)[number]["id"]; outcome: "ok" | "gone" | "fail" }> = [];
    for (const sub of prep.subscriptions) {
      if (!checkPushEndpoint(sub.endpoint).ok) {
        // A row that is not on the allowlist (it could only be planted) is dropped, never called.
        results.push({ id: sub.id, outcome: "gone" });
        continue;
      }
      let outcome: "ok" | "gone" | "fail";
      try {
        const body = encryptPushPayload({ plaintext, p256dh: sub.p256dh, auth: sub.auth });
        const res = await fetch(sub.endpoint, {
          method: "POST",
          redirect: "manual",
          headers: {
            TTL: String(PUSH_TTL_SECONDS),
            Urgency: prep.urgency,
            "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream",
            Authorization: vapidAuthorization({ endpoint: sub.endpoint, subject, publicKey, privateKey, now: Date.now() }),
          },
          body,
        });
        outcome = classifyPushResponse(res.status);
        if (outcome !== "ok") console.warn(`push: the push service answered ${res.status}`);
      } catch (err) {
        outcome = "fail";
        console.warn(`push: send failed (${err instanceof Error ? err.name : "unknown error"})`);
      }
      results.push({ id: sub.id, outcome });
    }
    await ctx.runMutation(internal.push.recordResults, { results });
    return null;
  },
});
