/**
 * Changed-file helpers for the CI planning step (`scripts/eng/ci-plan.mjs`).
 */

import { execFileSync } from "node:child_process";

/** Docs-only change set: the fast path in ci.yml uses the same definition. */
export function isDocsPath(file) {
  return file.startsWith("docs/") || file.startsWith("design/") || file.endsWith(".md");
}

export function isDocsOnly(files) {
  return files.length > 0 && files.every(isDocsPath);
}

/** Changed files between two commits, merge-base relative, renames reported as two paths. */
export function changedFiles(base, head, cwd = process.cwd()) {
  const out = execFileSync("git", ["diff", "--no-renames", "--name-only", "-z", `${base}...${head}`], {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return out.split("\0").filter(Boolean);
}
