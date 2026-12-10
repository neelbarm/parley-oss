// Ownership: dev-only helper — pairs a "Parley Mac (preview)" device with the one-time setup code file and stores the session in .local/ (0600). Never prints secrets.
// Usage: node apps/mac/scripts/pair-preview.mjs <repoRoot> [setupCodeFile]
import fs from "node:fs";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
const root = process.argv[2];
const env = fs.readFileSync(`${root}/.env.local`, "utf8");
const url = /^CONVEX_URL=(.*)$/m.exec(env)?.[1]?.trim().replace(/^["']|["']$/g, "");
const line = fs
  .readFileSync(process.argv[3] ?? `${root}/.local/owner-setup-code.txt`, "utf8")
  .split(/\r?\n/)
  .map((l) => l.trim())
  .find((l) => l && !l.startsWith("#")) ?? "";
const code = line.startsWith("OWNER_SETUP_CODE=") ? line.slice("OWNER_SETUP_CODE=".length).trim() : line;
const client = new ConvexHttpClient(url);
const r = await client.mutation(makeFunctionReference("auth:pairDevice"), { setupCode: code, deviceName: "Parley Mac (preview)", platform: "web" });
if (r.ok) {
  fs.writeFileSync(`${root}/.local/mac-preview-session.json`, JSON.stringify({ sessionToken: r.sessionToken, deviceId: r.deviceId }), { mode: 0o600 });
  console.log("paired: ok", r.deviceId ? "(device id stored)" : "");
} else console.log("paired: FAILED", r.code);
