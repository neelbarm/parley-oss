/**
 * Ownership: Lane E. Optional local pre-push secret scan (`scripts/eng/install-hooks.mjs`).
 *
 *   node scripts/eng/install-hooks.mjs            write the hook into this clone's hooks folder
 *   node scripts/eng/install-hooks.mjs --print    print the hook, write nothing
 *
 * The hook runs `node scripts/eng/secret-scan.mjs` before a push leaves the Mac, so a secret is stopped before
 * GitHub ever sees it (CI's scan runs after the push). It blocks on findings. If gitleaks is not installed it
 * warns and lets the push through: run `pnpm secrets:install` once. An existing pre-push hook is never
 * overwritten. Remove the hook by deleting the file. Hooks live in the shared git folder, so one install
 * covers every worktree of this clone; the hook runs the scan from the worktree being pushed.
 */

import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const HOOK = `#!/bin/sh
# Parley pre-push secret scan (scripts/eng/install-hooks.mjs). Delete this file to remove it.
root="$(git rev-parse --show-toplevel)" || exit 0
[ -f "$root/scripts/eng/secret-scan.mjs" ] || exit 0
node "$root/scripts/eng/secret-scan.mjs"
code=$?
if [ "$code" -eq 2 ]; then
  echo "pre-push: secret scan could not run (is gitleaks installed? run: pnpm secrets:install). Push allowed." >&2
  exit 0
fi
exit "$code"
`;

function main() {
  if (process.argv.includes("--print")) {
    process.stdout.write(HOOK);
    return;
  }
  const hooksPath = execFileSync("git", ["rev-parse", "--git-path", "hooks"], { encoding: "utf8" }).trim();
  const dir = path.resolve(hooksPath);
  const file = path.join(dir, "pre-push");
  if (existsSync(file)) {
    console.error(`install-hooks: ${file} already exists; not overwriting it.`);
    process.exit(1);
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, HOOK);
  chmodSync(file, 0o755);
  console.log(`installed ${file}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
