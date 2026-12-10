/**
 * Ownership: Setup-code provisioner (`scripts/owner-setup-code.mjs`).
 * Generates a strong random `OWNER_SETUP_CODE`, sets it on the Convex deployment
 * via `npx convex env set`, and writes it once to `.local/owner-setup-code.txt` (chmod 600).
 * Never prints the setup code to stdout or stderr. The env code is a BOOTSTRAP code: it pairs
 * exactly one device (its hash is burned on first use). Mint later codes with `pnpm room:new-setup-code`.
 */

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { LOCAL_DIR, SETUP_CODE_PATH } from "./lib/owner-client.mjs";

const rotate = process.argv.includes("--rotate");

if (fs.existsSync(SETUP_CODE_PATH) && !rotate) {
  console.error(
    `Refusing to overwrite existing ${path.relative(process.cwd(), SETUP_CODE_PATH)}. Pass --rotate to generate and set a new OWNER_SETUP_CODE.`,
  );
  process.exit(1);
}

const setupCode = `parley_setup_${randomBytes(24).toString("base64url")}`;

execFileSync("npx", ["convex", "env", "set", "OWNER_SETUP_CODE", setupCode], {
  stdio: ["ignore", "pipe", "pipe"],
});

fs.mkdirSync(LOCAL_DIR, { recursive: true, mode: 0o700 });
fs.chmodSync(LOCAL_DIR, 0o700);

const fileBody = [
  "# Parley owner setup code (written once; chmod 600; gitignored)",
  `# Generated at: ${new Date().toISOString()}`,
  `OWNER_SETUP_CODE=${setupCode}`,
  "",
].join("\n");

fs.writeFileSync(SETUP_CODE_PATH, fileBody, { encoding: "utf8", mode: 0o600 });
fs.chmodSync(SETUP_CODE_PATH, 0o600);

console.log(
  `Set OWNER_SETUP_CODE on Convex deployment and wrote ${path.relative(process.cwd(), SETUP_CODE_PATH)} (mode 0600).`,
);
