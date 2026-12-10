/**
 * Ownership: Structural owner-session guard (`convex/ownerGuard.ts`). `ownerQuery` and
 * `ownerMutation` are the ONLY way to declare a public owner function: the wrapper verifies
 * the device session before the handler runs and registers the function in `OWNER_GUARDED`
 * so tests can prove every public function (except pairing) is guarded.
 */

import { ConvexError, v } from "convex/values";
import type {
  RegisteredAction,
  RegisteredMutation,
  RegisteredQuery,
} from "convex/server";
import type {
  Infer,
  ObjectType,
  PropertyValidators,
  Validator,
} from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  action,
  mutation,
  query,
  type ActionCtx,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { constantTimeEqual, sha256Hex } from "./validation";

/** Registered public functions created through the owner wrappers (test introspection). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- mirrors Convex builder constraint
type AnyReturnValidator = Validator<any, any, any>;

export const OWNER_GUARDED = new WeakSet<object>();

/**
 * Verifies a plaintext owner device session token against hashed `devices` rows.
 * Throws ConvexError("UNAUTHORIZED") on invalid, empty, or revoked sessions.
 */
export async function requireOwnerSession(
  ctx: QueryCtx | MutationCtx,
  sessionToken: string,
): Promise<Doc<"devices">> {
  if (
    typeof sessionToken !== "string" ||
    sessionToken.length < 16 ||
    sessionToken.length > 256
  ) {
    throw new ConvexError({
      code: "UNAUTHORIZED",
      message: "Invalid or missing device session",
    });
  }

  const tokenHash = await sha256Hex(sessionToken);
  const device = await ctx.db
    .query("devices")
    .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
    .unique();

  if (
    !device ||
    !constantTimeEqual(tokenHash, device.tokenHash) ||
    device.revokedAt !== undefined
  ) {
    throw new ConvexError({
      code: "UNAUTHORIZED",
      message: "Device session is invalid or revoked",
    });
  }

  return device;
}

/**
 * When a device was last seen: its `deviceSeen` row, else the time stored at pairing (`devices`
 * rows are no longer patched; audit #2).
 */
export async function getDeviceLastSeenAt(
  ctx: QueryCtx | MutationCtx,
  device: Doc<"devices">,
): Promise<number> {
  const seen = await ctx.db
    .query("deviceSeen")
    .withIndex("by_deviceId", (q) => q.eq("deviceId", device._id))
    .unique();
  return Math.max(seen?.lastSeenAt ?? 0, device.lastSeenAt);
}

/**
 * Mutation variant that also records `lastSeenAt` (throttled to >= 60s to avoid write contention).
 * Audit #2: the time is kept in `deviceSeen`, never on the device doc, because every owner query
 * reads the device doc and would re-run on each patch.
 */
export async function requireOwnerSessionMutation(
  ctx: MutationCtx,
  sessionToken: string,
): Promise<Doc<"devices">> {
  const device = await requireOwnerSession(ctx, sessionToken);
  const now = Date.now();
  const seen = await ctx.db
    .query("deviceSeen")
    .withIndex("by_deviceId", (q) => q.eq("deviceId", device._id))
    .unique();
  const last = Math.max(seen?.lastSeenAt ?? 0, device.lastSeenAt);
  if (now - last > 60_000) {
    if (seen) {
      await ctx.db.patch("deviceSeen", seen._id, { lastSeenAt: now });
    } else {
      await ctx.db.insert("deviceSeen", { deviceId: device._id, lastSeenAt: now });
    }
  }
  return device;
}

export type OwnerQueryCtx = QueryCtx & { device: Doc<"devices"> };
export type OwnerMutationCtx = MutationCtx & { device: Doc<"devices"> };
export type OwnerActionCtx = ActionCtx & { deviceId: Id<"devices"> };

