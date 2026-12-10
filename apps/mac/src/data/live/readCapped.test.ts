// Ownership: tests that the 1 MB preview cap stops the stream instead of buffering the whole body.
import { describe, expect, it } from "vitest";
import { FileTooLargeError, readTextCapped } from "./readCapped";

function streamOf(chunks: Uint8Array[], onPull?: () => void): { res: Response; cancelled: () => boolean; pulled: () => number } {
  let i = 0;
  let cancelled = false;
  let pulled = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled += 1;
      onPull?.();
      const c = chunks[i++];
      if (c) controller.enqueue(c);
      else controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });
  return { res: new Response(body), cancelled: () => cancelled, pulled: () => pulled };
}

describe("readTextCapped", () => {
  it("returns small bodies unchanged", async () => {
    const { res } = streamOf([new TextEncoder().encode("hello "), new TextEncoder().encode("world")]);
    expect(await readTextCapped(res, 100)).toBe("hello world");
  });
  it("stops reading past the cap and cancels the stream", async () => {
    const chunk = new Uint8Array(40).fill(97);
    const { res, cancelled, pulled } = streamOf(Array.from({ length: 1000 }, () => chunk));
    await expect(readTextCapped(res, 100)).rejects.toBeInstanceOf(FileTooLargeError);
    expect(cancelled()).toBe(true);
    expect(pulled()).toBeLessThan(20); // nowhere near the 1000 chunks offered
  });
  it("rejects up front when content-length already exceeds the cap", async () => {
    const res = new Response("x", { headers: { "content-length": "999999" } });
    await expect(readTextCapped(res, 100)).rejects.toBeInstanceOf(FileTooLargeError);
  });
});
