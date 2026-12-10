/**
 * Structure checks on the workflow files (no YAML parser: line patterns), so the rules
 * "pinned actions, permissions declared, no pull_request_target, no secrets in logs" are tests.
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const WF = path.join(ROOT, ".github", "workflows");
const files = readdirSync(WF).filter((f) => f.endsWith(".yml"));
const read = (f) => readFileSync(path.join(WF, f), "utf8");

describe("every workflow", () => {
  for (const f of files) {
    const text = read(f);
    it(`${f}: pinned actions, permissions declared, no pull_request_target, no env dump`, () => {
      for (const m of text.matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)) {
        if (m[1].startsWith("./")) continue;
        expect(m[1], `unpinned action in ${f}`).toMatch(/@[0-9a-f]{40}$/);
      }
      expect(text.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n")).not.toMatch(/pull_request_target/);
      expect(text).toMatch(/^permissions:/m);
      // each job declares its own permissions
      const jobs = text.split(/^jobs:\s*$/m)[1] ?? "";
      const jobNames = [...jobs.matchAll(/^ {2}([a-z][\w-]*):\s*$/gm)].map((m) => m[1]);
      expect(jobNames.length).toBeGreaterThan(0);
      for (const name of jobNames) {
        const block = jobs.split(new RegExp(`^  ${name}:\\s*$`, "m"))[1].split(/^ {2}[a-z][\w-]*:\s*$/m)[0];
        expect(block, `job ${name} in ${f} needs permissions`).toMatch(/^ {4}permissions:/m);
      }
      expect(text).not.toMatch(/\b(printenv|env\s*\|\s*sort)\b/);
      expect(text).not.toMatch(/^\s*run:.*\bset -x\b/m);
    });
    it(`${f}: untrusted event fields reach scripts only through env, never inside run`, () => {
      const runs = [...text.matchAll(/^(\s*)run:\s*(\|[-+]?)?(.*)$/gm)];
      for (const m of runs) {
        let body = m[3];
        if (m[2]) {
          const rest = text.slice(m.index + m[0].length).split("\n").slice(1);
          const indent = m[1].length;
          const lines = [];
          for (const l of rest) {
            if (l.trim() && l.search(/\S/) <= indent) break;
            lines.push(l);
          }
          body = lines.join("\n");
        }
        expect(body, `${f}: a \${{ }} expression inside a run block`).not.toMatch(/\$\{\{/);
      }
    });
  }
});

describe("ci.yml", () => {
  const ci = read("ci.yml");
  it("triggers on pull requests, and pushes only to main", () => {
    expect(ci).toMatch(/^on:\n {2}pull_request:/m);
    const push = /^ {2}push:\n {4}branches: \[([^\]]*)\]/m.exec(ci);
    expect(push).not.toBeNull();
    const branches = push[1].split(",").map((s) => s.trim());
    expect(branches).toEqual(["main"]);
  });
  it("keeps the job named verify and cancels superseded runs", () => {
    expect(ci).toMatch(/^ {2}verify:\s*$/m);
    expect(ci).toMatch(/cancel-in-progress: true/);
  });
  it("never skips the secret scan, and orders it before the docs-only skips", () => {
    const scan = ci.split("- name: Secret scan")[1].split("\n      # Docs-only")[0];
    expect(scan).not.toMatch(/^\s+if:/m);
    const install = ci.split("- name: Install gitleaks")[1].split("- name: Secret scan")[0];
    expect(install).not.toMatch(/^\s+if:/m);
    expect(ci.indexOf("- name: Secret scan")).toBeLessThan(ci.indexOf("docs_only != 'true'"));
  });
  it("every step after the scan that installs or verifies is skipped on docs-only changes", () => {
    const after = ci.split("# Docs-only changes stop here")[1];
    const steps = after.split(/\n {6}- /).slice(1);
    expect(steps.length).toBeGreaterThanOrEqual(4);
    for (const s of steps) expect(s, s.split("\n")[0]).toMatch(/docs_only != 'true'/);
  });
});