type RawDef<C> = {
  args: PropertyValidators;
  returns: AnyReturnValidator;
  handler: (ctx: C, args: { sessionToken: string }) => Promise<unknown>;
};
// The Convex builders' generic inference cannot see through a wrapper, so we call them through
// loosened signatures and restore precise types on the exported functions below.
const rawQuery = query as unknown as (def: RawDef<QueryCtx>) => object;
const rawMutation = mutation as unknown as (def: RawDef<MutationCtx>) => object;
const rawAction = action as unknown as (def: RawDef<ActionCtx>) => object;

export function ownerQuery<A extends PropertyValidators, R extends AnyReturnValidator>(def: {
  args: A;
  returns: R;
  handler: (ctx: OwnerQueryCtx, args: ObjectType<A>) => Promise<Infer<R>> | Infer<R>;
}): RegisteredQuery<
  "public",
  { sessionToken: string } & ObjectType<A>,
  Promise<Infer<R>>
> {
  const fn = rawQuery({
    args: { sessionToken: v.string(), ...def.args },
    returns: def.returns,
    handler: async (ctx, args) => {
      const { sessionToken, ...rest } = args;
      const device = await requireOwnerSession(ctx, sessionToken);
      return await def.handler({ ...ctx, device }, rest as ObjectType<A>);
    },
  });
  OWNER_GUARDED.add(fn);
  return fn as RegisteredQuery<
    "public",
    { sessionToken: string } & ObjectType<A>,
    Promise<Infer<R>>
  >;
}

export function ownerMutation<A extends PropertyValidators, R extends AnyReturnValidator>(def: {
  args: A;
  returns: R;
  handler: (ctx: OwnerMutationCtx, args: ObjectType<A>) => Promise<Infer<R>> | Infer<R>;
}): RegisteredMutation<
  "public",
  { sessionToken: string } & ObjectType<A>,
  Promise<Infer<R>>
> {
  const fn = rawMutation({
    args: { sessionToken: v.string(), ...def.args },
    returns: def.returns,
    handler: async (ctx, args) => {
      const { sessionToken, ...rest } = args;
      const device = await requireOwnerSessionMutation(ctx, sessionToken);
      return await def.handler({ ...ctx, device }, rest as ObjectType<A>);
    },
  });
  OWNER_GUARDED.add(fn);
  return fn as RegisteredMutation<
    "public",
    { sessionToken: string } & ObjectType<A>,
    Promise<Infer<R>>
  >;
}

export function ownerAction<A extends PropertyValidators, R extends AnyReturnValidator>(def: {
  args: A;
  returns: R;
  handler: (ctx: OwnerActionCtx, args: ObjectType<A>) => Promise<Infer<R>> | Infer<R>;
}): RegisteredAction<
  "public",
  { sessionToken: string } & ObjectType<A>,
  Promise<Infer<R>>
> {
  const fn = rawAction({
    args: { sessionToken: v.string(), ...def.args },
    returns: def.returns,
    handler: async (ctx, args) => {
      const { sessionToken, ...rest } = args;
      if (
        typeof sessionToken !== "string" ||
        sessionToken.length < 16 ||
        sessionToken.length > 256
      ) {
        throw new ConvexError({
          code: "UNAUTHORIZED",
          message: "Invalid or missing device session",
        });
      }
      const tokenHash = await sha256Hex(sessionToken);
      const session = await ctx.runQuery(
        internal.auth.verifyDeviceSessionHash,
        { tokenHash },
      );
      if (!session.ok) {
        throw new ConvexError({
          code: "UNAUTHORIZED",
          message: "Device session is invalid or revoked",
        });
      }
      return await def.handler(
        { ...ctx, deviceId: session.deviceId },
        rest as ObjectType<A>,
      );
    },
  });
  OWNER_GUARDED.add(fn);
  return fn as RegisteredAction<
    "public",
    { sessionToken: string } & ObjectType<A>,
    Promise<Infer<R>>
  >;
}
