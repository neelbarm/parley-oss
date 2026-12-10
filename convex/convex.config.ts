/**
 * Ownership: Convex app configuration (`convex/convex.config.ts`) declaring typed env vars.
 */

import { defineApp } from "convex/server";
import { v } from "convex/values";

const app = defineApp({
  env: {
    OWNER_SETUP_CODE: v.optional(v.string()),
    ANTHROPIC_API_KEY: v.optional(v.string()),
    PARLEY_PROD: v.optional(v.string()),
    // Comma-separated exact https origins (e.g. the hosted iPhone web app) allowed on the
    // file/upload routes in every environment. Invalid entries are ignored.
    PARLEY_WEB_ORIGINS: v.optional(v.string()),
    // base64 of 32 random bytes (`openssl rand -base64 32`); connections fail closed without it.
    CONNECTIONS_ENCRYPTION_KEY: v.optional(v.string()),
    // Optional end date for Host (ISO date, or date-time with a zone). Unset: no end date. See `readHostEndsAt`.
    HOST_ENDS_AT: v.optional(v.string()),
    // Web push (VAPID): `pnpm push:vapid` generates and sets all three. Push stays off until they are set.
    PUSH_VAPID_PUBLIC: v.optional(v.string()),
    PUSH_VAPID_PRIVATE: v.optional(v.string()),
    PUSH_VAPID_SUBJECT: v.optional(v.string()),
    // "on" writes the structured report blocks on task result cards. Off by default.
    PARLEY_RESULT_REPORT_BLOCKS: v.optional(v.string()),
  },
});

export default app;
