/**
 * Ownership: Tests for Mac/iPhone owner APIs (`convex/ownerApis.test.ts`):
 * `artifacts:getSignedUrl`, `artifacts:getContent`, `/files` CORS, `artifacts:revert`,
 * `presence` 2-min TTL, `uploads:create/finalize` (10 MB + MIME sniffing + untrusted),
 * `messages:postAsAgent`, and `devices:registerPushToken`.
 */

import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { sha256Hex } from "./validation";

const modules = (
  import.meta as unknown as {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("./**/*.ts");
const TEST_CODE = "parley_owner_apis_setup_code_1234";

async function sha256BytesHex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

describe("Mac & iPhone Owner APIs", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T15:00:00.000Z"));
    process.env.OWNER_SETUP_CODE = TEST_CODE;
  });

  afterEach(() => {
    vi.useRealTimers();
    delete process.env.OWNER_SETUP_CODE;
  });

  it("serves artifact content/signed URL without proxy, enforces /files CORS for app origins, and reverts v1->v2->v3", async () => {
    const t = convexTest(schema, modules);
    const paired = await t.mutation(api.auth.pairDevice, {
      setupCode: TEST_CODE,
      deviceName: "Mac",
      platform: "mac",
    });
    if (!paired.ok) throw new Error("pair failed");
    const session = paired.sessionToken;

    const tok = await t.mutation(api.admin.createAgentToken, {
      sessionToken: session,
      participant: "duet",
    });
    await t.mutation(api.messages.send, {
      sessionToken: session,
      text: "@duet post notes",
      clientId: "art-req-1",
    });

    const v1Res = await t.fetch("/v1/artifacts", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tok.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        title: "Notes v1",
        kind: "blocks",
        content: JSON.stringify({
          blocks: [
            {
              type: "checklist",
              items: [{ id: "chk-a", text: "Original step", done: false }],
            },
          ],
        }),
        idempotency_key: "rev-v1",
      }),
    });
    expect(v1Res.status).toBe(201);
    const v1Json = (await v1Res.json()) as { artifact_id: string };

    // Cannot revert when only 1 version exists
    await expect(
      t.mutation(api.artifacts.revert, {
        sessionToken: session,
        artifactId: v1Json.artifact_id as never,
      }),
    ).rejects.toThrow();

    // Tick item and update to v2
    await t.mutation(api.artifacts.tickChecklistItem, {
      sessionToken: session,
      artifactId: v1Json.artifact_id as never,
      itemId: "chk-a",
      done: true,
    });
    vi.advanceTimersByTime(25_000);
    await t.mutation(api.messages.send, {
      sessionToken: session,
      text: "@duet update notes",
      clientId: "art-req-2",
    });
    const v2Res = await t.fetch("/v1/artifacts", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tok.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        title: "Notes v2",
        kind: "blocks",
        content: JSON.stringify({
          blocks: [
            {
              type: "checklist",
              items: [{ id: "chk-a", text: "Changed step", done: false }],
            },
          ],
        }),
        artifact_id: v1Json.artifact_id,
        idempotency_key: "rev-v2",
      }),
    });
    expect(v2Res.status).toBe(201);

    // Revert creates v3 with v1's content & title, preserving ticks
    const rev = await t.mutation(api.artifacts.revert, {
      sessionToken: session,
      artifactId: v1Json.artifact_id as never,
    });
    expect(rev.currentVersion).toBe(3);
    expect(rev.revertedFromVersion).toBe(2);
    expect(rev.restoredVersion).toBe(1);

    const detail = await t.query(api.artifacts.get, {
      sessionToken: session,
      artifactId: v1Json.artifact_id as never,
    });
    expect(detail!.artifact.title).toBe("Notes v1");
    expect(detail!.artifact.ticks).toEqual({ "chk-a": true });

    const latestVerId = detail!.versions[0]!.id;
    const signed = await t.query(api.artifacts.getSignedUrl, {
      sessionToken: session,
      versionId: latestVerId,
    });
    expect(signed?.signedUrl).toBeTruthy();

    const contentRes = await t.action(api.artifacts.getContent, {
      sessionToken: session,
      versionId: latestVerId,
    });
    expect(contentRes?.content).toContain("Original step");
    expect(contentRes?.untrusted).toBe(false);

    // /files CORS checks for allowed app origins vs disallowed origin
    for (const allowedOrigin of [
      "tauri://localhost",
      "http://localhost:5173",
      "http://127.0.0.1:5173",
      "http://localhost:8081",
    ]) {
      const preflight = await t.fetch(`/files/${latestVerId}`, {
        method: "OPTIONS",
        headers: { Origin: allowedOrigin },
      });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get("access-control-allow-origin")).toBe(
        allowedOrigin,
      );

      const getRes = await t.fetch(`/files/${latestVerId}`, {
        headers: {
          Origin: allowedOrigin,
          Authorization: `Bearer ${session}`,
        },
      });
      expect(getRes.status).toBe(200);
      expect(getRes.headers.get("access-control-allow-origin")).toBe(
        allowedOrigin,
      );
    }

    const evilOriginRes = await t.fetch(`/files/${latestVerId}`, {
      headers: {
        Origin: "https://evil.example",
        Authorization: `Bearer ${session}`,
      },
    });
    expect(evilOriginRes.status).toBe(200);
    expect(evilOriginRes.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("tracks agent thinking state on mention fetch and clears after 2 minutes", async () => {
    const t = convexTest(schema, modules);
    const session = await setupRoomAndSession(t);
    const museTok = await t.mutation(api.admin.createAgentToken, {
      sessionToken: session,
      participant: "muse",
    });

    await t.mutation(api.messages.send, {
      sessionToken: session,
      text: "@muse what do you think?",
      clientId: "pres-1",
    });

    // Fetch messages -> sets muse presence to thinking
    await t.fetch("/v1/messages", {
      headers: { Authorization: `Bearer ${museTok.token}` },
    });
    const list1 = await t.query(api.presence.list, { sessionToken: session });
    expect(list1.find((p) => p.participant === "muse")?.state).toBe("thinking");

    // Advance 2 minutes -> scheduled clearIfExpired flips back to idle
    vi.advanceTimersByTime(121_000);
    await t.finishInProgressScheduledFunctions();
    const list2 = await t.query(api.presence.list, { sessionToken: session });
    expect(list2.find((p) => p.participant === "muse")?.state).toBe("idle");
  });

  it("supports owner uploads (10 MB cap, sha256 check, server-side MIME sniff, untrusted html/svg, link)", async () => {
    const t = convexTest(schema, modules);
    const paired = await t.mutation(api.auth.pairDevice, {
      setupCode: TEST_CODE,
      deviceName: "iPhone",
      platform: "ios",
    });
    if (!paired.ok) throw new Error("pair failed");
    const session = paired.sessionToken;

    // 1. > 10 MB rejected
    await expect(
      t.mutation(api.uploads.create, {
        sessionToken: session,
        filename: "huge.pdf",
        mime: "application/pdf",
        size: 10 * 1024 * 1024 + 1,
        sha256: "a".repeat(64),
        attributedTo: "instinct",
      }),
    ).rejects.toThrow();

    // 2. HTML disguised as .txt -> stored as untrusted html
    const htmlBytes = new TextEncoder().encode(
      "<!DOCTYPE html><html><body><script>alert(1)</script></body></html>",
    );
    const htmlSha = await sha256BytesHex(htmlBytes);
    const upHtml = await t.mutation(api.uploads.create, {
      sessionToken: session,
      filename: "report.txt",
      mime: "text/plain",
      size: htmlBytes.byteLength,
      sha256: htmlSha,
      attributedTo: "dots",
    });
    const htmlPost = await t.fetch(upHtml.uploadUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: htmlBytes,
    });
    expect(htmlPost.status).toBe(200);
    const { storageId: htmlStorageId } = (await htmlPost.json()) as {
      storageId: Id<"_storage">;
    };
    const finHtml = await t.action(api.uploads.finalize, {
      sessionToken: session,
      uploadId: upHtml.uploadId,
      storageId: htmlStorageId,
    });
    expect(finHtml.kind).toBe("html");
    expect(finHtml.untrusted).toBe(true);

    // Single-use: re-finalizing same upload fails
    await expect(
      t.action(api.uploads.finalize, {
        sessionToken: session,
        uploadId: upHtml.uploadId,
        storageId: htmlStorageId,
      }),
    ).rejects.toThrow();

    // 3. SHA-256 mismatch rejected
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02,
    ]);
    const upBadHash = await t.mutation(api.uploads.create, {
      sessionToken: session,
      filename: "img.png",
      mime: "image/png",
      size: pngBytes.byteLength,
      sha256: "b".repeat(64),
      attributedTo: "muse",
    });
    const pngPost = await t.fetch(upBadHash.uploadUrl, {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: pngBytes,
    });
    expect(pngPost.status).toBe(200);
    const { storageId: pngStorageId } = (await pngPost.json()) as {
      storageId: Id<"_storage">;
    };
    await expect(
      t.action(api.uploads.finalize, {
        sessionToken: session,
        uploadId: upBadHash.uploadId,
        storageId: pngStorageId,
      }),
    ).rejects.toThrow();

    // 4. Link share-in (never fetched server-side)
    const linkUrl = "https://claude.ai/artifact/share-123";
    const upLink = await t.mutation(api.uploads.create, {
      sessionToken: session,
      filename: "Shared Claude Artifact",
      mime: "text/uri-list",
      size: new TextEncoder().encode(linkUrl).byteLength,
      sha256: await sha256Hex(linkUrl),
      attributedTo: "duet",
    });
    const finLink = await t.action(api.uploads.finalize, {
      sessionToken: session,
      uploadId: upLink.uploadId,
      url: linkUrl,
    });
    expect(finLink.kind).toBe("link");
    expect(finLink.untrusted).toBe(false);
  });

  it("supports paste-mode messages:postAsAgent and devices:registerPushToken", async () => {
    const t = convexTest(schema, modules);
    const paired = await t.mutation(api.auth.pairDevice, {
      setupCode: TEST_CODE,
      deviceName: "iPhone 16",
      platform: "ios",
    });
    if (!paired.ok) throw new Error("pair failed");
    const session = paired.sessionToken;

    // Unauthorized calls refused
    await expect(
      t.mutation(api.messages.postAsAgent, {
        sessionToken: "parley_dev_invalid_session_00000",
        participant: "dots",
        text: "spoof",
      }),
    ).rejects.toThrow();
    await expect(
      t.mutation(api.devices.registerPushToken, {
        sessionToken: "parley_dev_invalid_session_00000",
        expoPushToken: "ExponentPushToken[valid_test_token_1234]",
      }),
    ).rejects.toThrow();

    // Paste as Dots
    const pasted = await t.mutation(api.messages.postAsAgent, {
      sessionToken: session,
      participant: "dots",
      text: "Here is my pasted response from ChatGPT.",
      clientId: "paste-dots-1",
    });
    expect(pasted.via).toBe("paste");
    expect(pasted.participant).toBe("dots");

    const feed = await t.query(api.messages.feed, { sessionToken: session });
    expect(feed.messages[0]!.author).toBe("dots");
    expect(feed.messages[0]!.via).toBe("paste");

    // Push token validation & registration
    await expect(
      t.mutation(api.devices.registerPushToken, {
        sessionToken: session,
        expoPushToken: "not-an-expo-token",
      }),
    ).rejects.toThrow();

    const reg = await t.mutation(api.devices.registerPushToken, {
      sessionToken: session,
      expoPushToken: "ExponentPushToken[parley_test_device_token_123]",
    });
    expect(reg.registered).toBe(true);
    expect(reg.deviceId).toBe(paired.deviceId);

    const deviceDoc = await t.run(async (ctx) =>
      ctx.db.get("devices", paired.deviceId),
    );
    expect(deviceDoc?.expoPushToken).toBe(
      "ExponentPushToken[parley_test_device_token_123]",
    );
  });
});

async function setupRoomAndSession(t: ReturnType<typeof convexTest>) {
  const paired = await t.mutation(api.auth.pairDevice, {
    setupCode: TEST_CODE,
    deviceName: "Test Mac",
    platform: "mac",
  });
  if (!paired.ok) throw new Error("Pairing failed");
  return paired.sessionToken;
}
