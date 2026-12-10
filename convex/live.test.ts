/**
 * Ownership: B8 acceptance tests (`convex/live.test.ts`): live objects in Convex (create behind
 * `liveKindsEnabled`, owner batches, two devices converging, Loose re-attach and discard, Mark
 * seen, Restore never deleting a change row, ops compaction past 50 versions and the ops budget,
 * retried batches), `proposals.resolve` (hash-bound, per-item picks, one write credited to the
 * proposer), `playground.list` (by index, On the table, thumbnails, the key filter), lede and
 * card fields on document versions, `artifacts.saveThumb` and the signed thumbnail route, and
 * documents and files left untouched.
 */

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { commitLiveChange, liveRowToDoc, loadLiveTarget, runLiveBatch } from "./liveModel";
import { computeRoomStorageBytes } from "./storageAccounting";
import { liveScrubTo, sha256Hex, type LiveChange, type LiveOp, type ParticipantHandle } from "@parley/core";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");
const sources = (
  import.meta as unknown as {
    glob: (pattern: string, opts: { query: string; import: string; eager: true }) => Record<string, string>;
  }
).glob("./*.ts", { query: "?raw", import: "default", eager: true });

const TEST_CODE = "parley_b8_live_setup_code_000001";
const SECOND_CODE = "parley_b8_second_device_code_0001";
const MIN = 60_000;
const DAY = 86_400_000;

const _newTest = () => convexTest(schema, modules);
type T = ReturnType<typeof _newTest>;

async function setup(t: T) {
  const paired = await t.mutation(api.auth.pairDevice, { setupCode: TEST_CODE, deviceName: "B8 Mac", platform: "mac" });
  if (!paired.ok) throw new Error("Pairing failed");
  const session = paired.sessionToken;
  const main = await t.run(async (ctx) => (await ctx.db.query("rooms").collect()).find((r) => r.slug === "main"));
  return { session, mainId: main!._id };
}

async function secondDevice(t: T, session: string) {
  await t.mutation(api.auth.createSetupCode, { sessionToken: session, codeHash: await sha256Hex(SECOND_CODE) });
  const paired = await t.mutation(api.auth.pairDevice, { setupCode: SECOND_CODE, deviceName: "B8 iPhone", platform: "ios" });
  if (!paired.ok) throw new Error("Second pairing failed");
  return paired.sessionToken;
}

async function enable(t: T, session: string) {
  await t.mutation(api.live.setKindsEnabled, { sessionToken: session, enabled: true });
}

const add = (temp_id: string, parent_id: string | null, text: string, extra: Record<string, unknown> = {}) =>
  ({ op: "add", temp_id, parent_id, text, ...extra }) as const;

async function newMap(t: T, session: string, ops: ReturnType<typeof add>[] = [], roomId?: Id<"rooms">) {
  return await t.mutation(api.live.create, { sessionToken: session, kind: "map", title: "March trip", ops, ...(roomId ? { roomId } : {}) });
}

async function head(t: T, session: string, artifactId: Id<"artifacts">) {
  const got = await t.query(api.live.get, { sessionToken: session, artifactId });
  if (!got) throw new Error("live.get returned null");
  return got;
}

async function changeRows(t: T, artifactId: Id<"artifacts">) {
  return await t.run(async (ctx) =>
    await ctx.db
      .query("liveChanges")
      .withIndex("by_artifactId_and_version", (q) => q.eq("artifactId", artifactId))
      .collect(),
  );
}

/** Kept ops (B8 review S3: a side table read only by history, restore and compaction). */
async function opsRows(t: T, artifactId: Id<"artifacts">) {
  return await t.run(async (ctx) =>
    await ctx.db
      .query("liveChangeOps")
      .withIndex("by_artifactId_and_version", (q) => q.eq("artifactId", artifactId))
      .collect(),
  );
}

/** An agent batch through the same commit path B9's gateway will use (agent edits are B9). */
async function agentBatch(t: T, artifactId: Id<"artifacts">, actor: ParticipantHandle, ops: LiveOp[], baseVersion?: number) {
  return await t.run(async (ctx) => {
    const target = await loadLiveTarget(ctx, artifactId, { write: true });
    const doc = liveRowToDoc(target.row);
    const res = runLiveBatch({ doc, actor, ops, baseVersion: baseVersion ?? doc.version, removedIds: target.row.removedIds ?? [] });
    if (!res.change) return { version: doc.version, res };
    await commitLiveChange(ctx, { target, doc: res.doc, change: res.change, via: "mcp", now: Date.now(), ownerTouch: false, idMap: res.idMap });
    return { version: res.doc.version, res };
  });
}

