/**
 * Ownership: Owner device pairing (`convex/auth.ts`): single-use hashed setup codes (the env
 * `OWNER_SETUP_CODE` bootstraps once, owners mint more via `createSetupCode`), a global
 * pairing rate ceiling (50 failures/hour), paginated device list, and device revocation.
 */

import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { paginationOptsValidator } from "convex/server";
import {
  env,
  internalMutation,
  internalQuery,
  mutation,
} from "./_generated/server";
import { getDeviceLastSeenAt, ownerMutation, ownerQuery } from "./ownerGuard";
import { deleteDeviceSubscriptions } from "./pushPlan";
import { ensureRoomAndParticipants } from "./room";
import { devicePlatformValidator } from "./schema";
import {
  PAIRING_RATE_LIMIT,
  constantTimeEqual,
  ownerPairDeviceInputSchema,
  sha256Hex,
} from "./validation";

const PAIRING_RATE_KEY = "global";

function generateRandomSessionToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  const base64url = btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  return `parley_dev_${base64url}`;
}

/** Internal read-only session verifier for authenticated HTTP routes (takes pre-hashed token). */
export const verifyDeviceSessionHash = internalQuery({
  args: { tokenHash: v.string() },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      deviceId: v.id("devices"),
    }),
    v.object({
      ok: v.literal(false),
    }),
  ),
  handler: async (ctx, args) => {
    if (!/^[a-f0-9]{64}$/.test(args.tokenHash)) {
      return { ok: false as const };
    }
    const device = await ctx.db
      .query("devices")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", args.tokenHash))
      .unique();
    if (
      !device ||
      !constantTimeEqual(args.tokenHash, device.tokenHash) ||
      device.revokedAt !== undefined
    ) {
      return { ok: false as const };
    }
    return { ok: true as const, deviceId: device._id };
  },
});

/**
 * Pairs a client device using `OWNER_SETUP_CODE`.
 * Rate-limited via `pairingAttempts`; returns discriminated result so failed attempts commit.
 */
