/**
 * Ownership: Single-use setup-code minter (`scripts/new-setup-code.mjs`, `pnpm room:new-setup-code`).
 * Generates a fresh random code locally, registers ONLY its SHA-256 hash with the Convex deployment
 * through the session-checked `auth.createSetupCode`, and writes the plaintext once to
 * `.local/owner-setup-code.txt` (mode 0600). Never prints the code. The code pairs exactly one
 * device within 24 hours; already-paired devices (e.g. the CLI) are unaffected.
 */

import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { api } from "../convex/_generated/api.js";
import {
  LOCAL_DIR,
  SETUP_CODE_PATH,
  getOwnerClient,
} from "./lib/owner-client.mjs";

const { client, sessionToken } = await getOwnerClient();

const setupCode = `parley_setup_${randomBytes(24).toString("base64url")}`;
const codeHash = createHash("sha256").update(setupCode, "utf8").digest("hex");

const { expiresAt } = await client.mutation(api.auth.createSetupCode, {
  sessionToken,
  codeHash,
});

fs.mkdirSync(LOCAL_DIR, { recursive: true, mode: 0o700 });
fs.chmodSync(LOCAL_DIR, 0o700);
const fileBody = [
  "# Parley single-use owner setup code (written once; chmod 600; gitignored)",
  `# Generated at: ${new Date().toISOString()}`,
  `# Expires at: ${new Date(expiresAt).toISOString()} (pairs exactly one device)`,
  "# Copy the next line exactly into Parley's Setup code box:",
  setupCode,
  "",
].join("\n");
fs.writeFileSync(SETUP_CODE_PATH, fileBody, { encoding: "utf8", mode: 0o600 });
fs.chmodSync(SETUP_CODE_PATH, 0o600);

console.log(
  `Registered a single-use setup code (expires ${new Date(expiresAt).toISOString()}) and wrote ${path.relative(process.cwd(), SETUP_CODE_PATH)} (mode 0600).`,
);
