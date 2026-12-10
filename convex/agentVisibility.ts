/**
 * Ownership: Whether an agent may see an artifact at all (`convex/agentVisibility.ts`). One rule
 * for every agent path (gateway tools, check_in, message links, Host): an artifact is hidden from
 * agents when the owner keeps it from them (`ownerOnly`, O2), when the card of its current version is a
 * message the owner hid, or (maps, boards, lists) when the slip it was started from is hidden (B9 review
 * S2: "hide" quarantines an attachment as well as its card). A hidden artifact answers exactly as
 * a missing one. Tasks TB3 review B1 adds the reader: a task's document is for its members only.
 */

import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";

async function messageHidden(ctx: QueryCtx, id: Id<"messages"> | undefined): Promise<boolean> {
  if (id === undefined) return false;
  const m = await ctx.db.get("messages", id);
  // B12: an origin slip that is the owner's aside quarantines the artifact the way a hidden one does.
  return m !== null && (m.hiddenAt !== undefined || m.aside !== undefined);
}

/** True when the card that carried this version is a message the owner hid. */
export async function versionCardHidden(ctx: QueryCtx, version: Doc<"artifactVersions">): Promise<boolean> {
  return await messageHidden(ctx, version.messageId);
}

/** At most three point reads: the origin slip, the current version row and its card. */
export async function artifactHiddenFromAgents(ctx: QueryCtx, art: Doc<"artifacts">): Promise<boolean> {
  if (art.ownerOnly === true) return true;
  if (await messageHidden(ctx, art.originMessageId)) return true;
  if (art.kind === "map" || art.kind === "board" || art.kind === "list") return false;
  const current = await ctx.db
    .query("artifactVersions")
    .withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", art._id).eq("n", art.currentVersion))
    .first();
  return current !== null && (await versionCardHidden(ctx, current));
}

/**
 * Review B1 (ruling 4): whether `reader` may see this artifact. One rule for every agent path:
 * not hidden from agents (above), and, when it was made in a task (`taskId`), only a member of that
 * task. Membership is S2's `taskMembers` row (a lookup of about 600 B, never the task doc). Host is
 * never a member, and a task with no row (missing, swept, or never started) fails closed. A task
 * document the reader may not see answers exactly as a missing one.
 */
export async function agentMaySeeArtifact(
  ctx: QueryCtx,
  art: Doc<"artifacts">,
  reader: string,
  /** A call that checks many artifacts passes one map, so each task is looked up once. */
  memberOf?: Map<string, boolean>,
): Promise<boolean> {
  if (await artifactHiddenFromAgents(ctx, art)) return false;
  if (art.taskId === undefined) return true;
  const taskId = art.taskId;
  const cached = memberOf?.get(taskId);
  if (cached !== undefined) return cached;
  const row = await ctx.db
    .query("taskMembers")
    .withIndex("by_taskId_and_participant", (q) => q.eq("taskId", taskId).eq("participant", reader))
    .first();
  memberOf?.set(taskId, row !== null);
  return row !== null;
}

/** The artifact if `reader` may see it, else null (a missing id and a hidden one look alike). */
export async function agentVisibleArtifact(
  ctx: QueryCtx,
  art: Doc<"artifacts"> | null,
  reader: string,
): Promise<Doc<"artifacts"> | null> {
  if (art === null) return null;
  return (await agentMaySeeArtifact(ctx, art, reader)) ? art : null;
}

/** Per-call cache: is this artifact id hidden from `reader`? A missing artifact is not "hidden". */
export function hiddenArtifactLookup(ctx: QueryCtx, reader: string) {
  const cache = new Map<string, boolean>();
  return async (id: Id<"artifacts">): Promise<boolean> => {
    const hit = cache.get(id);
    if (hit !== undefined) return hit;
    const art = await ctx.db.get("artifacts", id);
    const hidden = art !== null && !(await agentMaySeeArtifact(ctx, art, reader));
    cache.set(id, hidden);
    return hidden;
  };
}

/** Drops the artifact link from agent-served rows whose artifact `reader` may not see. */
export async function hideArtifactLinks<T extends { artifact_id: string | null; artifact_version: number | null }>(
  ctx: QueryCtx,
  rows: T[],
  reader: string,
): Promise<T[]> {
  const isHidden = hiddenArtifactLookup(ctx, reader);
  const out: T[] = [];
  for (const r of rows) {
    if (r.artifact_id !== null && (await isHidden(r.artifact_id as Id<"artifacts">))) {
      out.push({ ...r, artifact_id: null, artifact_version: null });
    } else {
      out.push(r);
    }
  }
  return out;
}
