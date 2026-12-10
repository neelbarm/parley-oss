/**
 * Ownership: Lane E. Secret scan tests (`scripts/eng/secret-scan.mjs`, `.gitleaks.toml`, `install-gitleaks.mjs`).
 *
 * The planted tokens are assembled here at run time, in a temporary folder, from fragments: nothing
 * token-shaped is committed, and the allowlist cannot mask the test. The scan tests need the gitleaks binary
 * (GITLEAKS_BIN, `.local/bin/gitleaks` or PATH; `pnpm secrets:install`); without it they are skipped locally
 * and FAIL when CI is set, so the CI gate can never pass without having scanned.
 */

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { assetName, sha256Hex, verifyArchive } from "../install-gitleaks.mjs";
import { findGitleaks, formatFindings, runGitleaks, summarizeReport } from "../secret-scan.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SCAN = path.join(ROOT, "scripts", "eng", "secret-scan.mjs");
const bin = findGitleaks();

const b64url = (n) => randomBytes(n).toString("base64url");
const join = (...parts) => parts.join("_");
/** Shapes the project uses, built from fragments so this file holds no token. */
const planted = () => ({
  agent: join("parley", "tok", b64url(32)),
  session: join("parley", "dev", b64url(32)),
  setup: join("parley", "setup", b64url(24)),
  convex: `prod:${["happy", "otter", "123"].join("-")}|${b64url(48)}`,
  aws: ["AKIA", "Q7ZP4XK2MWB5T6RN"].join(""),
});

