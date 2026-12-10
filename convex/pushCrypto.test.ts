/**
 * Ownership: B11 web-push crypto tests (`convex/pushCrypto.ts`): RFC 8291 aes128gcm message
 * encryption against the Appendix A / section 5 vector, a round trip through the receiver's side,
 * and the RFC 8292 VAPID ES256 JWT shape and signature against a freshly generated key.
 */

import { createDecipheriv, createECDH, createHmac, createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { encryptPushPayload, vapidAuthorization } from "./pushCrypto";

const b64u = (s: string) => Buffer.from(s.replace(/\s+/g, ""), "base64url");

// RFC 8291 section 5 and Appendix A.
const VECTOR = {
  plaintext: "When I grow up, I want to be a watermelon",
  asPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  uaPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  uaPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  authSecret: "BTBZMqHH6r4Tts7J_aSIgg",
  body: `DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml
         mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT
         pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN`,
};

function hmac(key: Buffer, data: Buffer): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

/** The receiver's side of RFC 8291, written independently of the sender, for a round trip. */
function decryptAsUserAgent(body: Buffer, uaPrivate: Buffer, uaPublic: Buffer, authSecret: Buffer): string {
  const salt = body.subarray(0, 16);
  const idlen = body[20]!;
  const asPublic = body.subarray(21, 21 + idlen);
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(uaPrivate);
  const shared = ecdh.computeSecret(asPublic);
  const prkKey = hmac(authSecret, shared);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);
  const record = body.subarray(21 + idlen);
  const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(record.subarray(record.length - 16));
  const padded = Buffer.concat([decipher.update(record.subarray(0, record.length - 16)), decipher.final()]);
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end -= 1;
  expect(padded[end]).toBe(2);
  return padded.subarray(0, end).toString("utf8");
}

describe("RFC 8291 aes128gcm", () => {
  it("reproduces the Appendix A vector byte for byte", () => {
    const body = encryptPushPayload({
      plaintext: Buffer.from(VECTOR.plaintext, "utf8"),
      p256dh: VECTOR.uaPublic,
      auth: VECTOR.authSecret,
      salt: b64u(VECTOR.salt),
      senderPrivateKey: b64u(VECTOR.asPrivate),
    });
    expect(Buffer.from(body).toString("base64url")).toBe(VECTOR.body.replace(/\s+/g, ""));
    // 86-octet header + 41 plaintext + 0x02 + 16-byte tag (section 5 says Content-Length 145; the body it shows is 144).
    expect(body.length).toBe(144);
    expect(Buffer.from(body).subarray(21, 86).toString("base64url")).toBe(VECTOR.asPublic);
  });

  it("uses a fresh salt and sender key each time, and the receiver can read it", () => {
    const ua = createECDH("prime256v1");
    ua.generateKeys();
    const auth = Buffer.alloc(16, 7);
    const args = {
      plaintext: Buffer.from(JSON.stringify({ title: "Parley", body: "Muse in Main" })),
      p256dh: ua.getPublicKey().toString("base64url"),
      auth: auth.toString("base64url"),
    };
    const a = Buffer.from(encryptPushPayload(args));
    const b = Buffer.from(encryptPushPayload(args));
    expect(a.subarray(0, 16).equals(b.subarray(0, 16))).toBe(false);
    expect(a.subarray(21, 86).equals(b.subarray(21, 86))).toBe(false);
    expect(a.readUInt32BE(16)).toBe(4096);
    expect(decryptAsUserAgent(a, ua.getPrivateKey(), ua.getPublicKey(), auth)).toBe(args.plaintext.toString());
  });

  it("refuses a plaintext that does not fit one record", () => {
    const ua = createECDH("prime256v1");
    ua.generateKeys();
    expect(() =>
      encryptPushPayload({
        plaintext: Buffer.alloc(4080),
        p256dh: ua.getPublicKey().toString("base64url"),
        auth: Buffer.alloc(16).toString("base64url"),
      }),
    ).toThrow();
  });
});

describe("RFC 8292 VAPID", () => {
  it("signs an ES256 JWT for the endpoint's origin, with sub and an exp under 24 hours", () => {
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const jwk = privateKey.export({ format: "jwk" });
    const publicRaw = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, "base64url"), Buffer.from(jwk.y!, "base64url")]);
    const now = Date.parse("2026-12-09T17:00:00Z");
    const header = vapidAuthorization({
      endpoint: "https://web.push.apple.com/QGz1Bz8xYz?x=1",
      subject: "mailto:parley@example.com",
      publicKey: publicRaw.toString("base64url"),
      privateKey: jwk.d!,
      now,
    });
    const m = /^vapid t=([^,]+), k=(.+)$/.exec(header);
    expect(m).not.toBeNull();
    const [, jwt, k] = m!;
    expect(k).toBe(publicRaw.toString("base64url"));
    const [h, c, s] = jwt!.split(".");
    expect(JSON.parse(Buffer.from(h!, "base64url").toString())).toEqual({ typ: "JWT", alg: "ES256" });
    const claims = JSON.parse(Buffer.from(c!, "base64url").toString()) as { aud: string; exp: number; sub: string };
    expect(claims.aud).toBe("https://web.push.apple.com");
    expect(claims.sub).toBe("mailto:parley@example.com");
    expect(claims.exp).toBeGreaterThan(now / 1000);
    expect(claims.exp).toBeLessThanOrEqual(now / 1000 + 24 * 3600);
    const sig = Buffer.from(s!, "base64url");
    expect(sig.length).toBe(64);
    const pub = createPublicKey({ key: { kty: "EC", crv: "P-256", x: jwk.x!, y: jwk.y! }, format: "jwk" });
    expect(verify("sha256", Buffer.from(`${h}.${c}`), { key: pub, dsaEncoding: "ieee-p1363" }, sig)).toBe(true);
  });
});
