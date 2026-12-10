// Ownership: "Add a file or photo…" — client-side 10 MB cap and type allowlist (same sniff as the server), and the
// create → POST → finalize order, each refusal one calm sentence.
import { precheckPicked, SHARE_ERRORS, shareFile, ShareCancelled, ShareError, type PickedFile, type ShareDeps } from "../lib/upload";

const txt = (s: string) => new TextEncoder().encode(s);
const file = (over: Partial<PickedFile> = {}): PickedFile => ({ uri: "file:///a.md", name: "notes.md", mime: "text/markdown", size: 12, ...over });

function deps(bytes: Uint8Array, over: Partial<ShareDeps> = {}) {
  const calls: string[] = [];
  const d: ShareDeps = {
    readBytes: jest.fn(async () => (calls.push("read"), bytes)),
    sha256: jest.fn(async () => (calls.push("sha"), "a".repeat(64))),
    create: jest.fn(async () => (calls.push("create"), { uploadId: "u1", uploadUrl: "https://x.convex.site/uploads/u1/tok" })),
    post: jest.fn(async () => (calls.push("post"), "s1")),
    finalize: jest.fn(async () => void calls.push("finalize")),
    ...over,
  };
  return { d, calls };
}

describe("precheckPicked", () => {
  it("refuses over 10 MB, empty, executables and unknown types without reading anything", () => {
    expect(precheckPicked({ name: "big.pdf", mime: "application/pdf", size: 10 * 1024 * 1024 + 1 })).toBe(SHARE_ERRORS.tooBig);
    expect(precheckPicked({ name: "a.txt", mime: "text/plain", size: 0 })).toBe(SHARE_ERRORS.empty);
    expect(precheckPicked({ name: "tool.exe", mime: "text/plain", size: 10 })).toBe(SHARE_ERRORS.type);
    // Video is accepted since WEB1 (50 MB cap); an unknown container still is not.
    expect(precheckPicked({ name: "clip.mkv", mime: "application/x-matroska", size: 10 })).toBe(SHARE_ERRORS.type);
  });
  it("allows images, PDFs, text, markdown, office and code", () => {
    for (const [name, mime] of [["p.jpg", "image/jpeg"], ["a.pdf", "application/pdf"], ["n.md", "text/markdown"], ["d.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"], ["s.sh", ""]] as const)
      expect(precheckPicked({ name, mime, size: 100 })).toBeNull();
    expect(precheckPicked({ name: "exactly.txt", mime: "text/plain", size: 10 * 1024 * 1024 })).toBeNull();
  });
});

describe("shareFile", () => {
  it("creates, posts the bytes, then finalizes, in that order", async () => {
    const { d, calls } = deps(txt("# Notes\nhello"));
    await shareFile(file(), d);
    expect(calls).toEqual(["read", "sha", "create", "post", "finalize"]);
    expect(d.create).toHaveBeenCalledWith({ filename: "notes.md", mime: "text/markdown", size: 13, sha256: "a".repeat(64) });
    expect(d.finalize).toHaveBeenCalledWith({ uploadId: "u1", storageId: "s1" });
  });

  it("refuses a disguised binary after reading, before anything is uploaded", async () => {
    const elf = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 1, 2, 3]);
    const { d } = deps(elf);
    await expect(shareFile(file({ name: "notes.txt", mime: "text/plain" }), d)).rejects.toThrow(SHARE_ERRORS.type);
    expect(d.create).not.toHaveBeenCalled();
  });

  it("refuses bytes over the cap even when the picker reported a small size", async () => {
    const { d } = deps(new Uint8Array(10 * 1024 * 1024 + 1).fill(97));
    await expect(shareFile(file({ size: null }), d)).rejects.toThrow(SHARE_ERRORS.tooBig);
    expect(d.create).not.toHaveBeenCalled();
  });

  it("turns any network or server failure into one calm sentence", async () => {
    const { d } = deps(txt("hello"), { post: jest.fn().mockRejectedValue(new Error("500")) });
    const err = await shareFile(file(), d).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ShareError);
    expect((err as Error).message).toBe(SHARE_ERRORS.failed);
    expect(d.finalize).not.toHaveBeenCalled();
  });
});

describe("shareFile: offline and cancel", () => {
  it("offline it fails at once with one sentence, before reading, creating or queueing anything", async () => {
    const { d } = deps(txt("hello"));
    await expect(shareFile(file(), d, { online: () => false })).rejects.toThrow(SHARE_ERRORS.offline);
    expect(d.readBytes).not.toHaveBeenCalled();
    expect(d.create).not.toHaveBeenCalled();
  });

  it("losing the connection while the bytes were being read stops it before create", async () => {
    let up = true;
    const { d } = deps(txt("hello"), { sha256: jest.fn(async () => ((up = false), "a".repeat(64))) });
    await expect(shareFile(file(), d, { online: () => up })).rejects.toThrow(SHARE_ERRORS.offline);
    expect(d.create).not.toHaveBeenCalled();
  });

  it("Cancel before the room is told stops the share and never finalizes", async () => {
    const abort = new AbortController();
    let release!: () => void;
    const { d } = deps(txt("hello"), { post: jest.fn(() => new Promise<string>((r) => (release = () => r("s1")))) });
    const run = shareFile(file(), d, { signal: abort.signal });
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    abort.abort();
    release();
    const err = await run.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ShareCancelled);
    expect((err as Error).message).toBe(SHARE_ERRORS.cancelled);
    expect(d.finalize).not.toHaveBeenCalled();
  });

  it("an aborted POST (the network call itself threw) is a cancel, not a connection failure", async () => {
    const abort = new AbortController();
    const { d } = deps(txt("hello"), {
      post: jest.fn(async () => {
        abort.abort();
        throw new Error("AbortError");
      }),
    });
    await expect(shareFile(file(), d, { signal: abort.signal })).rejects.toBeInstanceOf(ShareCancelled);
    expect(d.finalize).not.toHaveBeenCalled();
  });

  it("the signal reaches the POST", async () => {
    const abort = new AbortController();
    const { d } = deps(txt("hello"));
    await shareFile(file(), d, { signal: abort.signal });
    expect(d.post).toHaveBeenCalledWith(expect.any(String), expect.any(Uint8Array), "text/markdown", abort.signal);
  });
});