const tmps = [];
const tmp = () => {
  const d = mkdtempSync(path.join(tmpdir(), "scan-test-"));
  tmps.push(d);
  return d;
};
afterAll(() => tmps.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("report summary", () => {
  it("keeps rule, file, line and short commit and drops every value", () => {
    const secret = join("parley", "tok", "S3CR3T-VALUE-ABCDEFGHIJKLMNOPQRSTUVWXYZ012345678");
    const json = JSON.stringify([{ RuleID: "parley-agent-token", File: "docs/x.md", StartLine: 12, Commit: "0123456789abcdef", Secret: secret, Match: `token=${secret}`, Line: secret }]);
    const rows = summarizeReport(json);
    expect(rows).toEqual([{ rule: "parley-agent-token", file: "docs/x.md", line: 12, commit: "0123456789" }]);
    expect(formatFindings(rows)).not.toContain("S3CR3T");
    expect(JSON.stringify(rows)).not.toContain("S3CR3T");
  });
  it("treats an empty or broken report as safe input", () => {
    expect(summarizeReport("")).toEqual([]);
    expect(summarizeReport("null")).toEqual([]);
    expect(summarizeReport("{not json")).toBeNull();
  });
  it("neutralises a hostile file name", () => {
    const [row] = summarizeReport(JSON.stringify([{ RuleID: "x y", File: "a\n::error::b", StartLine: 1 }]));
    expect(row.file).not.toMatch(/\n|::/);
    expect(row.rule).toBe("xy");
  });
});

describe("pinned installer", () => {
  it("has a digest for every supported platform and verifies bytes", () => {
    expect(assetName("linux", "x64")).toMatch(/^gitleaks_\d+\.\d+\.\d+_linux_x64\.tar\.gz$/);
    expect(assetName("darwin", "arm64")).toMatch(/darwin_arm64/);
    expect(assetName("win32", "x64")).toBeNull();
    const pin = { version: "1.0.0", sha256: { "gitleaks_1.0.0_linux_x64.tar.gz": sha256Hex(Buffer.from("hello")) } };
    expect(() => verifyArchive("gitleaks_1.0.0_linux_x64.tar.gz", Buffer.from("hello"), pin)).not.toThrow();
    expect(() => verifyArchive("gitleaks_1.0.0_linux_x64.tar.gz", Buffer.from("hellp"), pin)).toThrow(/SHA-256 mismatch/);
    expect(() => verifyArchive("nope.tar.gz", Buffer.from("x"), pin)).toThrow(/no pinned digest/);
  });
  it("ci.yml fetches gitleaks through the pinned installer", () => {
    const ci = readFileSync(path.join(ROOT, ".github", "workflows", "ci.yml"), "utf8");
    expect(ci).toContain("install-gitleaks.mjs");
    expect(ci).not.toMatch(/gitleaks\/gitleaks-action/);
  });
});

if (!bin && process.env.CI) {
  describe("gitleaks in CI", () => {
    it("the binary is installed before the tests run", () => {
      expect(bin, "gitleaks missing in CI: the install step did not run").toBeTruthy();
    });
  });
}

describe.skipIf(!bin)("gitleaks scan (needs the binary)", () => {
  it("catches each planted shape with rule, file and line, and never prints a value", () => {
    const dir = tmp();
    const t = planted();
    mkdirSync(path.join(dir, "docs"));
    writeFileSync(path.join(dir, "docs", "notes.md"), `# notes\n\nagent ${t.agent}\n`);
    writeFileSync(path.join(dir, "a.mjs"), `const x = 1;\nconst session = "${t.session}";\nconst setup = "${t.setup}";\nconst key = "${t.convex}";\nconst aws = "${t.aws}";\n`);
    const res = runGitleaks({ bin, mode: { dir } });
    expect(res.status).toBe("findings");
    const where = res.findings.map((f) => `${f.rule}@${path.basename(f.file)}:${f.line}`);
    expect(where).toContain("parley-agent-token@notes.md:3");
    expect(where).toContain("parley-session-token@a.mjs:2");
    expect(where).toContain("parley-setup-code@a.mjs:3");
    expect(where).toContain("convex-deploy-key@a.mjs:4");
    expect(res.findings.some((f) => f.file.endsWith("a.mjs") && f.line === 5)).toBe(true); // a default rule fired too
    const printed = JSON.stringify(res) + formatFindings(res.findings);
    for (const v of Object.values(t)) expect(printed).not.toContain(v);
  });

  it("the command line exits 1, names file and line, and leaks no value to stdout or stderr", () => {
    const dir = tmp();
    const t = planted();
    writeFileSync(path.join(dir, "leak.txt"), `line one\nTOKEN=${t.agent}\n`);
    const r = spawnSync("node", [SCAN, "--dir", dir], { encoding: "utf8", env: { ...process.env, GITLEAKS_BIN: bin } });
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/parley-agent-token\s+.*leak\.txt:2/);
    for (const v of Object.values(t)) {
      expect(r.stdout).not.toContain(v);
      expect(r.stderr).not.toContain(v);
      expect(r.stdout).not.toContain(v.slice(12));
    }
  });

  it("scans commits too: a planted token in a commit is found by range, with the commit short id", () => {
    const dir = tmp();
    const t = planted();
    const g = (...a) => spawnSync("git", ["-c", "user.email=t@t.t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...a], { cwd: dir, encoding: "utf8" });
    g("init", "-q", "-b", "main");
    writeFileSync(path.join(dir, "a.txt"), "clean\n");
    g("add", ".");
    g("commit", "-qm", "base");
    const base = g("rev-parse", "HEAD").stdout.trim();
    writeFileSync(path.join(dir, "b.txt"), `x\n${t.session}\n`);
    g("add", ".");
    g("commit", "-qm", "leak");
    const res = runGitleaks({ bin, mode: { git: `${base}..HEAD` }, cwd: dir });
    expect(res.status).toBe("findings");
    expect(res.findings[0]).toMatchObject({ rule: "parley-session-token", file: "b.txt", line: 2 });
    expect(res.findings[0].commit).toMatch(/^[0-9a-f]{10}$/);
    const clean = runGitleaks({ bin, mode: { git: `${base}..${base}` }, cwd: dir });
    expect(clean.status).toBe("clean");
  });

  it("lets documented placeholders through and a shorter fixture-shaped string", () => {
    const dir = tmp();
    const fixture = join("parley", "tok", "FIXTURE".padEnd(43, "0"));
    const short = join("parley", "dev", "not_a_session_000000000");
    writeFileSync(path.join(dir, "fx.test.ts"), `const a = "${fixture}";\nconst b = "${short}";\n`);
    expect(runGitleaks({ bin, mode: { dir } }).status).toBe("clean");
  });

  it("passes the clean tree of HEAD", () => {
    const r = spawnSync("node", [SCAN, "--tree"], { encoding: "utf8", cwd: ROOT, env: { ...process.env, GITLEAKS_BIN: bin } });
    expect(`${r.stdout}${r.stderr}`).toMatch(/clean/);
    expect(r.status).toBe(0);
  }, 120000);
});
