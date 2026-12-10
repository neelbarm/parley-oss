/**
 * Ownership: VAPID key setup for web push (`scripts/push-vapid.mjs`).
 * Generates a P-256 key pair and sets `PUSH_VAPID_PUBLIC` (base64url uncompressed point),
 * `PUSH_VAPID_PRIVATE` (base64url 32-byte scalar) and `PUSH_VAPID_SUBJECT` in Convex env with
 * `npx convex env set NAME`, each value piped on stdin (never on the command line, so no process
 * listing or shell history holds it). Prints nothing secret: neither key, and none of the CLI's own
 * output. Keeps existing keys unless `--rotate` is passed, because new keys orphan every
 * subscription (each device must turn alerts off and on again).
 *
 * Usage (from the repo root):
 *   node scripts/push-vapid.mjs --subject mailto:you@example.com [--rotate]
 *   VAPID_SUBJECT=https://your-web-app.example node scripts/push-vapid.mjs
 * The subject is your hosted web app's https address or a mailto: address. It comes from --subject,
 * else from the VAPID_SUBJECT environment variable; with neither, the script refuses.
 */

import { spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { pathToFileURL } from "node:url";

export const DEFAULT_SUBJECT = process.env.VAPID_SUBJECT ?? "";
// The public key last: it is what `push.publicKey` serves and what this script checks for, so a run
// that fails part way leaves it unset and can simply be run again.
const NAMES = ["PUSH_VAPID_PRIVATE", "PUSH_VAPID_SUBJECT", "PUSH_VAPID_PUBLIC"];

/** A fresh P-256 pair in the shapes `convex/pushCrypto.ts` reads. */
export function generateVapidKeys() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = privateKey.export({ format: "jwk" });
  const publicKey = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(jwk.x, "base64url"),
    Buffer.from(jwk.y, "base64url"),
  ]).toString("base64url");
  return { publicKey, privateKey: jwk.d };
}

/** Runs `npx convex <args>` with `input` on stdin; the child's output is captured, never shown. */
export function runConvex(args, input) {
  return new Promise((resolve) => {
    const child = spawn("npx", ["convex", ...args], { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", () => {});
    child.on("error", () => resolve({ code: 1, stdout: "" }));
    child.on("close", (code) => resolve({ code: code ?? 1, stdout }));
    child.stdin.end(input ?? "");
  });
}

/**
 * Sets the three variables. `run(args, stdinText)` resolves `{code, stdout}`; `log` prints a line.
 * Returns `{ok}`. Never passes a value in `args` and never logs one.
 */
export async function setVapidEnv({ run, log, keys, subject, rotate = false }) {
  if (!/^(mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s]+)$/.test(subject)) {
    log("The subject must be a mailto: address or an https: URL.");
    return { ok: false };
  }
  // `convex env get` exits 0 with nothing on stdout when the variable is unset; any other exit means
  // it could not tell, so refuse rather than risk replacing live keys.
  const existing = await run(["env", "get", "PUSH_VAPID_PUBLIC"], "");
  if (existing.code !== 0 && !rotate) {
    log(`Could not read the Convex env (exit ${existing.code}); nothing changed. Check \`npx convex\` works, then run again.`);
    return { ok: false };
  }
  if (existing.code === 0 && existing.stdout.trim().length > 0 && !rotate) {
    log("VAPID keys are already set; nothing changed. Pass --rotate to replace them (every device must then turn alerts on again).");
    return { ok: false };
  }
  const values = { PUSH_VAPID_PUBLIC: keys.publicKey, PUSH_VAPID_PRIVATE: keys.privateKey, PUSH_VAPID_SUBJECT: subject };
  for (const name of NAMES) {
    const res = await run(["env", "set", name], values[name]);
    if (res.code !== 0) {
      log(`Setting ${name} failed (exit ${res.code}). Run the script again; nothing secret was printed.`);
      return { ok: false };
    }
    log(`Set ${name}.`);
  }
  log("Web push is configured. push.publicKey now returns the public key.");
  return { ok: true };
}

async function main() {
  const argv = process.argv.slice(2);
  const at = argv.indexOf("--subject");
  const subject = at >= 0 ? (argv[at + 1] ?? "") : DEFAULT_SUBJECT;
  const res = await setVapidEnv({
    run: runConvex,
    log: (line) => console.log(line),
    keys: generateVapidKeys(),
    subject,
    rotate: argv.includes("--rotate"),
  });
  process.exitCode = res.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
