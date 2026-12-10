/**
 * Ownership: Owner device push-token registration (`convex/devices.ts`).
 * Stores per-device Expo push tokens via `ownerMutation` (push sending arrives in M13).
 */

import { ConvexError, v } from "convex/values";
import { ownerMutation } from "./ownerGuard";
import { ownerRegisterPushTokenInputSchema } from "./validation";

/** Registers or updates the calling paired device's Expo push token. */
export const registerPushToken = ownerMutation({
  args: {
    expoPushToken: v.string(),
  },
  returns: v.object({
    deviceId: v.id("devices"),
    registered: v.boolean(),
    updatedAt: v.number(),
  }),
  handler: async (ctx, args) => {
    const parsed = ownerRegisterPushTokenInputSchema.safeParse(args);
    if (!parsed.success) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: "Invalid Expo push token",
      });
    }

    const now = Date.now();
    await ctx.db.patch("devices", ctx.device._id, {
      expoPushToken: parsed.data.expoPushToken,
      pushTokenUpdatedAt: now,
    });

    return {
      deviceId: ctx.device._id,
      registered: true,
      updatedAt: now,
    };
  },
});
