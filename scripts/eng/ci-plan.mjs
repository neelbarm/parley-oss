/**
 * Ownership: Lane E. CI planning step (`scripts/eng/ci-plan.mjs`).
 *
 * Decides, for one workflow run, which commits it covers and whether it may take the docs-only fast
 * path. Writes `base`, `head` and `docs_only` to $GITHUB_OUTPUT (and prints them). Needs a full clone
 * (`fetch-depth: 0`). It never skips the secret scan: when no base can be found, `base` is empty and the
 * scan covers the whole history.
 *
 *   EVENT_NAME=pull_request BASE_SHA=<sha> HEAD_SHA=<sha> node scripts/eng/ci-plan.mjs
 *   EVENT_NAME=push BEFORE_SHA=<sha> HEAD_SHA=<sha> node scripts/eng/ci-plan.mjs
 *
 * A push whose `before` is all zeros (new branch) or no longer exists (force push) falls back to the
 * merge-base with `origin/build`, then to nothing.
 */

import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { changedFiles, isDocsOnly } from "./changed-files.mjs";

const ZERO = /^0+$/;

function git(args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

function commitExists(sha) {
  if (!sha || ZERO.test(sha)) return false;
  try {
    git(["cat-file", "-e", `${sha}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

/** The commit a run compares against, or "" when none can be found. */
export function resolveBase({ eventName, baseSha, beforeSha, headSha, exists = commitExists, mergeBase = defaultMergeBase }) {
  if (eventName === "pull_request") return exists(baseSha) ? baseSha : "";
  if (exists(beforeSha)) return beforeSha;
  return mergeBase(headSha);
}

function defaultMergeBase(headSha) {
  for (const ref of ["origin/build", "origin/main"]) {
    try {
      const mb = git(["merge-base", ref, headSha]);
      if (mb && mb !== headSha) return mb;
    } catch {
      /* try the next one */
    }
  }
  return "";
}

/** Fast path only when a base exists, there are changed files and all of them are docs. */
export function planFor({ base, files }) {
  return { base, docsOnly: Boolean(base) && isDocsOnly(files) };
}

function main() {
  const eventName = process.env.EVENT_NAME ?? "";
  const headSha = process.env.HEAD_SHA ?? git(["rev-parse", "HEAD"]);
  const base = resolveBase({
    eventName,
    baseSha: process.env.BASE_SHA,
    beforeSha: process.env.BEFORE_SHA,
    headSha,
  });
  let files = [];
  if (base) {
    try {
      files = changedFiles(base, headSha);
    } catch {
      files = [];
    }
  }
  const plan = planFor({ base, files });
  const lines = [`base=${plan.base}`, `head=${headSha}`, `docs_only=${plan.docsOnly}`];
  console.log(`ci plan: ${eventName || "local"}, ${files.length} changed file(s), docs_only=${plan.docsOnly}, base ${plan.base ? plan.base.slice(0, 10) : "none (whole history is scanned)"}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join("\n")}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