export const pairDevice = mutation({
  args: {
    setupCode: v.string(),
    deviceName: v.string(),
    platform: devicePlatformValidator,
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      deviceId: v.id("devices"),
      sessionToken: v.string(),
      name: v.string(),
      platform: devicePlatformValidator,
    }),
    v.object({
      ok: v.literal(false),
      code: v.union(
        v.literal("VALIDATION_ERROR"),
        v.literal("SETUP_CODE_NOT_CONFIGURED"),
        v.literal("RATE_LIMITED"),
        v.literal("INVALID_SETUP_CODE"),
      ),
      error: v.string(),
      retryAfterSeconds: v.optional(v.number()),
    }),
  ),
  handler: async (ctx, args) => {
    const parsed = ownerPairDeviceInputSchema.safeParse(args);
    if (!parsed.success) {
      return {
        ok: false as const,
        code: "VALIDATION_ERROR" as const,
        error: "Invalid device pairing request",
      };
    }

    const now = Date.now();
    const windowStart = now - PAIRING_RATE_LIMIT.windowMs;

    // Prune expired attempt rows on EVERY call (success or failure) so the table stays bounded.
    const expired = await ctx.db
      .query("pairingAttempts")
      .withIndex("by_key_and_ts", (q) =>
        q.eq("key", PAIRING_RATE_KEY).lt("ts", windowStart),
      )
      .order("asc")
      .take(50);
    for (const row of expired) {
      await ctx.db.delete("pairingAttempts", row._id);
    }

    const inputHash = await sha256Hex(parsed.data.setupCode.trim());
    const stored = await ctx.db
      .query("setupCodes")
      .withIndex("by_codeHash", (q) => q.eq("codeHash", inputHash))
      .unique();
    // Audit #22: a valid, unused owner code (192 bits, made by `pnpm room:new-setup-code`) pairs even
    // while a stranger's bad guesses hold the lockout. The env bootstrap code stays limited.
    const liveOwnerCode =
      stored !== null &&
      stored.origin === "owner" &&
      stored.usedAt === undefined &&
      (stored.expiresAt === undefined || now < stored.expiresAt);

    const recentAttempts = await ctx.db
      .query("pairingAttempts")
      .withIndex("by_key_and_ts", (q) =>
        q.eq("key", PAIRING_RATE_KEY).gte("ts", windowStart),
      )
      .order("asc")
      .take(PAIRING_RATE_LIMIT.maxTotalPerWindow + 5);

    const failedAttempts = recentAttempts.filter((a) => !a.success);
    if (
      !liveOwnerCode &&
      (failedAttempts.length >= PAIRING_RATE_LIMIT.maxFailedPerWindow ||
        recentAttempts.length >= PAIRING_RATE_LIMIT.maxTotalPerWindow)
    ) {
      const oldestBlocking =
        failedAttempts.length >= PAIRING_RATE_LIMIT.maxFailedPerWindow
          ? failedAttempts[0]
          : recentAttempts[0];
      const retryAfterMs = oldestBlocking
        ? oldestBlocking.ts + PAIRING_RATE_LIMIT.windowMs - now
        : 60_000;
      return {
        ok: false as const,
        code: "RATE_LIMITED" as const,
        error: "Too many pairing attempts; wait before trying again.",
        retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)),
      };
    }

    let codeRowId: Id<"setupCodes"> | null = null;

    if (stored) {
      if (
        stored.usedAt === undefined &&
        (stored.expiresAt === undefined || now < stored.expiresAt)
      ) {
        codeRowId = stored._id;
      }
    } else {
      // Bootstrap: the deployment env code works exactly once (its hash is recorded on use).
      const envCode = env.OWNER_SETUP_CODE?.trim();
      if (envCode && envCode.length >= 12) {
        const envHash = await sha256Hex(envCode);
        if (constantTimeEqual(inputHash, envHash)) {
          codeRowId = await ctx.db.insert("setupCodes", {
            codeHash: inputHash,
            createdAt: now,
            origin: "bootstrap",
          });
        }
      } else if (!envCode) {
        const anyRow = await ctx.db.query("setupCodes").take(1);
        if (anyRow.length === 0) {
          return {
            ok: false as const,
            code: "SETUP_CODE_NOT_CONFIGURED" as const,
            error: "OWNER_SETUP_CODE is not configured on the server.",
          };
        }
      }
    }

    if (codeRowId === null) {
      await ctx.db.insert("pairingAttempts", {
        key: PAIRING_RATE_KEY,
        ts: now,
        success: false,
      });
      return {
        ok: false as const,
        code: "INVALID_SETUP_CODE" as const,
        error: "Invalid, used, or expired setup code.",
      };
    }

    await ctx.db.insert("pairingAttempts", {
      key: PAIRING_RATE_KEY,
      ts: now,
      success: true,
    });

    await ensureRoomAndParticipants(ctx);

    const sessionToken = generateRandomSessionToken();
    const tokenHash = await sha256Hex(sessionToken);
    const deviceId = await ctx.db.insert("devices", {
      name: parsed.data.deviceName,
      platform: parsed.data.platform,
      tokenHash,
      createdAt: now,
      lastSeenAt: now,
    });
    await ctx.db.patch("setupCodes", codeRowId, {
      usedAt: now,
      usedByDevice: deviceId,
    });

    return {
      ok: true as const,
      deviceId,
      sessionToken,
      name: parsed.data.deviceName,
      platform: parsed.data.platform,
    };
  },
});

export const sessionInfo = ownerQuery({
  args: {},
  returns: v.object({
    deviceId: v.id("devices"),
    name: v.string(),
    platform: devicePlatformValidator,
    createdAt: v.number(),
    lastSeenAt: v.number(),
  }),
  handler: async (ctx) => {
    const device = ctx.device;
    return {
      deviceId: device._id,
      name: device.name,
      platform: device.platform,
      createdAt: device.createdAt,
      lastSeenAt: await getDeviceLastSeenAt(ctx, device),
    };
  },
});

const deviceRowValidator = v.object({
  id: v.id("devices"),
  name: v.string(),
  platform: devicePlatformValidator,
  createdAt: v.number(),
  lastSeenAt: v.number(),
  revokedAt: v.union(v.number(), v.null()),
  isCurrent: v.boolean(),
});

