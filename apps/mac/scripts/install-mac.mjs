// Release build, ad-hoc sign, and install Parley.app into ~/Applications.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "../../..");
const targetDir = path.join(repoRoot, "apps/mac/src-tauri/target");
const builtApp = path.join(targetDir, "release/bundle/macos/Parley.app");
const destDir = path.join(os.homedir(), "Applications");
const destApp = path.join(destDir, "Parley.app");

const env = { ...process.env, CARGO_TARGET_DIR: targetDir };

console.log("Building Parley release bundle...");
execFileSync("pnpm", ["--filter", "@parley/mac", "tauri", "build"], {
  cwd: repoRoot,
  env,
  stdio: "inherit",
});

if (!fs.existsSync(builtApp)) {
  throw new Error(`Expected built app at ${builtApp}`);
}

console.log("Quitting existing Parley instance if running...");
try {
  execFileSync("osascript", ["-e", 'tell application id "com.example.parley" to quit'], {
    stdio: "ignore",
  });
} catch {
  // Ignore if not running.
}
try {
  execFileSync("pkill", ["-x", "Parley"], { stdio: "ignore" });
} catch {
  // Ignore if not running.
}

console.log("Ad-hoc signing Parley.app...");
execFileSync("codesign", ["--force", "--deep", "--sign", "-", builtApp], {
  stdio: "inherit",
});

fs.mkdirSync(destDir, { recursive: true });
if (fs.existsSync(destApp)) {
  fs.rmSync(destApp, { recursive: true, force: true });
}

console.log(`Installing to ${destApp}...`);
execFileSync("ditto", [builtApp, destApp], { stdio: "inherit" });
execFileSync("codesign", ["--verify", "--deep", "--strict", destApp], { stdio: "inherit" });
console.log(`Installed ${destApp}`);
