/**
 * Ownership: Backend tests for audio/video uploads, per-kind caps, preview metadata on owner
 * artifact queries, `artifacts.saveWaveform`, HTTP Range on signed/owner file URLs, and the
 * `PARLEY_WEB_ORIGINS` file CORS allowlist (`convex/filePreviews.test.ts`).
 */

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { signScopedToken } from "./signedTokens";
import {
  concat,
  makeId3,
  makeMp3Frames,
  makeMp4,
  makePdf,
  makePng,
  makeWav,
} from "../packages/core/src/__tests__/mediaFixtures";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");
const TEST_CODE = "parley_file_previews_setup_12345";
const MB = 1024 * 1024;

type T = ReturnType<typeof convexTest>;

async function pair(t: T, deviceName = "Previews Mac"): Promise<string> {
  const paired = await t.mutation(api.auth.pairDevice, {
    setupCode: TEST_CODE,
    deviceName,
    platform: "mac",
  });
  if (!paired.ok) throw new Error("Pairing failed");
  return paired.sessionToken;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function pad(head: Uint8Array, size: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(size);
  out.set(head);
  return out;
}

async function uploadFile(
  t: T,
  session: string,
  bytes: Uint8Array<ArrayBuffer>,
  filename: string,
  mime: string,
) {
  const up = await t.mutation(api.uploads.create, {
    sessionToken: session,
    filename,
    mime,
    size: bytes.byteLength,
    sha256: await sha256Hex(bytes),
    attributedTo: "owner",
  });
  // Real clients always send Content-Length; uploads over 10 MB require it (411 otherwise).
  const post = await t.fetch(up.uploadUrl, {
    method: "POST",
    body: bytes,
    headers: { "Content-Length": String(bytes.byteLength) },
  });
  expect(post.status).toBe(200);
  return { up, finalize: () => t.action(api.uploads.finalize, { sessionToken: session, uploadId: up.uploadId }) };
}

async function latestVersionId(t: T, session: string, artifactId: Id<"artifacts">) {
  const detail = await t.query(api.artifacts.get, { sessionToken: session, artifactId });
  return detail!.versions[0]!.id;
}

async function signedPath(t: T, session: string, versionId: Id<"artifactVersions">) {
  const signed = await t.query(api.artifacts.getSignedUrl, { sessionToken: session, versionId });
  return signed!.signedUrl!.replace(/^https?:\/\/[^/]+/, "");
}

describe("File previews backend", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T15:00:00.000Z"));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
    delete process.env.PARLEY_PROD;
    delete process.env.PARLEY_WEB_ORIGINS;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
    delete process.env.PARLEY_PROD;
    delete process.env.PARLEY_WEB_ORIGINS;
  });

  it("files a WAV as audio with duration + waveform and exposes preview metadata on list/get", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const samples = Array.from({ length: 16000 }, (_, i) => Math.round(Math.sin(i / 3) * 12000));
    const { finalize } = await uploadFile(t, session, makeWav(samples, 8000), "memo.wav", "audio/wav");
    const fin = await finalize();
    expect(fin).toMatchObject({ kind: "audio", mime: "audio/wav", untrusted: false });

    const list = await t.query(api.artifacts.list, { sessionToken: session });
    const card = list.find((a) => a.id === fin.artifactId)!;
    expect(card.kind).toBe("audio");
    expect(card.preview).toMatchObject({ mime: "audio/wav", durationMs: 2000, width: null, pageCount: null });
    expect(card.preview!.bytes).toBe(44 + 32000);
    expect(card.preview!.waveform).toHaveLength(48);

    const detail = await t.query(api.artifacts.get, { sessionToken: session, artifactId: fin.artifactId });
    expect(detail!.versions[0]!.preview).toMatchObject({ durationMs: 2000 });
    expect(detail!.artifact.preview?.waveform).toHaveLength(48);
  });

  it("files MP3, M4A, MP4, PNG and PDF with the right kind and metadata", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const cases = [
      { bytes: concat(makeId3(), makeMp3Frames(20)), name: "song.mp3", mime: "audio/mpeg", kind: "audio", expect: { mime: "audio/mpeg", durationMs: Math.round((20 * 417 * 8) / 128), waveform: null } },
      { bytes: makeMp4({ major: "M4A ", tracks: [{ handler: "soun" }], timescale: 1000, duration: 3000 }), name: "memo.m4a", mime: "audio/mp4", kind: "audio", expect: { mime: "audio/mp4", durationMs: 3000 } },
      { bytes: makeMp4({ major: "isom", tracks: [{ handler: "vide", width: 1280, height: 720 }], timescale: 600, duration: 1200 }), name: "clip.mp4", mime: "video/mp4", kind: "video", expect: { mime: "video/mp4", durationMs: 2000, width: 1280, height: 720 } },
      { bytes: makePng(320, 240), name: "shot.png", mime: "image/png", kind: "image", expect: { width: 320, height: 240, durationMs: null } },
      { bytes: makePdf(4), name: "doc.pdf", mime: "application/pdf", kind: "pdf", expect: { pageCount: 4 } },
    ] as const;
    for (const c of cases) {
      const { finalize } = await uploadFile(t, session, c.bytes, c.name, c.mime);
      const fin = await finalize();
      expect(fin.kind, c.name).toBe(c.kind);
      const detail = await t.query(api.artifacts.get, { sessionToken: session, artifactId: fin.artifactId });
      expect(detail!.versions[0]!.preview, c.name).toMatchObject({ bytes: c.bytes.byteLength, ...c.expect });
    }
  });

  it("enforces per-kind caps at create and finalize (audio 25 MB, video 50 MB, other 10 MB)", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const sha = "a".repeat(64);
    const create = (filename: string, mime: string, size: number) =>
      t.mutation(api.uploads.create, { sessionToken: session, filename, mime, size, sha256: sha, attributedTo: "owner" });

    expect((await create("clip.mp4", "video/mp4", 50 * MB)).maxBytes).toBe(50 * MB);
    expect((await create("song.mp3", "audio/mpeg", 25 * MB)).maxBytes).toBe(25 * MB);
    expect((await create("doc.pdf", "application/pdf", 10 * MB)).maxBytes).toBe(10 * MB);
    await expect(create("clip.mp4", "video/mp4", 50 * MB + 1)).rejects.toThrow();
    await expect(create("song.mp3", "audio/mpeg", 25 * MB + 1)).rejects.toThrow(/limit/);
    await expect(create("doc.pdf", "application/pdf", 10 * MB + 1)).rejects.toThrow(/limit/);

    // A file declared as video but sniffed as PNG keeps the 10 MB image cap at finalize.
    const bigPng = pad(makePng(10, 10), 11 * MB);
    const { finalize } = await uploadFile(t, session, bigPng, "fake.mov", "video/quicktime");
    await expect(finalize()).rejects.toThrow(/limit/);

    // An MP3 over 25 MB declared as video is refused by the audio cap after sniffing.
    const bigMp3 = pad(makeMp3Frames(2), 26 * MB);
    const mp3 = await uploadFile(t, session, bigMp3, "huge.mp4", "video/mp4");
    await expect(mp3.finalize()).rejects.toThrow(/audio exceeds/);
  });

  it("inspects uploads over 10 MB in the Node action and files them", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const big = pad(concat(makeId3(), makeMp3Frames(4, { xingFrames: 9000 })), 12 * MB);
    const { finalize } = await uploadFile(t, session, big, "long.mp3", "audio/mpeg");
    const fin = await finalize();
    expect(fin).toMatchObject({ kind: "audio", mime: "audio/mpeg", size: 12 * MB });
    const detail = await t.query(api.artifacts.get, { sessionToken: session, artifactId: fin.artifactId });
    expect(detail!.versions[0]!.preview?.durationMs).toBe(Math.round(((9000 * 1152) / 44100) * 1000));
  });

  it("evicting an uploaded version past the 10 kept frees its blob and the storage bytes", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const first = await (await uploadFile(t, session, makeWav(new Array(4000).fill(100)), "v1.wav", "audio/wav")).finalize();
    const firstVer = await latestVersionId(t, session, first.artifactId);
    const firstStorage = await t.run(async (ctx) => (await ctx.db.get("artifactVersions", firstVer))!.storageId!);
    const roomBytes = async () => t.run(async (ctx) => (await ctx.db.query("rooms").first())!.storageBytes ?? 0);
    for (let i = 0; i < 10; i += 1) {
      const up = await uploadFile(t, session, makeWav([i, i + 1]), `v${i + 2}.wav`, "audio/wav");
      await t.action(api.uploads.finalize, { sessionToken: session, uploadId: up.up.uploadId, artifactId: first.artifactId });
    }
    const detail = await t.query(api.artifacts.get, { sessionToken: session, artifactId: first.artifactId });
    expect(detail!.versions).toHaveLength(10);
    expect(await t.run(async (ctx) => await ctx.storage.get(firstStorage))).toBeNull();
    expect(await roomBytes()).toBe(10 * makeWav([0, 1]).byteLength);
  });

  it("a refused bind never changes the storage counters (cap hit, double POST)", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const counters = async () =>
      t.run(async (ctx) => ({
        account: (await ctx.db.query("accountStorage").first())?.totalBytes ?? 0,
        rooms: (await ctx.db.query("rooms").collect()).map((r) => r.storageBytes ?? 0),
        blobs: (await ctx.db.system.query("_storage").collect()).length,
      }));
    const mk = async (bytes: Uint8Array<ArrayBuffer>, name: string) =>
      t.mutation(api.uploads.create, {
        sessionToken: session,
        filename: name,
        mime: "audio/wav",
        size: bytes.byteLength,
        sha256: await sha256Hex(bytes),
        attributedTo: "owner",
      });

    // 1) At the cap: every refused POST leaves counters exactly where they were.
    const seed = makeWav([1, 2, 3]);
    await uploadFile(t, session, seed, "seed.wav", "audio/wav");
    const wav = makeWav(Array.from({ length: 200 }, (_, i) => i));
    // `create` also checks headroom, so mint the URLs first and fill the account afterwards.
    const ups = [await mk(wav, "over0.wav"), await mk(wav, "over1.wav"), await mk(wav, "over2.wav")];
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("accountStorage").first())!;
      await ctx.db.patch("accountStorage", row._id, { totalBytes: 500 * MB - 10 });
    });
    const before = await counters();
    for (const u of ups) {
      const res = await t.fetch(u.uploadUrl, { method: "POST", body: wav });
      expect(res.status).toBe(413);
      expect((await res.json()).code).toBe("STORAGE_LIMIT_EXCEEDED");
      expect(await counters()).toEqual(before);
    }

    // 2) Two concurrent POSTs to one URL: one binds (+size once), the loser changes nothing.
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("accountStorage").first())!;
      await ctx.db.patch("accountStorage", row._id, { totalBytes: seed.byteLength });
    });
    const base = await counters();
    const up = await mk(wav, "race.wav");
    const [a, b] = await Promise.all([
      t.fetch(up.uploadUrl, { method: "POST", body: wav }),
      t.fetch(up.uploadUrl, { method: "POST", body: wav }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const after = await counters();
    expect(after.account).toBe(base.account + wav.byteLength);
    expect(after.rooms.reduce((x, y) => x + y, 0)).toBe(base.rooms.reduce((x, y) => x + y, 0) + wav.byteLength);
    expect(after.blobs).toBe(base.blobs + 1);
  });

  it("rooms.listArchived pages older rows with `before` (inclusive of the boundary millisecond)", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    for (const name of ["A", "B", "C"]) {
      const room = await t.mutation(api.rooms.create, { sessionToken: session, name, members: ["host"] });
      await t.mutation(api.rooms.archive, { sessionToken: session, roomId: room.id });
      vi.advanceTimersByTime(1000);
    }
    const all = await t.query(api.rooms.listArchived, { sessionToken: session });
    expect(all.map((r) => r.name)).toEqual(["C", "B", "A"]);
    const older = await t.query(api.rooms.listArchived, { sessionToken: session, before: all[1]!.archivedAt });
    expect(older.map((r) => r.name)).toEqual(["B", "A"]);
  });

  it("uploads over 10 MB must declare Content-Length (411); small bodies may stream", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const big = pad(makeWav([1, 2]), 11 * MB);
    const mk = async (bytes: Uint8Array<ArrayBuffer>, name: string) =>
      t.mutation(api.uploads.create, { sessionToken: session, filename: name, mime: "audio/wav", size: bytes.byteLength, sha256: await sha256Hex(bytes), attributedTo: "owner" });
    const bigUp = await mk(big, "big.wav");
    const res = await t.fetch(bigUp.uploadUrl, { method: "POST", body: big });
    expect(res.status).toBe(411);
    expect(((await res.json()) as { code: string }).code).toBe("LENGTH_REQUIRED");
    const small = makeWav([1, 2, 3]);
    const smallUp = await mk(small, "small.wav");
    expect((await t.fetch(smallUp.uploadUrl, { method: "POST", body: small })).status).toBe(200);
  });

  it("reconcile: finds orphan blobs, deletes only those, and recomputes the counters", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const wav = makeWav([1, 2, 3, 4]);
    const kept = await (await uploadFile(t, session, wav, "keep.wav", "audio/wav")).finalize();
    const orphanId = await t.run(async (ctx) => ctx.storage.store(new Blob([new Uint8Array(5000)])));
    // A counter that still includes an evicted blob (the pre-2f67305 state).
    await t.run(async (ctx) => {
      const room = (await ctx.db.query("rooms").first())!;
      await ctx.db.patch("rooms", room._id, { storageBytes: wav.byteLength + 5000 });
      const acct = (await ctx.db.query("accountStorage").first())!;
      await ctx.db.patch("accountStorage", acct._id, { totalBytes: wav.byteLength + 5000 });
    });

    // Too new to judge by default; found once the age floor is zero.
    const young = await t.query(internal.storageReconcile.scanStorage, {});
    expect(young.orphans).toHaveLength(0);
    expect(young.tooNew).toBe(1);
    vi.advanceTimersByTime(5_000);
    const scan = await t.query(internal.storageReconcile.scanStorage, { minAgeMs: 1000 });
    expect(scan.orphans).toEqual([{ id: orphanId, size: 5000 }]);
    expect(scan.referenced).toBe(1);

    const before = await t.query(internal.storageReconcile.counterSummary, {});
    expect(before.accountCounterBytes).toBe(wav.byteLength + 5000);
    expect(before.recomputedBytes).toBe(wav.byteLength);

    const del = await t.mutation(internal.storageReconcile.deleteOrphans, { storageIds: [orphanId] });
    expect(del).toEqual({ deleted: 1, deletedBytes: 5000, skipped: 0 });
    expect(await t.run(async (ctx) => await ctx.storage.get(orphanId))).toBeNull();
    // A referenced blob is never deleted, even when asked to.
    const versionStorage = await t.run(async (ctx) => {
      const ver = await ctx.db.query("artifactVersions").first();
      return ver!.storageId!;
    });
    expect(await t.mutation(internal.storageReconcile.deleteOrphans, { storageIds: [versionStorage] })).toMatchObject({ deleted: 0, skipped: 1 });

    expect(await t.mutation(internal.storageReconcile.recomputeCounters, {})).toMatchObject({ accountBytes: wav.byteLength });
    expect((await t.query(internal.storageReconcile.counterSummary, {})).accountCounterBytes).toBe(wav.byteLength);
    expect(kept.kind).toBe("audio");
  });

  it("rejects an upload body larger than the declared size", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const bytes = makeWav([1, 2, 3, 4]);
    const up = await t.mutation(api.uploads.create, {
      sessionToken: session,
      filename: "a.wav",
      mime: "audio/wav",
      size: bytes.byteLength,
      sha256: await sha256Hex(bytes),
      attributedTo: "owner",
    });
    const tooBig = await t.fetch(up.uploadUrl, { method: "POST", body: concat(bytes, [0, 0, 0, 0]) });
    expect(tooBig.status).toBe(413);
  });

  it("serves byte ranges on signed and owner file URLs (206, bounds, 416)", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const wav = makeWav(Array.from({ length: 500 }, (_, i) => i * 10));
    const { finalize } = await uploadFile(t, session, wav, "r.wav", "audio/wav");
    const fin = await finalize();
    const versionId = await latestVersionId(t, session, fin.artifactId);
    const path = await signedPath(t, session, versionId);
    const size = wav.byteLength;

    const full = await t.fetch(path);
    expect(full.status).toBe(200);
    expect(full.headers.get("accept-ranges")).toBe("bytes");
    expect(full.headers.get("content-type")).toBe("audio/wav");
    expect(new Uint8Array(await full.arrayBuffer())).toEqual(wav);

    const first = await t.fetch(path, { headers: { Range: "bytes=0-11" } });
    expect(first.status).toBe(206);
    expect(first.headers.get("content-range")).toBe(`bytes 0-11/${size}`);
    expect(first.headers.get("content-length")).toBe("12");
    expect(first.headers.get("content-type")).toBe("audio/wav");
    expect(new TextDecoder().decode(await first.arrayBuffer())).toMatch(/^RIFF.{4}WAVE$/s);

    const open = await t.fetch(path, { headers: { Range: `bytes=${size - 10}-` } });
    expect(open.status).toBe(206);
    expect(open.headers.get("content-range")).toBe(`bytes ${size - 10}-${size - 1}/${size}`);
    expect(new Uint8Array(await open.arrayBuffer())).toEqual(wav.slice(size - 10));

    const suffix = await t.fetch(path, { headers: { Range: "bytes=-4" } });
    expect(suffix.status).toBe(206);
    expect(new Uint8Array(await suffix.arrayBuffer())).toEqual(wav.slice(size - 4));

    const clamped = await t.fetch(path, { headers: { Range: `bytes=${size - 2}-${size + 100}` } });
    expect(clamped.headers.get("content-range")).toBe(`bytes ${size - 2}-${size - 1}/${size}`);

    for (const bad of [`bytes=${size}-`, "bytes=9-3", "bytes=-0"]) {
      const res = await t.fetch(path, { headers: { Range: bad } });
      expect(res.status, bad).toBe(416);
      expect(res.headers.get("content-range")).toBe(`bytes */${size}`);
    }
    // Malformed Range is ignored (full 200); an end past 2^53 clamps to the last byte.
    expect((await t.fetch(path, { headers: { Range: "bytes=oops" } })).status).toBe(200);
    const huge = await t.fetch(path, { headers: { Range: "bytes=0-99999999999999999999999" } });
    expect(huge.status).toBe(206);
    expect(huge.headers.get("content-range")).toBe(`bytes 0-${size - 1}/${size}`);

    // Owner-session path honours Range too.
    const owner = await t.fetch(`/files/${versionId}`, {
      headers: { Authorization: `Bearer ${session}`, Range: "bytes=4-7" },
    });
    expect(owner.status).toBe(206);
    expect(new TextDecoder().decode(await owner.arrayBuffer())).toBe(new TextDecoder().decode(wav.slice(4, 8)));

    // Audio/video links last 60 minutes so a player can keep seeking; then the token is refused.
    vi.advanceTimersByTime(5 * 60 * 1000 + 5_000);
    expect((await t.fetch(path, { headers: { Range: "bytes=0-1" } })).status).toBe(206);
    vi.advanceTimersByTime(55 * 60 * 1000);
    expect((await t.fetch(path, { headers: { Range: "bytes=0-1" } })).status).toBe(401);
  });

  it("other kinds keep the 5 minute signed URL, and a 60 minute token is useless on them", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const { finalize } = await uploadFile(t, session, makePdf(2), "doc.pdf", "application/pdf");
    const fin = await finalize();
    const versionId = await latestVersionId(t, session, fin.artifactId);
    const path = await signedPath(t, session, versionId);
    const exp = Number(path.split("/").pop()!.split(".")[1]);
    expect(exp - Date.now()).toBeLessThanOrEqual(5 * 60 * 1000 + 1000);
    expect((await t.fetch(path)).status).toBe(200);
    vi.advanceTimersByTime(5 * 60 * 1000 + 5_000);
    expect((await t.fetch(path)).status).toBe(401);

    // A token minted with the 60 minute audio lifetime but bound to a PDF is refused.
    const secret = (await t.query(internal.signedTokens.getFileSigningSecretQuery, {}))!;
    const longToken = await signScopedToken(secret, "file", versionId, Date.now() + 60 * 60 * 1000);
    expect((await t.fetch(`/files/signed/${longToken}`)).status).toBe(401);
    const audio = await uploadFile(t, session, makeWav([1, 2, 3, 4]), "a.wav", "audio/wav");
    const audioFin = await audio.finalize();
    const audioPath = await signedPath(t, session, await latestVersionId(t, session, audioFin.artifactId));
    const audioExp = Number(audioPath.split("/").pop()!.split(".")[1]);
    expect(audioExp - Date.now()).toBeGreaterThan(55 * 60 * 1000);
    expect((await t.fetch(audioPath)).status).toBe(200);
  });

  it("serves inline Content-Disposition with a safe name and the sniffed extension on both routes", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    // Filename claims .html, bytes are WAV: the served name uses the sniffed type.
    const { finalize } = await uploadFile(t, session, makeWav([1, 2, 3, 4]), 'evil"; x.html', "audio/wav");
    const fin = await finalize();
    const versionId = await latestVersionId(t, session, fin.artifactId);
    const signed = await t.fetch(await signedPath(t, session, versionId));
    const owner = await t.fetch(`/files/${versionId}`, { headers: { Authorization: `Bearer ${session}` } });
    for (const res of [signed, owner]) {
      expect(res.status).toBe(200);
      const cd = res.headers.get("content-disposition")!;
      expect(cd).toMatch(/^inline; filename="[A-Za-z0-9_-]+\.wav"$/);
      expect(cd).not.toMatch(/\.html/);
    }
  });

  it("signed files cache privately for the token's remaining life; the owner route stays no-store", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const { finalize } = await uploadFile(t, session, makeWav([1, 2, 3, 4]), "clip.wav", "audio/wav");
    const fin = await finalize();
    const versionId = await latestVersionId(t, session, fin.artifactId);
    const path = await signedPath(t, session, versionId);
    const first = await t.fetch(path);
    const m1 = /^private, max-age=(\d+)$/.exec(first.headers.get("cache-control") ?? "");
    expect(m1).not.toBeNull();
    const firstAge = Number(m1![1]);
    // Audio tokens live 60 minutes: well above the 5 minute cap, never above 60.
    expect(firstAge).toBeGreaterThan(5 * 60);
    expect(firstAge).toBeLessThanOrEqual(60 * 60);
    vi.advanceTimersByTime(10 * 60 * 1000);
    const later = await t.fetch(path);
    const secondAge = Number(/max-age=(\d+)/.exec(later.headers.get("cache-control") ?? "")![1]);
    expect(secondAge).toBeLessThan(firstAge);
    expect(firstAge - secondAge).toBeGreaterThanOrEqual(595);
    // A ranged read carries the same header.
    const ranged = await t.fetch(path, { headers: { Range: "bytes=0-3" } });
    expect(ranged.status).toBe(206);
    expect(ranged.headers.get("cache-control")).toMatch(/^private, max-age=\d+$/);
    const owner = await t.fetch(`/files/${versionId}`, { headers: { Authorization: `Bearer ${session}` } });
    expect(owner.headers.get("cache-control")).toBe("private, no-store");
  });

  it("a signed PDF caches only through expiry and expired responses are not cacheable", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const { finalize } = await uploadFile(t, session, makePdf(2), "doc.pdf", "application/pdf");
    const fin = await finalize();
    const versionId = await latestVersionId(t, session, fin.artifactId);
    const path = await signedPath(t, session, versionId);
    const expiresAt = Number(path.split("/").pop()!.split(".")[1]);

    const fresh = await t.fetch(path);
    expect(fresh.headers.get("cache-control")).toBe("private, max-age=300");

    vi.setSystemTime(new Date(expiresAt - 2_500));
    const nearlyExpired = await t.fetch(path);
    expect(nearlyExpired.headers.get("cache-control")).toBe("private, max-age=2");

    vi.setSystemTime(new Date(expiresAt + 1));
    const expired = await t.fetch(path);
    expect(expired.status).toBe(401);
    expect(expired.headers.get("cache-control")).toContain("no-store");

    const owner = await t.fetch(`/files/${versionId}`, {
      headers: { Authorization: `Bearer ${session}` },
    });
    expect(owner.headers.get("cache-control")).toBe("private, no-store");
  });

  it("refuses a media file that hides HTML in its tail at finalize", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const { finalize } = await uploadFile(t, session, concat(makeWav([1, 2, 3, 4]), "<html><script>1</script></html>"), "trick.wav", "audio/wav");
    await expect(finalize()).rejects.toThrow(/HTML or script/);
  });

  it("a finalize that started before expiry can still commit after a slow inspection", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const bytes = makeWav([1, 2, 3, 4]);
    const { up } = await uploadFile(t, session, bytes, "slow.wav", "audio/wav");
    const row = await t.run(async (ctx) => (await ctx.db.get("uploads", up.uploadId))!);
    const common = { uploadId: up.uploadId, kind: "audio" as const, mime: "audio/wav", size: bytes.byteLength, sha256: row.sha256, untrusted: false, title: "slow", storageId: row.storageId! };
    // 16 min later: a fresh commit is expired, one whose action started before expiry is not.
    vi.advanceTimersByTime(16 * 60 * 1000);
    await expect(t.mutation(internal.uploads.commitFinalizedUpload, { ...common })).rejects.toThrow(/expired/);
    await expect(t.mutation(internal.uploads.commitFinalizedUpload, { ...common, startedAt: row.expiresAt + 1 })).rejects.toThrow(/expired/);
    const done = await t.mutation(internal.uploads.commitFinalizedUpload, { ...common, startedAt: row.expiresAt - 60_000 });
    expect(done.kind).toBe("audio");
    // Past the grace window even a started-in-time commit is refused.
    const again = await uploadFile(t, session, makeWav([5, 6, 7, 8]), "late.wav", "audio/wav");
    const row2 = await t.run(async (ctx) => (await ctx.db.get("uploads", again.up.uploadId))!);
    vi.advanceTimersByTime(26 * 60 * 1000);
    await expect(
      t.mutation(internal.uploads.commitFinalizedUpload, { ...common, uploadId: again.up.uploadId, sha256: row2.sha256, storageId: row2.storageId!, startedAt: row2.expiresAt - 1000 }),
    ).rejects.toThrow(/expired/);
  });

  it("keeps html/svg excluded from signed URLs", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const { finalize } = await uploadFile(t, session, new TextEncoder().encode("<html><script>1</script></html>"), "x.html", "text/html");
    const fin = await finalize();
    const versionId = await latestVersionId(t, session, fin.artifactId);
    const signed = await t.query(api.artifacts.getSignedUrl, { sessionToken: session, versionId });
    expect(signed!.signedUrl).toBeNull();
  });

  it("allows PARLEY_WEB_ORIGINS on files, signed files and uploads (incl. Range) in prod and dev", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const web = "https://parley-abc.vercel.app";
    const wav = makeWav([1, 2, 3, 4, 5, 6]);
    const { finalize } = await uploadFile(t, session, wav, "c.wav", "audio/wav");
    const fin = await finalize();
    const versionId = await latestVersionId(t, session, fin.artifactId);

    // Not configured: refused (no CORS headers).
    let res = await t.fetch(await signedPath(t, session, versionId), { headers: { Origin: web } });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();

    process.env.PARLEY_WEB_ORIGINS = ` ${web} , https://*.vercel.app, http://insecure.example`;
    for (const prod of ["1", undefined]) {
      if (prod) process.env.PARLEY_PROD = prod;
      else delete process.env.PARLEY_PROD;

      res = await t.fetch(await signedPath(t, session, versionId), { headers: { Origin: web, Range: "bytes=0-3" } });
      expect(res.status).toBe(206);
      expect(res.headers.get("access-control-allow-origin")).toBe(web);
      expect(res.headers.get("access-control-expose-headers")).toContain("Content-Range");

      res = await t.fetch(`/files/${versionId}`, { headers: { Origin: web, Authorization: `Bearer ${session}` } });
      expect(res.headers.get("access-control-allow-origin")).toBe(web);

      const preflight = await t.fetch("/uploads/x/y", {
        method: "OPTIONS",
        headers: { Origin: web, "Access-Control-Request-Method": "POST" },
      });
      expect(preflight.headers.get("access-control-allow-origin")).toBe(web);
      const filesPreflight = await t.fetch(`/files/${versionId}`, { method: "OPTIONS", headers: { Origin: web } });
      expect(filesPreflight.headers.get("access-control-allow-headers")).toContain("Range");

      for (const bad of ["https://evil.vercel.app", "http://insecure.example"]) {
        res = await t.fetch(await signedPath(t, session, versionId), { headers: { Origin: bad } });
        expect(res.headers.get("access-control-allow-origin"), bad).toBeNull();
      }
    }
    // Localhost dev origins stay dev-only.
    process.env.PARLEY_PROD = "1";
    res = await t.fetch(await signedPath(t, session, versionId), { headers: { Origin: "http://localhost:5173" } });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("saveWaveform: validated 48 ints 0-255, audio only, owner only, write-once", async () => {
    const t = convexTest(schema, modules);
    const session = await pair(t);
    const { finalize } = await uploadFile(t, session, concat(makeId3(), makeMp3Frames(3)), "s.mp3", "audio/mpeg");
    const fin = await finalize();
    const versionId = await latestVersionId(t, session, fin.artifactId);
    const peaks = Array.from({ length: 48 }, (_, i) => (i * 5) % 256);

    for (const bad of [peaks.slice(1), [...peaks, 1], [...peaks.slice(1), 256], [...peaks.slice(1), -1], [...peaks.slice(1), 2.5]]) {
      await expect(t.mutation(api.artifacts.saveWaveform, { sessionToken: session, versionId, peaks: bad })).rejects.toThrow(/48 integers/);
    }
    await expect(
      t.mutation(api.artifacts.saveWaveform, { sessionToken: "parley_dev_not_a_session_000000000", versionId, peaks }),
    ).rejects.toThrow();

    expect(await t.mutation(api.artifacts.saveWaveform, { sessionToken: session, versionId, peaks })).toEqual({ saved: true });
    expect(
      await t.mutation(api.artifacts.saveWaveform, { sessionToken: session, versionId, peaks: new Array(48).fill(1) }),
    ).toEqual({ saved: false });
    const detail = await t.query(api.artifacts.get, { sessionToken: session, artifactId: fin.artifactId });
    expect(detail!.versions[0]!.preview?.waveform).toEqual(peaks);

    // WAV already has a server waveform; non-audio is refused.
    const wav = await (await uploadFile(t, session, makeWav([0, 9000, -9000, 0]), "w.wav", "audio/wav")).finalize();
    const wavVer = await latestVersionId(t, session, wav.artifactId);
    expect(await t.mutation(api.artifacts.saveWaveform, { sessionToken: session, versionId: wavVer, peaks })).toEqual({ saved: false });
    const png = await (await uploadFile(t, session, makePng(2, 2), "p.png", "image/png")).finalize();
    const pngVer = await latestVersionId(t, session, png.artifactId);
    await expect(t.mutation(api.artifacts.saveWaveform, { sessionToken: session, versionId: pngVer, peaks })).rejects.toThrow(/audio/);
  });
});