/** Paginated list of EVERY pairing (revoked included), newest first. */
export const listDevices = ownerQuery({
  args: { paginationOpts: v.optional(paginationOptsValidator) },
  returns: v.object({
    devices: v.array(deviceRowValidator),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const requested = args.paginationOpts?.numItems;
    const numItems =
      requested !== undefined && Number.isFinite(requested)
        ? Math.min(Math.max(Math.floor(requested), 1), 100)
        : 50;
    const result = await ctx.db
      .query("devices")
      .order("desc")
      .paginate({
        numItems,
        cursor: args.paginationOpts?.cursor ?? null,
      });
    const devices = [];
    for (const row of result.page) {
      devices.push({
        id: row._id,
        name: row.name,
        platform: row.platform,
        createdAt: row.createdAt,
        lastSeenAt: await getDeviceLastSeenAt(ctx, row),
        revokedAt: row.revokedAt ?? null,
        isCurrent: row._id === ctx.device._id,
      });
    }
    return {
      devices,
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
  },
});

/**
 * Registers a fresh single-use setup code by HASH (plaintext is generated client-side by
 * `pnpm room:new-setup-code` and never transits the server). Older unused owner codes are retired.
 */
export const createSetupCode = ownerMutation({
  args: { codeHash: v.string() },
  returns: v.object({ expiresAt: v.number() }),
  handler: async (ctx, args) => {
    if (!/^[a-f0-9]{64}$/.test(args.codeHash)) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: "codeHash must be a lowercase SHA-256 hex digest",
      });
    }
    const now = Date.now();
    const existing = await ctx.db
      .query("setupCodes")
      .withIndex("by_codeHash", (q) => q.eq("codeHash", args.codeHash))
      .unique();
    if (existing) {
      throw new ConvexError({
        code: "CONFLICT",
        message: "Setup code already exists",
      });
    }
    const outstanding = await ctx.db.query("setupCodes").order("desc").take(50);
    for (const row of outstanding) {
      if (
        row.origin === "owner" &&
        row.usedAt === undefined &&
        (row.expiresAt === undefined || row.expiresAt > now)
      ) {
        await ctx.db.patch("setupCodes", row._id, { expiresAt: now });
      }
    }
    const expiresAt = now + PAIRING_RATE_LIMIT.setupCodeTtlMs;
    await ctx.db.insert("setupCodes", {
      codeHash: args.codeHash,
      createdAt: now,
      expiresAt,
      origin: "owner",
    });
    return { expiresAt };
  },
});

/**
 * One-off operator tool (`npx convex run auth:burnBootstrapSetupCode`): marks the current
 * env `OWNER_SETUP_CODE` as already used so an already-paired deployment cannot re-pair with it.
 */
export const burnBootstrapSetupCode = internalMutation({
  args: {},
  returns: v.object({ burned: v.boolean() }),
  handler: async (ctx) => {
    const envCode = env.OWNER_SETUP_CODE?.trim();
    if (!envCode) return { burned: false };
    const codeHash = await sha256Hex(envCode);
    const existing = await ctx.db
      .query("setupCodes")
      .withIndex("by_codeHash", (q) => q.eq("codeHash", codeHash))
      .unique();
    if (existing) return { burned: false };
    await ctx.db.insert("setupCodes", {
      codeHash,
      createdAt: Date.now(),
      usedAt: Date.now(),
      origin: "bootstrap",
    });
    return { burned: true };
  },
});

export const revokeDevice = ownerMutation({
  args: {
    deviceId: v.id("devices"),
  },
  returns: v.object({
    revoked: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const target = await ctx.db.get("devices", args.deviceId);
    if (!target) {
      throw new ConvexError({
        code: "NOT_FOUND",
        message: "Device not found",
      });
    }
    if (target.revokedAt !== undefined) {
      return { revoked: false };
    }
    await ctx.db.patch("devices", target._id, { revokedAt: Date.now() });
    // B11: a revoked device keeps no push subscription.
    await deleteDeviceSubscriptions(ctx, target._id);
    return { revoked: true };
  },
});
