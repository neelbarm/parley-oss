// Ownership: unit tests for the 401 fresh re-mint retry, the byte cap, and per-kind upload caps (25 MB audio, 50 MB video, 10 MB other).
import { MAX_AUDIO_UPLOAD_BYTES, MAX_UPLOAD_BYTES, MAX_VIDEO_UPLOAD_BYTES } from "@parley/core";
import { describe, expect, it, vi } from "vitest";
import { makeDemoWavTone } from "../demo/mediaFixtures";
import { checkUploadSize, prepareUpload, UploadRefused } from "../uploadCheck";
import { fetchSignedBytes } from "./fileFetch";

describe("401 re-mint and the byte cap", () => {
  it("re-mints once (fresh) on 401 and retries", async () => {
    const getUrl = vi
      .fn<(fresh: boolean) => Promise<string | null>>()
      .mockResolvedValueOnce("https://example.convex.site/files/signed/expired")
      .mockResolvedValueOnce("https://example.convex.site/files/signed/fresh");
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      calls.push(url);
      if (calls.length === 1) return new Response("expired", { status: 401 });
      return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "Content-Type": "audio/mpeg" } });
    });

    const result = await fetchSignedBytes({ getUrl, fetchImpl });

    expect(getUrl).toHaveBeenNthCalledWith(1, false);
    expect(getUrl).toHaveBeenNthCalledWith(2, true);
    expect(calls).toEqual(["https://example.convex.site/files/signed/expired", "https://example.convex.site/files/signed/fresh"]);
    expect(result.mime).toBe("audio/mpeg");
    expect(Array.from(result.bytes)).toEqual([1, 2, 3, 4]);
  });

  it("refuses a body over maxBytes", async () => {
    const fetchImpl = async () => new Response(new Uint8Array(10), { status: 200, headers: { "Content-Length": "10" } });
    await expect(fetchSignedBytes({ getUrl: async () => "https://x.test/f", fetchImpl, maxBytes: 4 })).rejects.toThrow("larger");
  });
});

describe("client upload caps match core (audio 25 MB, video 50 MB, other 10 MB)", () => {
  it("accepts audio up to 25 MB, video up to 50 MB, and rejects oversized declarations", () => {
    expect(checkUploadSize(24 * 1024 * 1024, "voice.mp3", "audio/mpeg")).toBeNull();
    expect(checkUploadSize(MAX_AUDIO_UPLOAD_BYTES, "voice.wav", "audio/wav")).toBeNull();
    expect(checkUploadSize(MAX_AUDIO_UPLOAD_BYTES + 1, "voice.mp3", "audio/mpeg")).toContain("25 MB");

    expect(checkUploadSize(45 * 1024 * 1024, "clip.mp4", "video/mp4")).toBeNull();
    expect(checkUploadSize(MAX_VIDEO_UPLOAD_BYTES, "clip.mov", "video/quicktime")).toBeNull();
    expect(checkUploadSize(MAX_VIDEO_UPLOAD_BYTES + 1, "clip.mov", "video/quicktime")).toContain("50 MB");

    expect(checkUploadSize(MAX_UPLOAD_BYTES, "doc.pdf", "application/pdf")).toBeNull();
    expect(checkUploadSize(MAX_UPLOAD_BYTES + 1, "doc.pdf", "application/pdf")).toContain("10 MB");
  });

  it("sniffs WAV audio via prepareUpload", async () => {
    const wav = makeDemoWavTone(0.1).bytes;
    const copy = new Uint8Array(wav.byteLength);
    copy.set(wav);
    const prepared = await prepareUpload({
      name: "tone.wav",
      size: copy.byteLength,
      type: "audio/wav",
      arrayBuffer: async () => copy.buffer,
    });
    expect(prepared.kind).toBe("audio");
    expect(prepared.mime).toBe("audio/wav");

    await expect(
      prepareUpload({
        name: "bad.exe",
        size: 4,
        type: "application/octet-stream",
        arrayBuffer: async () => new Uint8Array([0x4d, 0x5a, 0x90, 0x00]).buffer,
      }),
    ).rejects.toBeInstanceOf(UploadRefused);
  });
});
