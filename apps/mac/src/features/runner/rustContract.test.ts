// Ownership: drift guard between `runner.rs` (TR1) and core's runner contract: the persona and result schema Rust passes on argv
// are core's, verbatim; the closed set of CLIs, the kill time and the environment allow-list match the plan.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RUNNER_CLIS, RUNNER_LIMITS, RUNNER_PERSONA, RUNNER_RESULT_JSON_SCHEMA } from "@parley/core";

const rust = readFileSync(path.resolve(import.meta.dirname, "../../../src-tauri/src/runner.rs"), "utf8");

function rawConst(name: string): string {
  const m = new RegExp(`pub const ${name}: &str = r#"([\\s\\S]*?)"#;`).exec(rust);
  if (!m) throw new Error(`${name} not found in runner.rs`);
  return m[1]!;
}

describe("runner.rs matches core", () => {
  it("passes core's persona and result schema verbatim", () => {
    expect(rawConst("PERSONA")).toBe(RUNNER_PERSONA);
    expect(rawConst("RESULT_SCHEMA")).toBe(JSON.stringify(RUNNER_RESULT_JSON_SCHEMA));
  });

  it("has the same closed set of CLIs, the 4-minute kill, the allowed environment names and core's run ceiling", () => {
    const runners = /pub const RUNNERS: &\[&str\] = &\[([^\]]*)\];/.exec(rust)?.[1] ?? "";
    expect(runners.split(",").map((s) => s.trim().replace(/"/g, "")).filter(Boolean)).toEqual([...RUNNER_CLIS]);
    expect(rust).toMatch(/pub const RUN_TIMEOUT: Duration = Duration::from_secs\(4 \* 60\);/);
    expect(RUNNER_LIMITS.leaseMs).toBe(4 * 60 * 1000);
    expect(rust).toMatch(/pub const STDOUT_CAP: usize = 256 \* 1024;/);
    // TS0's five names, plus the at-mention attachment switch with its one fixed value (review B1).
    expect(rust).toMatch(/pub const ENV_ALLOW: \[&str; 6\] = \["HOME", "PATH", "LANG", "TMPDIR", "USER", "CLAUDE_CODE_DISABLE_ATTACHMENTS"\];/);
    expect(rust).toMatch(/pub const ATTACHMENTS_OFF: \(&str, &str\) = \("CLAUDE_CODE_DISABLE_ATTACHMENTS", "1"\);/);
    // Rust's own 24-hour ceiling is core's code ceiling for runs a day (review S5); the prompt limit covers the 24 KB task brief.
    expect(rust).toMatch(new RegExp(`pub const DAILY_RUN_CEILING: usize = ${RUNNER_LIMITS.dailyRunsCeiling};`));
    expect(rust).toMatch(/pub const PROMPT_MAX: usize = 32 \* 1024;/);
  });
});
