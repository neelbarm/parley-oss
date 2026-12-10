// Ownership: Byte reading, SHA-256 and the upload POST shared by the iPhone and web pickers.
import * as Crypto from "expo-crypto";
import type { ShareDeps } from "./upload";

export const nativeShareIo: Pick<ShareDeps, "readBytes" | "sha256" | "post"> = {
  readBytes: async (uri) => new Uint8Array(await (await fetch(uri)).arrayBuffer()),
  sha256: async (bytes) =>
    Array.from(new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes as Uint8Array<ArrayBuffer>)), (b) => b.toString(16).padStart(2, "0")).join(""),
  post: async (url, bytes, mime, signal) => {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": mime }, body: bytes as unknown as BodyInit, ...(signal ? { signal } : {}) });
    if (!res.ok) throw new Error(String(res.status));
    const body = (await res.json()) as { storageId?: string };
    if (!body.storageId) throw new Error("no storage id");
    return body.storageId;
  },
};
