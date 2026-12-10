/**
 * Ownership: Shared Owner API CLI client helper (`scripts/lib/owner-client.mjs`).
 * Reads `CONVEX_URL` from `.env.local` and paired CLI device session from `.local/cli-session.json`
 * without ever printing secrets or tokens.
 */

import { ConvexHttpClient } from "convex/browser";
import fs from "node:fs";
import path from "node:path";
import { api } from "../../convex/_generated/api.js";

const ROOT = process.cwd();
const ENV_LOCAL_PATH = path.join(ROOT, ".env.local");
export const LOCAL_DIR = path.join(ROOT, ".local");
export const SETUP_CODE_PATH = path.join(LOCAL_DIR, "owner-setup-code.txt");
export const CLI_SESSION_PATH = path.join(LOCAL_DIR, "cli-session.json");

export function readEnvLocalVar(name) {
  if (!fs.existsSync(ENV_LOCAL_PATH)) {
    throw new Error("Missing .env.local");
  }
  const content = fs.readFileSync(ENV_LOCAL_PATH, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (key !== name) continue;
    let val = line.slice(eq + 1).trim();
    // Strip inline comments if unquoted
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    } else {
      const hashIdx = val.indexOf(" #");
      if (hashIdx !== -1) val = val.slice(0, hashIdx).trim();
    }
    return val;
  }
  return null;
}

export function getConvexUrls() {
  const convexUrl =
    readEnvLocalVar("CONVEX_URL") ?? readEnvLocalVar("VITE_CONVEX_URL");
  const siteUrl = readEnvLocalVar("CONVEX_SITE_URL");
  if (!convexUrl) {
    throw new Error("Missing CONVEX_URL in .env.local");
  }
  return { convexUrl, siteUrl };
}

export function readSetupCodeFromFile() {
  if (!fs.existsSync(SETUP_CODE_PATH)) {
    throw new Error(
      `Missing ${path.relative(ROOT, SETUP_CODE_PATH)} — generate OWNER_SETUP_CODE first`,
    );
  }
  const lines = fs
    .readFileSync(SETUP_CODE_PATH, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
  const line = lines[0];
  if (!line) {
    throw new Error("Setup code file is empty");
  }
  if (line.startsWith("OWNER_SETUP_CODE=")) {
    return line.slice("OWNER_SETUP_CODE=".length).trim();
  }
  return line;
}

export async function pairCliDevice(deviceName = "Parley CLI") {
  const { convexUrl } = getConvexUrls();
  const setupCode = readSetupCodeFromFile();
  const client = new ConvexHttpClient(convexUrl);
  const res = await client.mutation(api.auth.pairDevice, {
    setupCode,
    deviceName,
    platform: "cli",
  });
  if (!res.ok) {
    throw new Error(`CLI pairing failed (${res.code}): ${res.error}`);
  }

  fs.mkdirSync(LOCAL_DIR, { recursive: true, mode: 0o700 });
  fs.chmodSync(LOCAL_DIR, 0o700);
  const sessionRecord = {
    deviceId: res.deviceId,
    sessionToken: res.sessionToken,
    name: res.name,
    platform: res.platform,
    pairedAt: new Date().toISOString(),
  };
  fs.writeFileSync(
    CLI_SESSION_PATH,
    `${JSON.stringify(sessionRecord, null, 2)}\n`,
    { encoding: "utf8", mode: 0o600 },
  );
  fs.chmodSync(CLI_SESSION_PATH, 0o600);
  return sessionRecord;
}

export function readCliSession() {
  if (!fs.existsSync(CLI_SESSION_PATH)) {
    return null;
  }
  const parsed = JSON.parse(fs.readFileSync(CLI_SESSION_PATH, "utf8"));
  if (!parsed || typeof parsed.sessionToken !== "string") {
    return null;
  }
  return parsed;
}

export async function getOwnerClient() {
  const { convexUrl, siteUrl } = getConvexUrls();
  let session = readCliSession();
  if (!session) {
    session = await pairCliDevice();
  }
  const client = new ConvexHttpClient(convexUrl);
  return {
    client,
    sessionToken: session.sessionToken,
    deviceId: session.deviceId,
    convexUrl,
    siteUrl,
  };
}
