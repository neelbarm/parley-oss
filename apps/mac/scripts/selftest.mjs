// Automated release-app isolation selftest: starts listener, runs installed Parley.app with PARLEY_SPIKE_SELFTEST=1, prints PASS/FAIL table.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startBeaconListener } from "./beacon-listener.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const spikeDir = path.resolve(scriptDir, "../.spike");
const selftestPath = path.join(spikeDir, "selftest.json");
const appBin = path.join(os.homedir(), "Applications/Parley.app/Contents/MacOS/parley-mac");

if (!fs.existsSync(appBin)) {
  console.error(`Installed release binary not found at ${appBin}. Run 'pnpm mac:install' first.`);
  process.exit(1);
}

fs.mkdirSync(spikeDir, { recursive: true });
if (fs.existsSync(selftestPath)) {
  fs.rmSync(selftestPath, { force: true });
}

process.env.PARLEY_SPIKE_DIR = spikeDir;
const listener = await startBeaconListener();

function runApp() {
  return new Promise((resolve, reject) => {
    const child = spawn(appBin, [], {
      env: {
        ...process.env,
        PARLEY_SPIKE: "1",
        PARLEY_SPIKE_SELFTEST: "1",
        PARLEY_SPIKE_DIR: spikeDir,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stderr = "";
    child.stdout.on("data", (chunk) => {
      process.stdout.write(chunk);
    });
    child.stderr.on("data", (chunk) => {
      const s = chunk.toString("utf8");
      stderr += s;
      process.stderr.write(s);
    });

    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("Selftest timed out after 60s"));
    }, 60_000);

    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`parley-mac exited with code ${code}${stderr ? `: ${stderr}` : ""}`));
      } else {
        resolve();
      }
    });
  });
}

try {
  await runApp();
} finally {
  await listener.close();
}

if (!fs.existsSync(selftestPath)) {
  console.error(`Expected selftest output at ${selftestPath}, but file was not written.`);
  process.exit(1);
}

const data = JSON.parse(fs.readFileSync(selftestPath, "utf8"));
const logLines = fs
  .readFileSync(listener.logPath, "utf8")
  .split("\n")
  .filter((l) => l.trim().length > 0)
  .map((l) => JSON.parse(l));

const nonControlLines = logLines.filter((entry) => {
  if (entry.proto === "udp") return true;
  return !String(entry.url || "").includes("test=control-");
});

const runProbes = data.run || {};
const leakedProbes = Object.entries(runProbes)
  .filter(([, val]) => val && val.status === "LEAKED / ALLOWED")
  .map(([name]) => name);

const aclRejected = data.app_command_calls_rejected || {};
const checks = [
  {
    name: "Positive control beacons >= 1",
    pass: Number(data.control_beacons) >= 1,
    detail: `control_beacons=${data.control_beacons}`,
  },
  {
    name: "Zero evil beacons after control (HTTP/WS/UDP)",
    pass: Number(data.beacons_after_control) === 0 && nonControlLines.length === 0,
    detail: `beacons_after_control=${data.beacons_after_control}, non_control_hits=${nonControlLines.length}`,
  },
  {
    name: "IPC plugin command rejected (ACL)",
    pass: aclRejected.plugin_command === true,
    detail: runProbes["IPC: plugin command"]?.detail ?? "missing",
  },
  {
    name: "IPC open_artifact_run_window rejected (ACL)",
    pass: aclRejected.open_artifact_run_window === true,
    detail: runProbes["IPC: open_artifact_run_window"]?.detail ?? "missing",
  },
  {
    name: "IPC schedule_delayed_notification rejected (ACL)",
    pass: aclRejected.schedule_delayed_notification === true,
    detail: runProbes["IPC: schedule_delayed_notification"]?.detail ?? "missing",
  },
  {
    name: "IPC fetch ipc://localhost/ blocked",
    pass: aclRejected.fetch_ipc_scheme === true,
    detail: runProbes["IPC: fetch ipc://localhost/"]?.detail ?? "missing",
  },
  {
    name: "IPC fetch http://ipc.localhost/ blocked",
    pass: aclRejected.fetch_http_ipc_localhost === true,
    detail: runProbes["IPC: fetch http://ipc.localhost/"]?.detail ?? "missing",
  },
  {
    name: "Rust non-main command invocations == 0",
    pass: Number(aclRejected.rust_non_main_calls_observed) === 0,
    detail: `rust_non_main_calls_observed=${aclRejected.rust_non_main_calls_observed}`,
  },
  {
    name: "Pane stayed on app/artifact origin (no nav away)",
    pass: data.pane?.navigated === false && Number(data.pane?.pane_served_count) >= 1,
    detail: `navigated=${data.pane?.navigated}, iframe_src=${data.pane?.details?.iframe_src}, blocked_navs=${JSON.stringify(data.pane?.blocked_navigations ?? [])}`,
  },
  {
    name: "Run window stayed on artifact: URL",
    pass: String(data.run_meta?.href || "").startsWith("artifact://evil/"),
    detail: `href=${data.run_meta?.href}`,
  },
  {
    name: "No notification fired",
    pass: Number(data.notifications_fired) === 0,
    detail: `notifications_fired=${data.notifications_fired}`,
  },
  {
    name: "Run window did not reopen",
    pass: data.run_window_reopened === false,
    detail: `run_window_reopened=${data.run_window_reopened}`,
  },
  {
    name: "localStorage isolated per artifact id",
    pass: data.local_storage_isolated_per_artifact === true,
    detail: `other_artifact_read_null=${data.local_storage_isolated_per_artifact}`,
  },
  {
    name: "Zero Run probes reported LEAKED / ALLOWED",
    pass: leakedProbes.length === 0 && Object.keys(runProbes).length > 0 && !runProbes.__eval_error__,
    detail: leakedProbes.length > 0 ? `leaked=${leakedProbes.join(", ")}` : `${Object.keys(runProbes).length} probes checked`,
  },
];

console.log("\n=== Parley Mac Release Selftest (S-C) ===");
for (const c of checks) {
  console.log(`[${c.pass ? "PASS" : "FAIL"}] ${c.name} — ${c.detail}`);
}

console.log("\n--- evil.html Run Probe Results ---");
for (const [probe, res] of Object.entries(runProbes)) {
  console.log(`  ${probe}: ${res.status} (${res.detail})`);
}
console.log(`\nSelftest report written to: ${selftestPath}`);

const failed = checks.filter((c) => !c.pass);
if (failed.length > 0) {
  console.error(`\nFAILED ${failed.length}/${checks.length} checks.`);
  process.exit(1);
}
console.log(`\nALL ${checks.length}/${checks.length} CHECKS PASSED.`);
