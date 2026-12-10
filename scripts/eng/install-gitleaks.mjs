/**
 * Ownership: Lane E. Pinned gitleaks installer (`scripts/eng/install-gitleaks.mjs`).
 *
 *   node scripts/eng/install-gitleaks.mjs --dir <folder>      (CI: a folder under RUNNER_TEMP)
 *   pnpm secrets:install                                      (local: installs into .local/bin)
 *
 * Fetches the official release archive named in `gitleaks-pin.json`, refuses it unless its SHA-256 is the
 * pinned one, and only then unpacks it. Prints the path of the binary. Prints nothing else of the archive.
 * The scan itself never touches the network.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PIN = JSON.parse(readFileSync(path.join(HERE, "gitleaks-pin.json"), "utf8"));

/** Release asset name for a platform and architecture, or null when none is pinned. */
export function assetName(platform = process.platform, arch = process.arch, pin = PIN) {
  const os = { linux: "linux", darwin: "darwin" }[platform];
  const cpu = { x64: "x64", arm64: "arm64" }[arch];
  if (!os || !cpu) return null;
  const name = `gitleaks_${pin.version}_${os}_${cpu}.tar.gz`;
  return pin.sha256[name] ? name : null;
}

export function sha256Hex(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

/** Throws unless the archive bytes hash to the pinned digest. */
export function verifyArchive(name, buf, pin = PIN) {
  const want = pin.sha256[name];
  if (!want) throw new Error(`no pinned digest for ${name}`);
  const got = sha256Hex(buf);
  if (got !== want) throw new Error(`SHA-256 mismatch for ${name}: refusing to unpack (expected ${want.slice(0, 12)}..., got ${got.slice(0, 12)}...)`);
}

async function main() {
  const argv = process.argv.slice(2);
  const i = argv.indexOf("--dir");
  const dir = path.resolve(i >= 0 ? argv[i + 1] : path.join(process.cwd(), ".local", "bin"));
  const bin = path.join(dir, "gitleaks");
  if (existsSync(bin)) {
    try {
      const v = execFileSync(bin, ["version"], { encoding: "utf8" }).trim();
      if (v.replace(/^v/, "") === PIN.version) {
        console.log(bin);
        return;
      }
    } catch {
      /* reinstall */
    }
  }
  const name = assetName();
  if (!name) throw new Error(`no pinned gitleaks build for ${process.platform}/${process.arch}`);
  const res = await fetch(`${PIN.source}${name}`);
  if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  verifyArchive(name, buf);
  const work = mkdtempSync(path.join(tmpdir(), "gitleaks-"));
  try {
    const archive = path.join(work, name);
    writeFileSync(archive, buf);
    execFileSync("tar", ["-xzf", archive, "-C", work, "gitleaks"], { stdio: "ignore" });
    mkdirSync(dir, { recursive: true });
    writeFileSync(bin, readFileSync(path.join(work, "gitleaks")));
    chmodSync(bin, 0o755);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  console.log(bin);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((e) => {
    console.error(`install-gitleaks: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}
