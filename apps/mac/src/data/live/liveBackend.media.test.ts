// Ownership: Mac wave 1 review fixes in the live data layer — a 401 re-mint signs a fresh URL through the getContent
// action instead of re-asking the cached query (1), a computed waveform is saved in the version's own room (6), and
// hidden messages page past the first 50 (33).
import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({ responses: [] as Array<() => Response>, urls: [] as string[] }));
vi.mock("../../platform/native", async (orig) => {
  const actual = await orig<typeof import("../../platform/native")>();
  return {
    ...actual,
    isTauri: false,
    fetchSignedResource: vi.fn(async (url: string) => {
      native.urls.push(url);
      const next = native.responses.shift();
      return next ? next() : new Response(new Uint8Array([1]), { status: 200 });
    }),
  };
});

import { LiveBackend } from "./liveBackend";

type Call = { kind: "query" | "mutation" | "action"; name: string; args: Record<string, unknown> };

function makeBackend() {
  const calls: Call[] = [];
  let n = 0;
  const signedRow = (url: string) => ({
    versionId: "v9", artifactId: "a9", n: 1, kind: "audio", title: "tone.mp3", mime: "audio/mpeg", size: 4, sha256: "x",
    signedUrl: url, url: null, untrusted: false,
  });
  const client = {
    query: async (ref: never, args: Record<string, unknown>) => {
      const name = getFunctionName(ref);
      calls.push({ kind: "query", name, args });
      // A Convex query with identical arguments is served from cache: it keeps returning the same (expired) URL.
      if (name === "artifacts:getSignedUrl") return { ...signedRow("https://site.test/files/signed/expired"), inlineContent: null };
      if (name === "messages:listHidden") {
        const cursor = (args["paginationOpts"] as { cursor: string | null }).cursor;
        const row = (i: number) => ({ id: `h${i}`, roomId: "room-a", seq: i, author: "duet", text: `t${i}`, artifactId: null, hasControlChars: false, createdAt: i, hiddenAt: i });
        return cursor === null
          ? { page: Array.from({ length: 50 }, (_, i) => row(i)), isDone: false, continueCursor: "c1" }
          : { page: [row(50), row(51)], isDone: true, continueCursor: "" };
      }
      return null;
    },
    mutation: async (ref: never, args: Record<string, unknown>) => {
      const name = getFunctionName(ref);
      calls.push({ kind: "mutation", name, args });
      if (name === "artifacts:saveWaveform") return { saved: true };
      return null;
    },
    action: async (ref: never, args: Record<string, unknown>) => {
      const name = getFunctionName(ref);
      calls.push({ kind: "action", name, args });
      if (name === "artifacts:getContent") return { ...signedRow(`https://site.test/files/signed/fresh-${++n}`), content: null };
      return null;
    },
  };
  const backend = new LiveBackend("https://x.convex.cloud", "https://site.test", "tok".repeat(8), () => undefined, null);
  const priv = backend as unknown as { client: unknown; currentRoomId: string; mainRoomId: string; versionRoomById: Map<string, string> };
  priv.client = client;
  priv.currentRoomId = "room-a";
  priv.mainRoomId = "room-a";
  return { backend, calls, versionRooms: priv.versionRoomById };
}

beforeEach(() => {
  native.responses = [];
  native.urls = [];
});

describe("1: a 401 signs a fresh URL (action), never the cached query again", () => {
  it("getVersionBytes after a 401 fetches the URL from artifacts:getContent", async () => {
    const { backend, calls } = makeBackend();
    native.responses.push(() => new Response("expired", { status: 401 }));
    native.responses.push(() => new Response(new Uint8Array([7, 7]), { status: 200, headers: { "Content-Type": "audio/mpeg" } }));
    const res = await backend.getVersionBytes("v9");
    expect(Array.from(res.bytes)).toEqual([7, 7]);
    expect(native.urls).toEqual(["https://site.test/files/signed/expired", "https://site.test/files/signed/fresh-1"]);
    expect(calls.filter((c) => c.name === "artifacts:getSignedUrl")).toHaveLength(1);
    expect(calls.filter((c) => c.kind === "action" && c.name === "artifacts:getContent")).toHaveLength(1);
  });
});

describe("6: the waveform goes to the version's room, not the open one", () => {
  it("saveWaveform routes by versionRoomById", async () => {
    const { backend, calls, versionRooms } = makeBackend();
    versionRooms.set("v9", "room-b");
    await backend.saveWaveform("v9", new Array<number>(48).fill(10));
    const save = calls.find((c) => c.name === "artifacts:saveWaveform");
    expect(save?.args["roomId"]).toBe("room-b");
  });
});

describe("33: hidden messages page past the first 50", () => {
  it("follows continueCursor until isDone", async () => {
    const { backend, calls } = makeBackend();
    const rows = await backend.listHiddenMessages();
    expect(rows).toHaveLength(52);
    expect(calls.filter((c) => c.name === "messages:listHidden")).toHaveLength(2);
  });
});
