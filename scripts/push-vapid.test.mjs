/**
 * Ownership: B11 tests for `scripts/push-vapid.mjs`: the key pair is a P-256 VAPID pair in the shape
 * `convex/pushCrypto.ts` reads, values reach `convex env set` on stdin only (never argv), nothing the
 * script prints carries a key, and existing keys are kept unless `--rotate` is passed. No process is
 * spawned here: the runner is injected.
 */

import { createPublicKey, sign, verify, createPrivateKey } from "node:crypto";
import { describe, expect, it } from "vitest";
import { generateVapidKeys, setVapidEnv } from "./push-vapid.mjs";

function fakeRunner(existingPublic = "") {
  const calls = [];
  const run = async (args, input) => {
    calls.push({ args, input });
    // The real CLI: an unset variable exits 0 and prints nothing to stdout ("not found" goes to stderr).
    if (args.includes("get")) return { code: 0, stdout: existingPublic };
    return { code: 0, stdout: "" };
  };
  return { calls, run };
}

describe("push-vapid", () => {
  it("generates a P-256 pair: 65-byte uncompressed public, 32-byte private, and they sign and verify", () => {
    const keys = generateVapidKeys();
    const pub = Buffer.from(keys.publicKey, "base64url");
    const d = Buffer.from(keys.privateKey, "base64url");
    expect(pub.length).toBe(65);
    expect(pub[0]).toBe(4);
    expect(d.length).toBe(32);
    const jwk = { kty: "EC", crv: "P-256", x: pub.subarray(1, 33).toString("base64url"), y: pub.subarray(33).toString("base64url") };
    const signature = sign("sha256", Buffer.from("x"), { key: createPrivateKey({ key: { ...jwk, d: keys.privateKey }, format: "jwk" }), dsaEncoding: "ieee-p1363" });
    expect(verify("sha256", Buffer.from("x"), { key: createPublicKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" }, signature)).toBe(true);
  });

  it("sets the three variables through stdin, never argv, and prints no key", async () => {
    const { calls, run } = fakeRunner();
    const printed = [];
    const keys = generateVapidKeys();
    const res = await setVapidEnv({ run, log: (s) => printed.push(s), keys, subject: "https://parley.example" });
    expect(res.ok).toBe(true);
    const sets = calls.filter((c) => c.args.includes("set"));
    // The public key goes last: it is what marks the keys as set, so a half-done run can be rerun.
    expect(sets.map((c) => c.args.at(-1))).toEqual(["PUSH_VAPID_PRIVATE", "PUSH_VAPID_SUBJECT", "PUSH_VAPID_PUBLIC"]);
    expect(sets.map((c) => c.input)).toEqual([keys.privateKey, "https://parley.example", keys.publicKey]);
    for (const c of calls) {
      expect(c.args.join(" ")).not.toContain(keys.privateKey);
      expect(c.args.join(" ")).not.toContain(keys.publicKey);
    }
    expect(printed.join("\n")).not.toContain(keys.privateKey);
    expect(printed.join("\n")).not.toContain(keys.publicKey);
  });

  it("keeps existing keys unless --rotate, because rotating unsubscribes every device", async () => {
    const { calls, run } = fakeRunner("BEXISTING_PUBLIC_KEY_FIXTURE");
    const printed = [];
    const res = await setVapidEnv({ run, log: (s) => printed.push(s), keys: generateVapidKeys(), subject: "https://parley.example" });
    expect(res.ok).toBe(false);
    expect(calls.filter((c) => c.args.includes("set"))).toHaveLength(0);
    expect(printed.join("\n")).not.toContain("BEXISTING_PUBLIC_KEY_FIXTURE");

    const again = fakeRunner("BEXISTING_PUBLIC_KEY_FIXTURE");
    const rotated = await setVapidEnv({ run: again.run, log: () => {}, keys: generateVapidKeys(), subject: "https://parley.example", rotate: true });
    expect(rotated.ok).toBe(true);
    expect(again.calls.filter((c) => c.args.includes("set"))).toHaveLength(3);
  });

  it("refuses when it cannot tell whether keys are set (a failed get), unless --rotate", async () => {
    const calls = [];
    const run = async (args, input) => {
      calls.push({ args, input });
      return args.includes("get") ? { code: 1, stdout: "" } : { code: 0, stdout: "" };
    };
    const res = await setVapidEnv({ run, log: () => {}, keys: generateVapidKeys(), subject: "https://parley.example" });
    expect(res.ok).toBe(false);
    expect(calls.filter((c) => c.args.includes("set"))).toHaveLength(0);
  });

  it("refuses a subject that is not mailto: or https:", async () => {
    const { calls, run } = fakeRunner();
    const res = await setVapidEnv({ run, log: () => {}, keys: generateVapidKeys(), subject: "http://x" });
    expect(res.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("stops at the first failed set and says which variable, without its value", async () => {
    const printed = [];
    const calls = [];
    const run = async (args, input) => {
      calls.push({ args, input });
      if (args.includes("get")) return { code: 0, stdout: "" };
      return { code: args.at(-1) === "PUSH_VAPID_SUBJECT" ? 1 : 0, stdout: "" };
    };
    const keys = generateVapidKeys();
    const res = await setVapidEnv({ run, log: (s) => printed.push(s), keys, subject: "https://parley.example" });
    expect(res.ok).toBe(false);
    // PUSH_VAPID_PUBLIC was never set, so a rerun is not refused as "already set".
    expect(calls.filter((c) => c.args.includes("set")).map((c) => c.args.at(-1))).toEqual(["PUSH_VAPID_PRIVATE", "PUSH_VAPID_SUBJECT"]);
    expect(printed.join("\n")).toContain("PUSH_VAPID_SUBJECT");
    expect(printed.join("\n")).not.toContain(keys.privateKey);
  });
});
