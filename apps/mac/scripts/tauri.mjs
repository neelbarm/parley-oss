// Ownership: the only supported entry to the Tauri CLI (`pnpm tauri build|dev`). Pins the app's network scope — the CSP
// `connect-src` and the http plugin allow-list — to the one Convex deployment named in the build-time env, then runs `tauri`.
// Hostnames come from VITE_/CONVEX_ env or the repo-root .env.local; nothing is hardcoded and no value is printed.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";
import { buildScope } from "./tauri-scope.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, "..");
const repoRoot = path.resolve(appDir, "../..");
const capabilityFile = path.join(appDir, "src-tauri/capabilities/convex-scope.json");

const args = process.argv.slice(2);
const sub = args[0] ?? "";
const scoped = sub === "build" || sub === "dev";

const extra = [];
if (scoped) {
  const env = loadEnv(sub === "dev" ? "development" : "production", repoRoot, ["CONVEX_", "VITE_"]);
  const scope = buildScope({
    convexUrl: env.VITE_CONVEX_URL ?? env.CONVEX_URL,
    siteUrl: env.VITE_CONVEX_SITE_URL ?? env.CONVEX_SITE_URL,
    dev: sub === "dev",
  });
  if (scope.capability) {
    fs.writeFileSync(capabilityFile, `${JSON.stringify(scope.capability, null, 2)}\n`);
  } else {
    fs.rmSync(capabilityFile, { force: true });
    console.warn("No https Convex site URL in the build env: the app will have no network access to a backend (demo only).");
  }
  extra.push("--config", JSON.stringify({ app: { security: { csp: scope.csp } } }));
}

const [first, ...rest] = args;
const argv = first === undefined ? [] : [first, ...extra, ...rest];
const r = spawnSync("pnpm", ["exec", "tauri", ...(first === undefined ? args : argv)], { cwd: appDir, stdio: "inherit" });
process.exit(r.status ?? 1);