describe("B8 live objects in Convex", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T15:00:00.000Z"));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
  });

  describe("liveKindsEnabled", () => {
    it("defaults off, and creating a live kind is refused while it is off", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      expect(await t.query(api.live.kindsEnabled, { sessionToken: session })).toEqual({ enabled: false });
      for (const kind of ["map", "board", "list"] as const) {
        await expect(t.mutation(api.live.create, { sessionToken: session, kind, title: "X" })).rejects.toThrow(/switched off/);
      }
      expect(await t.run(async (ctx) => (await ctx.db.query("liveDocs").collect()).length)).toBe(0);
      expect(await t.run(async (ctx) => (await ctx.db.query("artifacts").collect()).length)).toBe(0);
      await enable(t, session);
      expect(await t.query(api.live.kindsEnabled, { sessionToken: session })).toEqual({ enabled: true });
      const made = await newMap(t, session);
      expect(made.version).toBe(1);
      // Turning it off again refuses new objects; existing ones stay editable.
      await t.mutation(api.live.setKindsEnabled, { sessionToken: session, enabled: false });
      await expect(newMap(t, session)).rejects.toThrow(/switched off/);
      const edited = await t.mutation(api.live.edit, { sessionToken: session, artifactId: made.artifactId, baseVersion: 1, ops: [add("a", null, "Food")] });
      expect(edited.version).toBe(2);
    });

    it("needs the owner's session", async () => {
      const t = convexTest(schema, modules);
      await setup(t);
      const bad = "x".repeat(32);
      await expect(t.mutation(api.live.setKindsEnabled, { sessionToken: bad, enabled: true })).rejects.toThrow();
      await expect(t.query(api.playground.list, { sessionToken: bad })).rejects.toThrow();
    });
  });

  describe("create, read and edit", () => {
    it("creates a map, a board and a list as version 1 with the card fields and a thumbnail", async () => {
      const t = convexTest(schema, modules);
      const { session, mainId } = await setup(t);
      await enable(t, session);
      const map = await newMap(t, session, [add("a", null, "Food"), add("b", "a", "Tapas", { author: "dots" })]);
      expect(map.idMap).toEqual([
        { tempId: "a", id: "1.0" },
        { tempId: "b", id: "1.1" },
      ]);
      const got = await head(t, session, map.artifactId);
      expect(got.artifact).toMatchObject({ kind: "map", title: "March trip", roomId: mainId, currentVersion: 1, lastChangeBy: "owner" });
      expect(got.artifact.contributors.sort()).toEqual(["dots", "owner"]);
      expect(got.doc.nodes.find((n) => n.id === "1.1")).toMatchObject({ author: "dots", via: "owner" });
      expect(got.changes).toEqual([expect.objectContaining({ version: 1, author: "owner", summary: "You started this map with 2.", hasOps: true })]);
      const art = await t.run(async (ctx) => await ctx.db.get("artifacts", map.artifactId));
      expect(art!.liveShape!.nodes.map((n) => n.text)).toEqual(["Food", "Tapas"]);
      expect(art!.lastChangeAt).toBeDefined();

      const board = await t.mutation(api.live.create, {
        sessionToken: session,
        kind: "board",
        title: "Move",
        ops: [add("c", null, "To do"), add("k", "c", "Call the bank")],
      });
      expect((await head(t, session, board.artifactId)).doc.nodes).toHaveLength(2);
      const list = await t.mutation(api.live.create, { sessionToken: session, kind: "list", title: "Pack" });
      expect((await head(t, session, list.artifactId)).changes[0]!.summary).toBe("You started this list.");
    });

    it("refuses bad titles, a foreign origin message, and more than 60 live objects", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      await enable(t, session);
      await expect(t.mutation(api.live.create, { sessionToken: session, kind: "map", title: "  " })).rejects.toThrow(/title/);
      await expect(t.mutation(api.live.create, { sessionToken: session, kind: "map", title: "a‮b" })).rejects.toThrow(/title/);
      const other = await t.mutation(api.rooms.create, { sessionToken: session, name: "Health", members: ["duet"] });
      const sent = await t.mutation(api.messages.send, { sessionToken: session, roomId: other.id, text: "hello", clientId: "b8-o" });
      await expect(
        t.mutation(api.live.create, { sessionToken: session, kind: "map", title: "X", originMessageId: sent.messageId }),
      ).rejects.toThrow(/Origin message/);
      // 59 more (rows only: the cap counts artifacts by the kind index, never liveDocs) plus one made above.
      await newMap(t, session);
      const mainId = (await t.run(async (ctx) => (await ctx.db.query("rooms").collect()).find((r) => r.slug === "main")))!._id;
      await t.run(async (ctx) => {
        for (let i = 0; i < 59; i += 1) {
          await ctx.db.insert("artifacts", { roomId: mainId, author: "owner", title: `L${i}`, kind: "list", currentVersion: 1, createdAt: 1, updatedAt: 1 });
        }
      });
      await expect(newMap(t, session)).rejects.toThrow(/At most 60/);
      // Objects in an archived room do not count.
      const archivedRoom = await t.mutation(api.rooms.create, { sessionToken: session, name: "Old", members: ["duet"] });
      await t.run(async (ctx) => {
        const lists = (await ctx.db.query("artifacts").collect()).filter((a) => a.kind === "list").slice(0, 5);
        for (const a of lists) await ctx.db.patch("artifacts", a._id, { roomId: archivedRoom.id });
      });
      await t.mutation(api.rooms.archive, { sessionToken: session, roomId: archivedRoom.id });
      expect((await newMap(t, session)).version).toBe(1);
    });

    it("refuses a base version ahead of the head and edits on documents", async () => {
      const t = convexTest(schema, modules);
      const { session, mainId } = await setup(t);
      await enable(t, session);
      const map = await newMap(t, session);
      await expect(
        t.mutation(api.live.edit, { sessionToken: session, artifactId: map.artifactId, baseVersion: 9, ops: [add("a", null, "Food")] }),
      ).rejects.toThrow(/baseVersion/);
      const docId = await t.run(async (ctx) =>
        ctx.db.insert("artifacts", { roomId: mainId, author: "muse", title: "Plan", kind: "markdown", currentVersion: 1, createdAt: 1, updatedAt: 1 }),
      );
      await expect(
        t.mutation(api.live.edit, { sessionToken: session, artifactId: docId, baseVersion: 1, ops: [add("a", null, "Food")] }),
      ).rejects.toThrow(/not a map, board or list/);
      expect(await t.query(api.live.get, { sessionToken: session, artifactId: docId })).toBeNull();
    });

    it("a made-up parent id is refused, an id that existed goes to Loose", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      await enable(t, session);
      const map = await newMap(t, session, [add("a", null, "Food")]);
      await t.mutation(api.live.edit, { sessionToken: session, artifactId: map.artifactId, baseVersion: 1, ops: [{ op: "remove", id: "1.0" }] });
      const res = await agentBatch(t, map.artifactId, "muse", [add("x", "made-up", "Nope"), add("y", "1.0", "Tapas")], 1);
      expect(res.res.results.map((r) => [r.route, r.code ?? null, r.loose ?? false])).toEqual([
        ["refused", "UNKNOWN_PARENT", false],
        ["direct", null, true],
      ]);
    });
  });

  describe("two devices editing the same map converge", () => {
    it("batches made against the same version both land, rebased on the head, and both devices read one head", async () => {
      const t = convexTest(schema, modules);
      const { session: mac } = await setup(t);
      const phone = await secondDevice(t, mac);
      await enable(t, mac);
      const map = await newMap(t, mac, [add("food", null, "Food"), add("costs", null, "Costs")]);
      const food = map.idMap.find((m) => m.tempId === "food")!.id;
      const costs = map.idMap.find((m) => m.tempId === "costs")!.id;
      // Both start from version 1.
      const a = await t.mutation(api.live.edit, { sessionToken: mac, artifactId: map.artifactId, baseVersion: 1, ops: [add("t", food, "Tapas")] });
      const b = await t.mutation(api.live.edit, {
        sessionToken: phone,
        artifactId: map.artifactId,
        baseVersion: 1,
        ops: [{ op: "edit", id: costs, text: "Money" }, add("h", costs, "Hotel")],
      });
      expect([a.version, b.version]).toEqual([2, 3]);
      const fromMac = await head(t, mac, map.artifactId);
      const fromPhone = await head(t, phone, map.artifactId);
      expect(fromPhone.doc).toEqual(fromMac.doc);
      expect(fromMac.doc.nodes.map((n) => n.text).sort()).toEqual(["Food", "Hotel", "Money", "Tapas"]);
      // A conflicting pair: the phone removes Food while the Mac, still on version 3, adds under it.
      await t.mutation(api.live.edit, { sessionToken: phone, artifactId: map.artifactId, baseVersion: 3, ops: [{ op: "remove", id: food }] });
      const late = await t.mutation(api.live.edit, { sessionToken: mac, artifactId: map.artifactId, baseVersion: 3, ops: [add("f", food, "Fish")] });
      expect(late.loose).toHaveLength(1);
      const after = await head(t, phone, map.artifactId);
      expect(after.doc).toEqual((await head(t, mac, map.artifactId)).doc);
      expect(after.doc.loose.map((l) => l.nodeId)).toEqual(late.loose);
      // Replaying the history gives the same head from both devices' point of view.
      const hist = await t.query(api.live.history, { sessionToken: phone, artifactId: map.artifactId });
      const changes = hist.changes.map((c) => JSON.parse(c.ops!) as LiveChange);
      const v1 = liveScrubTo({ kind: "map", ...after.doc }, changes, 1)!;
      expect(v1.nodes.map((n) => n.text).sort()).toEqual(["Costs", "Food"]);
    });

    it("a retried owner batch (same clientId) applies once and returns the same ids", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      await enable(t, session);
      const map = await newMap(t, session);
      const args = { sessionToken: session, artifactId: map.artifactId, baseVersion: 1, ops: [add("a", null, "Food")], clientId: "outbox-1" };
      const first = await t.mutation(api.live.edit, args);
      const again = await t.mutation(api.live.edit, args);
      expect(again.version).toBe(first.version);
      expect(again.idMap).toEqual(first.idMap);
      expect((await head(t, session, map.artifactId)).doc.nodes).toHaveLength(1);
      const created = await t.mutation(api.live.create, { sessionToken: session, kind: "list", title: "Pack", clientId: "outbox-2" });
      const createdAgain = await t.mutation(api.live.create, { sessionToken: session, kind: "list", title: "Pack", clientId: "outbox-2" });
      expect(createdAgain.artifactId).toBe(created.artifactId);
      // B8 review N2: a replay says the object was changed (by the first call).
      expect(again.changed).toBe(true);
      expect(createdAgain.changed).toBe(true);
    });

    it("retried reattach, discardLoose and restore (same clientId) return the first result (B8 review S2)", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      await enable(t, session);
      const map = await newMap(t, session, [add("food", null, "Food"), add("costs", null, "Costs")]);
      const artifactId = map.artifactId;
      await t.mutation(api.live.edit, { sessionToken: session, artifactId, baseVersion: 1, ops: [{ op: "remove", id: "1.0" }] });
      await agentBatch(t, artifactId, "muse", [add("x", "1.0", "Tapas"), add("y", "1.0", "Port")], 1);
      const [x, y] = (await head(t, session, artifactId)).doc.loose.map((l) => l.nodeId);

      const reArgs = { sessionToken: session, artifactId, nodeIds: [x!], parentId: "1.1", clientId: "re-1" };
      const re = await t.mutation(api.live.reattach, reArgs);
      const reAgain = await t.mutation(api.live.reattach, reArgs);
      expect(reAgain).toMatchObject({ version: re.version, changed: true, summary: re.summary });

      const dArgs = { sessionToken: session, artifactId, nodeIds: [y!], clientId: "d-1" };
      const d = await t.mutation(api.live.discardLoose, dArgs);
      const dAgain = await t.mutation(api.live.discardLoose, dArgs);
      expect(dAgain).toMatchObject({ version: d.version, changed: true, summary: d.summary });

      const rArgs = { sessionToken: session, artifactId, version: 2, clientId: "r-1" };
      const r = await t.mutation(api.live.restore, rArgs);
      const rAgain = await t.mutation(api.live.restore, rArgs);
      expect(rAgain).toEqual(r);
      expect((await head(t, session, artifactId)).doc.version).toBe(r.version);
      expect(await changeRows(t, artifactId)).toHaveLength(r.version);
    });
  });

  describe("rings, Loose, Needs you and the turn gate's owner touch", () => {
    it("an agent's adds ring; Mark seen clears rings but never Loose; re-attach and discard are versions", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      await enable(t, session);
      const map = await newMap(t, session, [add("food", null, "Food"), add("costs", null, "Costs")]);
      const [food, costs] = ["1.0", "1.1"];
      const touch0 = await t.run(async (ctx) => (await ctx.db.query("liveDocs").first())!.lastOwnerTouchAt);
      vi.advanceTimersByTime(MIN);
      await t.mutation(api.live.edit, { sessionToken: session, artifactId: map.artifactId, baseVersion: 1, ops: [{ op: "remove", id: food }] });
      const touch1 = await t.run(async (ctx) => (await ctx.db.query("liveDocs").first())!.lastOwnerTouchAt);
      expect(touch1).toBeGreaterThan(touch0);
      vi.advanceTimersByTime(MIN);
      // Muse, still on version 1, adds two under Food (gone) and one under Costs.
      await agentBatch(t, map.artifactId, "muse", [add("x", food, "Tapas"), add("y", "x", "Bar Alfama"), add("z", costs, "Hotel")], 1);
      let got = await head(t, session, map.artifactId);
      expect(got.doc.unseen).toHaveLength(3);
      expect(got.doc.loose).toHaveLength(1);
      expect(got.looseSentences).toEqual(["Muse added 1 under a branch you removed."]);
      expect(got.changes.at(-1)!.summary).toMatch(/^Muse added 3/);
      // Agent batches are not an owner touch.
      expect(await t.run(async (ctx) => (await ctx.db.query("liveDocs").first())!.lastOwnerTouchAt)).toBe(touch1);
      // Needs you lists the Loose object.
      const needs = await t.query(api.needs.list, { sessionToken: session });
      expect(needs.some((r) => r.kind === "loose")).toBe(true);

      // Selecting one node clears that ring only and is not a touch.
      await t.mutation(api.live.markSeen, { sessionToken: session, artifactId: map.artifactId, nodeIds: ["3.2"] });
      expect((await head(t, session, map.artifactId)).doc.unseen).toHaveLength(2);
      expect(await t.run(async (ctx) => (await ctx.db.query("liveDocs").first())!.lastOwnerTouchAt)).toBe(touch1);
      vi.advanceTimersByTime(MIN);
      expect(await t.mutation(api.live.markSeen, { sessionToken: session, artifactId: map.artifactId })).toEqual({ unseen: 0 });
      got = await head(t, session, map.artifactId);
      expect(got.doc.loose).toHaveLength(1);
      expect(got.artifact.currentVersion).toBe(3);
      expect(await t.run(async (ctx) => (await ctx.db.query("liveDocs").first())!.lastOwnerTouchAt)).toBeGreaterThan(touch1);

      // Re-attach under Costs: a version in the owner's name.
      const loose = got.doc.loose[0]!.nodeId;
      const re = await t.mutation(api.live.reattach, { sessionToken: session, artifactId: map.artifactId, nodeIds: [loose], parentId: costs });
      expect(re.summary).toBe("You re-attached Muse's 1 under Costs.");
      got = await head(t, session, map.artifactId);
      expect(got.doc.loose).toHaveLength(0);
      expect((await t.query(api.needs.list, { sessionToken: session })).some((r) => r.kind === "loose")).toBe(false);
      await expect(
        t.mutation(api.live.reattach, { sessionToken: session, artifactId: map.artifactId, nodeIds: [loose], parentId: null }),
      ).rejects.toThrow(/Loose tray/);

      // Discard: another loose add, then discard all.
      await t.mutation(api.live.edit, { sessionToken: session, artifactId: map.artifactId, baseVersion: 4, ops: [{ op: "remove", id: costs }] });
      await agentBatch(t, map.artifactId, "duet", [add("q", costs, "Late")], 4);
      const before = await head(t, session, map.artifactId);
      expect(before.doc.loose).toHaveLength(1);
      const d = await t.mutation(api.live.discardLoose, { sessionToken: session, artifactId: map.artifactId });
      expect(d.summary).toBe("You discarded 1 loose.");
      expect((await head(t, session, map.artifactId)).doc.loose).toHaveLength(0);
      expect(await t.run(async (ctx) => (await ctx.db.query("liveDocs").first())!.hasLoose)).toBe(false);
    });
  });

  describe("Restore and the change log", () => {
    it("restore writes a new version equal to the past one and never deletes a change row", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      await enable(t, session);
      const map = await newMap(t, session, [add("a", null, "Food")]);
      for (let i = 0; i < 4; i += 1) {
        await t.mutation(api.live.edit, { sessionToken: session, artifactId: map.artifactId, baseVersion: 1 + i, ops: [add(`n${i}`, "1.0", `Item ${i}`)] });
      }
      const v5 = await head(t, session, map.artifactId);
      expect(v5.doc.version).toBe(5);
      const rowsBefore = await changeRows(t, map.artifactId);
      const opsBefore = await opsRows(t, map.artifactId);
      const r = await t.mutation(api.live.restore, { sessionToken: session, artifactId: map.artifactId, version: 2 });
      expect(r).toMatchObject({ version: 6, restoredFrom: 2, summary: "You restored version 2." });
      const v6 = await head(t, session, map.artifactId);
      expect(v6.doc.nodes.map((n) => n.text).sort()).toEqual(["Food", "Item 0"]);
      const rowsAfter = await changeRows(t, map.artifactId);
      expect(rowsAfter).toHaveLength(rowsBefore.length + 1);
      for (const row of rowsBefore) expect(rowsAfter.find((x) => x._id === row._id)).toMatchObject({ version: row.version, summary: row.summary, hasOps: true });
      const opsAfter = await opsRows(t, map.artifactId);
      for (const k of opsBefore) expect(opsAfter.find((x) => x._id === k._id)).toMatchObject({ version: k.version, ops: k.ops });
      // B8 review S3: the change log rows carry no ops; live.get never reads a kept blob.
      expect(rowsAfter.every((x) => x.ops === undefined)).toBe(true);
      // Undo the restore: restore version 5, which is again a new version.
      await t.mutation(api.live.restore, { sessionToken: session, artifactId: map.artifactId, version: 5 });
      const v7 = await head(t, session, map.artifactId);
      expect(v7.doc.nodes.map((n) => n.text).sort()).toEqual(v5.doc.nodes.map((n) => n.text).sort());
      expect(await changeRows(t, map.artifactId)).toHaveLength(rowsBefore.length + 2);
      await expect(t.mutation(api.live.restore, { sessionToken: session, artifactId: map.artifactId, version: 7 })).rejects.toThrow(/can be restored/);
    });

    it("past 50 versions older rows keep only their sentence; the scrubber and restore stop there", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      await enable(t, session);
      const map = await newMap(t, session, [add("a", null, "Root")]);
      for (let v = 1; v < 60; v += 1) {
        await t.mutation(api.live.edit, { sessionToken: session, artifactId: map.artifactId, baseVersion: v, ops: [{ op: "edit", id: "1.0", text: `Root ${v}` }] });
      }
      const rows = await changeRows(t, map.artifactId);
      expect(rows).toHaveLength(60);
      expect(rows.filter((r) => r.hasOps === false).map((r) => r.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      expect((await opsRows(t, map.artifactId)).map((r) => r.version)).toEqual(Array.from({ length: 50 }, (_, i) => i + 11));
      // B8 review N1: a compacted row drops its temp-id map with its ops.
      expect(rows.filter((r) => r.hasOps === false).every((r) => r.idMap === undefined)).toBe(true);
      expect(rows.find((r) => r.version === 1)).toBeDefined();
      expect(rows.every((r) => r.summary.length > 0)).toBe(true);
      const got = await head(t, session, map.artifactId);
      expect(got.oldestScrubVersion).toBe(10);
      expect(got.changes).toHaveLength(50);
      await expect(t.mutation(api.live.restore, { sessionToken: session, artifactId: map.artifactId, version: 9 })).rejects.toThrow(/can be restored/);
      const r = await t.mutation(api.live.restore, { sessionToken: session, artifactId: map.artifactId, version: 10 });
      expect(r.version).toBe(61);
      expect((await head(t, session, map.artifactId)).doc.nodes[0]!.text).toBe("Root 9");
      // History pages past the window, sentence only.
      // The restore (version 61) moved the window to 12..61.
      const page = await t.query(api.live.history, { sessionToken: session, artifactId: map.artifactId, beforeVersion: 13, limit: 5 });
      expect(page.oldestScrubVersion).toBe(11);
      expect(page.changes.map((c) => [c.version, c.ops === null])).toEqual([
        [12, false],
        [11, true],
        [10, true],
        [9, true],
        [8, true],
      ]);
    });

    it("big changes are kept whole within the 1 MB per-object ops budget", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      await enable(t, session);
      const ops = Array.from({ length: 300 }, (_, i) =>
        add(`t${i}`, i < 5 ? (i === 0 ? null : `t${i - 1}`) : `t${i % 4}`, "x".repeat(80), { note: "n".repeat(280) }),
      );
      const map = await newMap(t, session, ops);
      expect((await head(t, session, map.artifactId)).doc.nodes).toHaveLength(300);
      // Remove everything and restore it, several times: each change is ~0.15 to 0.3 MB.
      let v = 1;
      for (let i = 0; i < 4; i += 1) {
        await t.mutation(api.live.edit, { sessionToken: session, artifactId: map.artifactId, baseVersion: v, ops: [{ op: "remove", id: "1.0" }] });
        v += 1;
        await t.mutation(api.live.restore, { sessionToken: session, artifactId: map.artifactId, version: v - 1 });
        v += 1;
      }
      const rows = await changeRows(t, map.artifactId);
      expect(rows).toHaveLength(9);
      const kept = await opsRows(t, map.artifactId);
      expect(rows.filter((r) => r.hasOps).map((r) => r.version)).toEqual(kept.map((r) => r.version));
      const bytes = kept.reduce((s, r) => s + r.opsBytes, 0);
      expect(bytes).toBeLessThanOrEqual(1_000_000);
      expect(kept.length).toBeGreaterThanOrEqual(3);
      // The kept rows are the newest, contiguous up to the head, and the floor says where they start.
      const floor = (await head(t, session, map.artifactId)).oldestScrubVersion + 1;
      expect(kept.map((r) => r.version)).toEqual(rows.filter((r) => r.version >= floor).map((r) => r.version));
      const live = await t.run(async (ctx) => (await ctx.db.query("liveDocs").first())!);
      expect(live.opsBytes).toBe(bytes);
      // Undo of the last change still works: restoring the version before it brings that state back.
      const beforeLast = await t.query(api.live.history, { sessionToken: session, artifactId: map.artifactId, limit: 1 });
      expect(beforeLast.changes[0]!.ops).not.toBeNull();
      const prior = liveScrubTo({ kind: "map", ...(await head(t, session, map.artifactId)).doc }, [JSON.parse(beforeLast.changes[0]!.ops!) as LiveChange], v - 1)!;
      const undone = await t.mutation(api.live.restore, { sessionToken: session, artifactId: map.artifactId, version: v - 1 });
      expect(undone.version).toBe(v + 1);
      const after = (await head(t, session, map.artifactId)).doc;
      expect(after.nodes.map((n) => [n.id, n.text]).sort()).toEqual(prior.nodes.map((n) => [n.id, n.text]).sort());
      expect(after.nodes).toHaveLength(0);
    });
  });

  describe("proposals.resolve (D2 ruling 1)", () => {
    async function seedProposal(t: T, artifactId: Id<"artifacts">, roomId: Id<"rooms">, ops: unknown[], extra: Record<string, unknown> = {}) {
      const json = JSON.stringify(ops);
      const contentHash = await sha256Hex(json);
      const id = await t.run(async (ctx) =>
        ctx.db.insert("proposals", {
          artifactId,
          roomId,
          author: "instinct",
          baseVersion: 1,
          kind: "ops",
          ops: json,
          contentHash,
          status: "open",
          createdAt: Date.now(),
          expiresAt: Date.now() + 14 * DAY,
          ...extra,
        }),
      );
      return { id, contentHash };
    }

    it("accepts picked items in one write credited to the proposer, refuses a wrong hash, and rejects", async () => {
      const t = convexTest(schema, modules);
      const { session, mainId } = await setup(t);
      await enable(t, session);
      const map = await newMap(t, session, [add("a", null, "Food"), add("b", null, "Costs")]);
      const ops = [
        { op: "edit", id: "1.0", text: "Food and drink" },
        { op: "add", temp_id: "x", parent_id: "1.1", text: "Hotel" },
        { op: "remove", id: "1.1" },
      ];
      const p = await seedProposal(t, map.artifactId, mainId, ops);
      // Keep from agents does not withdraw an open proposal (D2 ruling 2).
      await t.run(async (ctx) => ctx.db.patch("artifacts", map.artifactId, { ownerOnly: true }));
      expect((await head(t, session, map.artifactId)).proposals).toHaveLength(1);
      await expect(
        t.mutation(api.proposals.resolve, { sessionToken: session, proposalId: p.id, contentHash: "0".repeat(64), decision: "accept" }),
      ).rejects.toThrow(/not the proposal you were shown/);
      await expect(
        t.mutation(api.proposals.resolve, { sessionToken: session, proposalId: p.id, contentHash: p.contentHash, decision: "accept", items: [0, 0] }),
      ).rejects.toThrow(/distinct/);
      const res = await t.mutation(api.proposals.resolve, { sessionToken: session, proposalId: p.id, contentHash: p.contentHash, decision: "accept", items: [0, 1] });
      expect(res).toMatchObject({ status: "partly", version: 2, acceptedItems: [0, 1] });
      expect(res.summary).toMatch(/^Instinct .*, accepted by you\.$/);
      const got = await head(t, session, map.artifactId);
      expect(got.doc.nodes.map((n) => n.text).sort()).toEqual(["Costs", "Food and drink", "Hotel"]);
      expect(got.doc.nodes.find((n) => n.text === "Hotel")!.author).toBe("instinct");
      // Authorship of a reworded node stays with its author.
      expect(got.doc.nodes.find((n) => n.text === "Food and drink")).toMatchObject({ author: "owner", editedBy: "instinct" });
      expect(got.changes.at(-1)).toMatchObject({ version: 2, author: "instinct", acceptedBy: "owner" });
      expect(got.doc.unseen).toEqual([]);
      expect(got.proposals).toHaveLength(0);
      const stored = await t.run(async (ctx) => ctx.db.get("proposals", p.id));
      expect(stored).toMatchObject({ status: "partly", acceptedItems: [0, 1] });
      expect(stored!.resolvedAt).toBeDefined();
      await expect(
        t.mutation(api.proposals.resolve, { sessionToken: session, proposalId: p.id, contentHash: p.contentHash, decision: "accept" }),
      ).rejects.toThrow(/already partly/);

      // Reject: no version; an empty pick is a reject too.
      const q = await seedProposal(t, map.artifactId, mainId, [{ op: "edit", id: "1.1", text: "Money" }]);
      const rej = await t.mutation(api.proposals.resolve, { sessionToken: session, proposalId: q.id, contentHash: q.contentHash, decision: "accept", items: [] });
      expect(rej).toMatchObject({ status: "rejected", version: null });
      expect((await head(t, session, map.artifactId)).doc.version).toBe(2);
    });

    it("all items: accepted; nothing still applies: stale; past expiry: expired; content proposals wait for B10", async () => {
      const t = convexTest(schema, modules);
      const { session, mainId } = await setup(t);
      await enable(t, session);
      const map = await newMap(t, session, [add("a", null, "Food")]);
      const all = await seedProposal(t, map.artifactId, mainId, [{ op: "add", temp_id: "x", parent_id: "1.0", text: "Tapas" }]);
      expect(
        await t.mutation(api.proposals.resolve, { sessionToken: session, proposalId: all.id, contentHash: all.contentHash, decision: "accept" }),
      ).toMatchObject({ status: "accepted", version: 2, acceptedItems: [0] });
      const gone = await seedProposal(t, map.artifactId, mainId, [{ op: "edit", id: "1.0", text: "Drinks" }]);
      await t.mutation(api.live.edit, { sessionToken: session, artifactId: map.artifactId, baseVersion: 2, ops: [{ op: "remove", id: "1.0" }] });
      expect(
        await t.mutation(api.proposals.resolve, { sessionToken: session, proposalId: gone.id, contentHash: gone.contentHash, decision: "accept" }),
      ).toMatchObject({ status: "stale", version: null });
      const old = await seedProposal(t, map.artifactId, mainId, [{ op: "add", temp_id: "y", parent_id: null, text: "Late" }], { expiresAt: Date.now() - 1 });
      expect(
        await t.mutation(api.proposals.resolve, { sessionToken: session, proposalId: old.id, contentHash: old.contentHash, decision: "accept" }),
      ).toMatchObject({ status: "expired", version: null });
      const content = await seedProposal(t, map.artifactId, mainId, [], { kind: "content", ops: undefined });
      await expect(
        t.mutation(api.proposals.resolve, { sessionToken: session, proposalId: content.id, contentHash: content.contentHash, decision: "accept" }),
      ).rejects.toThrow(/does not support content proposals/);
    });
  });

  describe("playground.list", () => {
    it("pages across rooms by index, puts others' changes on the table, and carries thumbnails", async () => {
      const t = convexTest(schema, modules);
      const { session, mainId } = await setup(t);
      await enable(t, session);
      const health = await t.mutation(api.rooms.create, { sessionToken: session, name: "Health", members: ["muse"] });
      // A document from before B8 (no lastChangeAt) never reaches the table.
      await t.run(async (ctx) =>
        ctx.db.insert("artifacts", { roomId: mainId, author: "muse", title: "Old plan", kind: "markdown", currentVersion: 1, createdAt: 1, updatedAt: 1 }),
      );
      const made: Id<"artifacts">[] = [];
      for (let i = 0; i < 5; i += 1) {
        vi.advanceTimersByTime(MIN);
        made.push((await newMap(t, session, [add("a", null, `Root ${i}`)], i % 2 ? health.id : undefined)).artifactId);
      }
      // Nothing changed by anyone else: no table.
      let first = await t.query(api.playground.list, { sessionToken: session, limit: 4 });
      expect(first.table).toEqual([]);
      expect(first.page).toHaveLength(4);
      expect(first.isDone).toBe(false);
      const rest = await t.query(api.playground.list, { sessionToken: session, limit: 4, cursor: first.continueCursor });
      expect(rest.table).toEqual([]);
      expect([...first.page, ...rest.page].map((i) => i.title)).toEqual(["March trip", "March trip", "March trip", "March trip", "March trip", "Old plan"]);
      expect(new Set([...first.page, ...rest.page].map((i) => i.roomName))).toEqual(new Set(["Parley", "Health"]));

      // Muse changes four of them: the newest three are on the table, the fourth stays on the shelf.
      for (const id of made.slice(0, 4)) {
        vi.advanceTimersByTime(MIN);
        await agentBatch(t, id, "muse", [add("m", "1.0", "Muse's idea")]);
      }
      first = await t.query(api.playground.list, { sessionToken: session });
      expect(first.table.map((i) => i.id)).toEqual([made[3], made[2], made[1]]);
      expect(first.table[0]).toMatchObject({ changedSinceSeen: true, lastChangeBy: "muse", lastChangeSummary: "Muse added 1 under Root 3." });
      expect(first.table[0]!.sinceSeen).toEqual([{ author: "muse", added: 1, moved: 0, changed: 0, removed: 0, versions: 0 }]);
      expect(first.table[0]!.thumb.live!.nodes.map((n) => [n.text, n.unseen])).toEqual([["Root 3", false], ["Muse's idea", true]]);
      expect(first.page.map((i) => i.id)).not.toContain(made[3]);
      expect(first.page.find((i) => i.id === made[0])!.changedSinceSeen).toBe(true);
      // Opening one takes it off the table; the owner's own edit does too.
      await t.mutation(api.playground.markOpened, { sessionToken: session, artifactId: made[3]! });
      await t.mutation(api.live.edit, { sessionToken: session, artifactId: made[2]!, baseVersion: 2, ops: [add("o", null, "Mine")] });
      first = await t.query(api.playground.list, { sessionToken: session });
      expect(first.table.map((i) => i.id)).toEqual([made[1], made[0]]);
      // Key filter: contributors, not only authors.
      const muse = await t.query(api.playground.list, { sessionToken: session, agent: "muse" });
      const museItems = [...muse.table, ...muse.page];
      expect(museItems.filter((i) => i.kind === "map").map((i) => i.id).sort()).toEqual([...made.slice(0, 4)].sort());
      // A document from before B8 has no contributors list: its author stands in.
      expect(museItems.filter((i) => i.kind !== "map").map((i) => i.title)).toEqual(["Old plan"]);
      // Kind and room filters.
      const maps = await t.query(api.playground.list, { sessionToken: session, kind: "map", limit: 50 });
      expect(maps.table.length + maps.page.length).toBe(5);
      const inHealth = await t.query(api.playground.list, { sessionToken: session, roomId: health.id });
      expect(inHealth.table.length + inHealth.page.length).toBe(2);
    });

    it("an open proposal alone does not put an object on the table (D2 ruling 3); it shows as a count", async () => {
      const t = convexTest(schema, modules);
      const { session, mainId } = await setup(t);
      await enable(t, session);
      const map = await newMap(t, session, [add("a", null, "Food")]);
      await t.run(async (ctx) =>
        ctx.db.insert("proposals", {
          artifactId: map.artifactId,
          roomId: mainId,
          author: "muse",
          baseVersion: 1,
          kind: "ops",
          ops: "[]",
          contentHash: "h",
          status: "open",
          createdAt: Date.now(),
          expiresAt: Date.now() + DAY,
        }),
      );
      const res = await t.query(api.playground.list, { sessionToken: session });
      expect(res.table).toEqual([]);
      expect(res.page[0]).toMatchObject({ openProposals: 1, changedSinceSeen: false });
    });

    it("reads by index with no scan and never reads liveDocs or file content", () => {
      const src = sources["./playground.ts"]!;
      expect(src).not.toMatch(/\.collect\(/);
      expect(src).not.toMatch(/\.filter\(\s*\(?q/);
      expect(src).not.toMatch(/"liveDocs"/);
      expect(src).not.toMatch(/storage\.get|getContent/);
      const queries = src.match(/ctx\.db\s*\.query\("[a-zA-Z]+"\)\s*\.[a-zA-Z]+/g) ?? [];
      expect(queries.length).toBeGreaterThan(0);
      for (const q of queries) expect(q).toMatch(/\.withIndex$/);
    });
  });

  describe("documents and files", () => {
    it("an agent's document version writes its lede and card fields and lands on the table; documents are otherwise untouched", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      const token = (await t.mutation(api.admin.createAgentToken, { sessionToken: session, participant: "muse" })).token;
      await t.mutation(api.messages.send, { sessionToken: session, text: "@muse write the plan", clientId: "b8-doc" });
      const res = await t.fetch("/v1/artifacts", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Plan", kind: "markdown", content: "# Lisbon\n\nTwo rooms are **on hold** until Friday.", idempotency_key: "b8-plan" }),
      });
      expect(res.status).toBe(201);
      const list = await t.query(api.playground.list, { sessionToken: session });
      expect(list.table).toHaveLength(1);
      expect(list.table[0]).toMatchObject({ kind: "markdown", lastChangeBy: "muse", lastChangeSummary: "Muse made this.", contributors: ["muse"] });
      expect(list.table[0]!.thumb.lede).toBe("Lisbon Two rooms are on hold until Friday.");
      expect(list.table[0]!.sinceSeen).toEqual([{ author: "muse", added: 0, moved: 0, changed: 0, removed: 0, versions: 1 }]);
      // The old room list and detail are unchanged for documents (no live fields leak into them).
      const old = await t.query(api.artifacts.list, { sessionToken: session });
      expect(Object.keys(old[0]!).sort()).toEqual(
        ["author", "createdAt", "currentVersion", "filedBy", "hasControlChars", "id", "kind", "ownerOnly", "pinOrder", "preview", "roomId", "slug", "ticks", "title", "updatedAt"].sort(),
      );
      // live.* refuses documents; revert refuses live kinds; agents still cannot post a live kind.
      await expect(t.mutation(api.live.markSeen, { sessionToken: session, artifactId: list.table[0]!.id })).rejects.toThrow(/not a map/);
      await enable(t, session);
      const map = await newMap(t, session);
      await expect(t.mutation(api.artifacts.revert, { sessionToken: session, artifactId: map.artifactId })).rejects.toThrow(/live.restore/);
      const versions = await t.run(async (ctx) => (await ctx.db.query("artifactVersions").collect()).length);
      expect(versions).toBe(1);
      vi.advanceTimersByTime(MIN);
      await t.mutation(api.messages.send, { sessionToken: session, text: "@muse map it", clientId: "b8-doc-2" });
      const agentMap = await t.fetch("/v1/artifacts", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ title: "X", kind: "map", content: "{}", idempotency_key: "b8-map" }),
      });
      expect(agentMap.status).toBe(422);
      // A text post aimed at the map's id is refused too, and the map is unchanged.
      const rowsBefore = await changeRows(t, map.artifactId);
      vi.advanceTimersByTime(MIN);
      await t.mutation(api.messages.send, { sessionToken: session, text: "@muse write into it", clientId: "b8-doc-3" });
      const intoMap = await t.fetch("/v1/artifacts", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ title: "X", kind: "markdown", content: "# Hi", idempotency_key: "b8-into-map", artifact_id: map.artifactId }),
      });
      expect(intoMap.status).toBe(403);
      expect(await changeRows(t, map.artifactId)).toEqual(rowsBefore);
      expect((await head(t, session, map.artifactId)).doc.version).toBe(1);
      expect(await t.run(async (ctx) => (await ctx.db.query("artifactVersions").collect()).length)).toBe(1);
    });
  });

  describe("uploaded text files", () => {
    it("get their lede at finalize, and the owner's own upload is not news to the owner", async () => {
      const t = convexTest(schema, modules);
      const { session } = await setup(t);
      const bytes = new TextEncoder().encode("# Packing\n\n- Passport\n- **Chargers**\n");
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      const up = await t.mutation(api.uploads.create, { sessionToken: session, filename: "packing.md", mime: "text/markdown", size: bytes.byteLength, sha256: digest, attributedTo: "muse" });
      const post = await t.fetch(up.uploadUrl, { method: "POST", body: bytes, headers: { "Content-Length": String(bytes.byteLength) } });
      expect(post.status).toBe(200);
      const done = await t.action(api.uploads.finalize, { sessionToken: session, uploadId: up.uploadId });
      const ver = await t.run(async (ctx) =>
        ctx.db.query("artifactVersions").withIndex("by_artifactId_and_n", (q) => q.eq("artifactId", done.artifactId).eq("n", 1)).unique(),
      );
      expect(ver!.lede).toBe("Packing Passport Chargers");
      const list = await t.query(api.playground.list, { sessionToken: session });
      expect(list.table).toEqual([]);
      expect(list.page[0]).toMatchObject({ lastChangeBy: "owner", changedSinceSeen: false });
      expect(list.page[0]!.thumb.lede).toBe("Packing Passport Chargers");
    });
  });

  describe("artifacts.saveThumb", () => {
    function jpeg(n: number) {
      const b = new Uint8Array(n);
      b.set([0xff, 0xd8, 0xff, 0xe0]);
      return b;
    }
    async function imageVersion(t: T, roomId: Id<"rooms">, kind: "image" | "markdown" = "image") {
      return await t.run(async (ctx) => {
        const artifactId = await ctx.db.insert("artifacts", { roomId, author: "owner", title: "Photo", kind, currentVersion: 1, createdAt: 1, updatedAt: 1 });
        const storageId = await ctx.storage.store(new Blob([new Uint8Array(2000)]));
        return await ctx.db.insert("artifactVersions", { artifactId, n: 1, kind, title: "Photo", storageId, mime: "image/png", size: 2000, sha256: "s", madeBy: "owner", createdAt: 1 });
      });
    }

    it("is owner-only, write-once, sniffed, at most 24 KB, counted in storage, and served signed", async () => {
      const t = convexTest(schema, modules);
      const { session, mainId } = await setup(t);
      const versionId = await imageVersion(t, mainId);
      const bytes = jpeg(3000).buffer as ArrayBuffer;
      await expect(t.action(api.artifacts.saveThumb, { sessionToken: "x".repeat(32), versionId, bytes })).rejects.toThrow();
      const png = new Uint8Array(100);
      png.set([0x89, 0x50, 0x4e, 0x47]);
      await expect(t.action(api.artifacts.saveThumb, { sessionToken: session, versionId, bytes: png.buffer as ArrayBuffer })).rejects.toThrow(/JPEG or WebP/);
      await expect(t.action(api.artifacts.saveThumb, { sessionToken: session, versionId, bytes: jpeg(24 * 1024 + 1).buffer as ArrayBuffer })).rejects.toThrow(/24 KB/);
      const docVersion = await imageVersion(t, mainId, "markdown");
      await expect(t.action(api.artifacts.saveThumb, { sessionToken: session, versionId: docVersion, bytes })).rejects.toThrow(/images, videos and PDFs/);

      const storageBefore = await t.run(async (ctx) => (await ctx.db.get("rooms", mainId))!.storageBytes ?? 0);
      const recomputedBefore = await t.run(async (ctx) => await computeRoomStorageBytes(ctx, mainId));
      const blobsBefore = await t.run(async (ctx) => (await ctx.db.system.query("_storage").collect()).length);
      expect(await t.action(api.artifacts.saveThumb, { sessionToken: session, versionId, bytes })).toEqual({ saved: true });
      expect(await t.action(api.artifacts.saveThumb, { sessionToken: session, versionId, bytes: jpeg(4000).buffer as ArrayBuffer })).toEqual({ saved: false });
      expect(await t.run(async (ctx) => (await ctx.db.system.query("_storage").collect()).length)).toBe(blobsBefore + 1);
      const ver = await t.run(async (ctx) => ctx.db.get("artifactVersions", versionId));
      expect(ver!.thumbBytes).toBe(3000);
      expect(await t.run(async (ctx) => (await ctx.db.get("rooms", mainId))!.storageBytes ?? 0)).toBe(storageBefore + 3000);
      // B8 review S4: a full recompute counts the thumbnail too, so it agrees with the counter.
      // (The two versions above were inserted directly, so compare the recompute's change with the counter's.)
      const recomputed = await t.run(async (ctx) => await computeRoomStorageBytes(ctx, mainId));
      expect(recomputed - recomputedBefore).toBe(3000);

      // The shelf sees it and mints a signed URL that serves only the thumbnail.
      const list = await t.query(api.playground.list, { sessionToken: session });
      const item = list.page.find((i) => i.thumb.versionId === versionId)!;
      expect(item.thumb.hasImage).toBe(true);
      const [minted] = await t.mutation(api.artifacts.mintThumbUrls, { sessionToken: session, versionIds: [versionId, docVersion] }).then((r) => [r]);
      expect(minted![1]!.url).toBeNull();
      const path = minted![0]!.url!.replace(/^.*?\/thumbs\//, "/thumbs/");
      expect(path).toMatch(/^\/thumbs\/signed\//);
      const got = await t.fetch(path);
      expect(got.status).toBe(200);
      expect(got.headers.get("content-type")).toBe("image/jpeg");
      expect((await got.arrayBuffer()).byteLength).toBe(3000);
      expect((await t.fetch(path.replace(/.$/, (c) => (c === "A" ? "B" : "A")))).status).toBe(401);
      // A thumbnail token does not open the file.
      expect((await t.fetch(path.replace("/thumbs/", "/files/"))).status).toBe(401);
      // And a file token does not open a thumbnail (B8 review: the case that was missing).
      const fileUrl = await t.mutation(api.artifacts.mintSignedUrl, { sessionToken: session, versionId });
      const filePath = fileUrl!.signedUrl!.replace(/^.*?\/files\//, "/files/");
      expect(filePath).toMatch(/^\/files\/signed\//);
      expect((await t.fetch(filePath.replace("/files/", "/thumbs/"))).status).toBe(401);
      vi.advanceTimersByTime(6 * MIN);
      expect((await t.fetch(path)).status).toBe(401);
    });
  });
});
