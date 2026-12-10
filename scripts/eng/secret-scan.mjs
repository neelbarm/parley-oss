/**
 * Ownership: Lane E. Secret scan (`scripts/eng/secret-scan.mjs`, `pnpm secrets:scan`).
 *
 * Runs the pinned gitleaks over commits or a tree with `.gitleaks.toml`, offline. It reports
 * `rule  file:line  commit` for each finding and NEVER the matched text: gitleaks runs with `--redact`,
 * its own output is not forwarded, and only these fields of its report are read.
 *
 *   node scripts/eng/secret-scan.mjs                     commits not yet on origin/build (what a push would send)
 *   node scripts/eng/secret-scan.mjs --range <a>..<b>    the commits in a range (CI)
 *   node scripts/eng/secret-scan.mjs --tree              the files of HEAD (git archive, so no node_modules)
 *   node scripts/eng/secret-scan.mjs --history           every commit, every branch
 *   node scripts/eng/secret-scan.mjs --dir <path>        a folder, no git (used by the tests)
 *
 * Exit 0 clean, 1 findings, 2 cannot run. The binary comes from GITLEAKS_BIN, then `.local/bin/gitleaks`
 * (`pnpm secrets:install`), then PATH.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const CONFIG = path.join(ROOT, ".gitleaks.toml");

export function findGitleaks(env = process.env, root = ROOT) {
  if (env.GITLEAKS_BIN) return env.GITLEAKS_BIN;
  const local = path.join(root, ".local", "bin", "gitleaks");
  if (existsSync(local)) return local;
  const probe = spawnSync("gitleaks", ["version"], { encoding: "utf8" });
  return probe.status === 0 ? "gitleaks" : null;
}

/** Keep only what is safe to print from a gitleaks JSON report: rule, file, line, short commit. */
export function summarizeReport(json) {
  let rows;
  try {
    rows = JSON.parse(json || "[]");
  } catch {
    return null;
  }
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => ({
    rule: String(r.RuleID ?? "unknown").replace(/[^A-Za-z0-9_.-]/g, ""),
    file: String(r.File ?? "").replace(/[\r\n]/g, " ").replace(/::/g, ": :"),
    line: Number.isInteger(r.StartLine) ? r.StartLine : 0,
    commit: String(r.Commit ?? "").slice(0, 10).replace(/[^0-9a-f]/gi, ""),
  }));
}

export function formatFindings(findings) {
  return findings.map((f) => `  ${f.rule}  ${f.file}:${f.line}${f.commit ? `  commit ${f.commit}` : ""}`).join("\n");
}

/**
 * Runs gitleaks. `mode` is `{ git: "<log-opts>" }` for commits or `{ dir: "<path>" }` for files.
 * Returns `{ status: "clean" | "findings" | "error", findings, detail }`.
 */
export function runGitleaks({ bin, mode, cwd = ROOT, config = CONFIG }) {
  const reportDir = mkdtempSync(path.join(tmpdir(), "secret-scan-"));
  const report = path.join(reportDir, "report.json");
  const common = ["--config", config, "--redact", "--no-banner", "--no-color", "--report-format", "json", "--report-path", report, "--exit-code", "1", "--log-level", "error"];
  const args = mode.dir
    ? ["dir", ...common, mode.dir]
    : ["git", ...common, ...(mode.git ? ["--log-opts", mode.git] : []), cwd];
  try {
    const res = spawnSync(bin, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
    if (res.error) return { status: "error", findings: [], detail: `could not start gitleaks: ${res.error.code ?? "error"}` };
    if (res.status === 0) return { status: "clean", findings: [], detail: "" };
    if (res.status === 1) {
      const findings = existsSync(report) ? summarizeReport(readFileSync(report, "utf8")) : null;
      if (findings === null) return { status: "error", findings: [], detail: "gitleaks reported findings but its report could not be read" };
      if (mode.dir) {
        // Report paths relative to the scanned folder (the folder is a temp copy for --tree).
        const roots = [mode.dir, realpathSync(mode.dir)].map((r) => `${r.replace(/\/+$/, "")}/`);
        for (const f of findings) for (const r of roots) if (f.file.startsWith(r)) f.file = f.file.slice(r.length);
      }
      return { status: "findings", findings, detail: "" };
    }
    // Exit codes other than 0 and 1 are failures to run (bad flag, bad config). stderr holds no match text.
    return { status: "error", findings: [], detail: `gitleaks exited ${res.status}: ${(res.stderr ?? "").split("\n").slice(0, 3).join(" | ").slice(0, 300)}` };
  } finally {
    rmSync(reportDir, { recursive: true, force: true });
  }
}

function git(args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

function defaultRange() {
  try {
    git(["rev-parse", "--verify", "origin/build"]);
    return "origin/build..HEAD";
  } catch {
    return null;
  }
}

function main() {
  const argv = process.argv.slice(2);
  const flag = (n) => argv.indexOf(n);
  const bin = findGitleaks();
  if (!bin) {
    console.error("secret-scan: gitleaks not found. Run `pnpm secrets:install` or set GITLEAKS_BIN.");
    process.exit(2);
  }
  let mode;
  let label;
  let tmp = null;
  if (flag("--dir") >= 0) {
    mode = { dir: path.resolve(argv[flag("--dir") + 1]) };
    label = "folder";
  } else if (flag("--tree") >= 0) {
    tmp = mkdtempSync(path.join(tmpdir(), "tree-scan-"));
    execFileSync("sh", ["-c", 'git archive HEAD | tar -x -C "$1"', "sh", tmp], { cwd: ROOT });
    mode = { dir: tmp };
    label = "tree of HEAD";
  } else if (flag("--history") >= 0) {
    mode = { git: "--all" };
    label = "full history";
  } else if (flag("--range") >= 0) {
    const range = argv[flag("--range") + 1];
    mode = { git: range || "--all" };
    label = range ? `commits ${range}` : "full history";
  } else {
    const range = defaultRange();
    mode = { git: range ?? "--all" };
    label = range ? `commits ${range}` : "full history (no origin/build to compare with)";
  }
  let code = 2;
  try {
    const res = runGitleaks({ bin, mode });
    if (res.status === "clean") {
      console.log(`secret scan: ${label}: clean`);
      code = 0;
    } else if (res.status === "findings") {
      console.log(`secret scan: ${label}: ${res.findings.length} finding(s). Values are never printed; rotate the credential, do not rewrite history.`);
      console.log(formatFindings(res.findings));
      code = 1;
    } else {
      console.error(`secret scan: ${res.detail}`);
    }
  } finally {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  }
  process.exit(code);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
