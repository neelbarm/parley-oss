"use node";

/**
 * Ownership: Web-push crypto (`convex/pushCrypto.ts`). RFC 8291
 * message encryption (aes128gcm, one record) and the RFC 8292 VAPID ES256 JWT, on `node:crypto`
 * alone: no new dependency. Helpers only; the sending action is `pushNode.ts`. Nothing here logs.
 */

import { createCipheriv, createECDH, createHmac, createPrivateKey, randomBytes, sign } from "node:crypto";

/** The record size written in the header (RFC 8188); the whole payload must fit one record. */
export const PUSH_RECORD_SIZE = 4096;
/** At most this long before it expires (RFC 8292 says no more than 24 hours). */
const VAPID_TTL_SECONDS = 12 * 3600;

function hmac(key: Uint8Array, data: Uint8Array): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

function b64u(s: string): Buffer {
  return Buffer.from(s.replace(/=+$/, ""), "base64url");
}

/**
 * Encrypts `plaintext` for one subscription (RFC 8291 section 3.4, RFC 8188 aes128gcm). `salt` and
 * `senderPrivateKey` are for the RFC test vector only; in use both are fresh per message.
 */
export function encryptPushPayload(input: {
  plaintext: Uint8Array;
  /** The subscription's `p256dh` (base64url, 65-byte uncompressed P-256 point). */
  p256dh: string;
  /** The subscription's `auth` secret (base64url, 16 bytes). */
  auth: string;
  salt?: Uint8Array;
  senderPrivateKey?: Uint8Array;
}): Uint8Array<ArrayBuffer> {
  const uaPublic = b64u(input.p256dh);
  const authSecret = b64u(input.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error("p256dh is not an uncompressed P-256 point");
  if (authSecret.length !== 16) throw new Error("auth secret must be 16 bytes");
  // One record: header-free record = plaintext + 0x02 delimiter + 16-byte tag, within the record size.
  if (input.plaintext.length + 1 + 16 > PUSH_RECORD_SIZE) throw new Error("push payload too large");

  const sender = createECDH("prime256v1");
  if (input.senderPrivateKey) sender.setPrivateKey(input.senderPrivateKey);
  else sender.generateKeys();
  const asPublic = sender.getPublicKey();
  const ecdhSecret = sender.computeSecret(uaPublic);
  const salt = input.salt ? Buffer.from(input.salt) : randomBytes(16);
  if (salt.length !== 16) throw new Error("salt must be 16 bytes");

  // RFC 8291 3.4: combine the ECDH secret with the auth secret.
  const prkKey = hmac(authSecret, ecdhSecret);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0", "latin1"), uaPublic, asPublic, Buffer.from([1])]);
  const ikm = hmac(prkKey, keyInfo);
  // RFC 8188 2.2 and 2.3: content encryption key and nonce.
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01", "latin1")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01", "latin1")).subarray(0, 12);

  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(PUSH_RECORD_SIZE, 16);
  header[20] = asPublic.length;

  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const sealed = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(input.plaintext), Buffer.from([2])])), cipher.final()]);
  return new Uint8Array(Buffer.concat([header, asPublic, sealed, cipher.getAuthTag()]));
}

/**
 * The `Authorization` header for one push (RFC 8292): `vapid t=<ES256 JWT>, k=<public key>`. The
 * JWT's `aud` is the endpoint's origin, `exp` 12 hours on, `sub` the contact. `publicKey` is the raw
 * uncompressed point and `privateKey` the raw 32-byte scalar, both base64url (`PUSH_VAPID_*`).
 */
export function vapidAuthorization(input: {
  endpoint: string;
  subject: string;
  publicKey: string;
  privateKey: string;
  now: number;
}): string {
  const pub = b64u(input.publicKey);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error("VAPID public key is not an uncompressed P-256 point");
  const key = createPrivateKey({
    key: {
      kty: "EC",
      crv: "P-256",
      d: input.privateKey.replace(/=+$/, ""),
      x: pub.subarray(1, 33).toString("base64url"),
      y: pub.subarray(33, 65).toString("base64url"),
    },
    format: "jwk",
  });
  const enc = (o: object) => Buffer.from(JSON.stringify(o), "utf8").toString("base64url");
  const head = enc({ typ: "JWT", alg: "ES256" });
  const claims = enc({
    aud: new URL(input.endpoint).origin,
    exp: Math.floor(input.now / 1000) + VAPID_TTL_SECONDS,
    sub: input.subject,
  });
  const signature = sign("sha256", Buffer.from(`${head}.${claims}`), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${head}.${claims}.${signature.toString("base64url")}, k=${pub.toString("base64url")}`;
}
