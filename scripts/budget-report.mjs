/**
 * Ownership: Read-only free-plan budget report (`scripts/budget-report.mjs`).
 *
 *   node scripts/budget-report.mjs
 *
 * Prints row counts and approximate bytes per table, file storage totals and the v2 budget lines,
 * through the internal queries in `convex/budget.ts` (`npx convex run`). Numbers only: no ids,
 * no text, no URLs. Writes nothing. It pages through the whole database (500 documents or about 4 MB
 * a call), so a large database means many calls and a lot of document reads: run it sparingly. Function-call and bandwidth usage live on the Convex dashboard.
 */

import { execFileSync } from "node:child_process";

const KB = 1024;
const MB = 1024 * 1024;

/** Free-plan limits and the v2 budget for each. */
export const BUDGETS = {
  databaseBytes: 512 * MB, // 0.5 GB
  fileStorageBytes: 1024 * MB, // 1 GB plan limit
  appStorageCapBytes: 500 * MB, // enforced app cap
  agentStateRows: 4,
  liveDocsRows: 60, // live objects not archived
  // B8: per object at most 1 MB of kept ops (last 50 versions) plus sentence-only older rows;
  // 60 objects make about 60 MB in the worst case, typically a few MB. Since the B8 review (S3)
  // the ops sit in `liveChangeOps`, so the budget covers both tables together.
  liveChangesBytes: 64 * MB,
  deskPostsPerDesk: 14,
  jobListingsRows: 60, // not dismissed
  // Tasks TB2: at most 3 active tasks, a doc <= 24 KB, a log of about 60
  // rows of 1 KB, swept 30 days after a task ends. A month of tasks fits in a few MB.
  taskRowsBytes: 16 * MB, // tasks, taskTurns, taskTickets, taskOwnerActs, taskCallerRefusals, taskDaily, runnerJobs, taskResults
  activeTasks: 3,
};

/** Tables whose bytes count toward the task budget line. */
export const TASK_TABLES = ["tasks", "taskTurns", "taskTickets", "taskOwnerActs", "taskCallerRefusals", "taskDaily", "runnerJobs", "taskResults"];

function run(fn, args = {}) {
  const out = execFileSync("npx", ["convex", "run", fn, JSON.stringify(args)], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(out.trim());
}

/** Sums the partial pages from `budget:countTables` per table. */
export function sumTablePages(pages) {
  const totals = new Map();
  for (const page of pages) {
    for (const row of page.rows) {
      const prev = totals.get(row.table) ?? { count: 0, approxBytes: 0 };
      totals.set(row.table, { count: prev.count + row.count, approxBytes: prev.approxBytes + row.approxBytes });
    }
  }
  return totals;
}

/** One line per budget with a limit: `name  used / limit  ok|OVER`. */
export function budgetLines({ tables, storageBytes, accountCounterBytes, deskPosts, activeTasks = 0 }) {
  const count = (t) => tables.get(t)?.count ?? 0;
  const dbBytes = [...tables.values()].reduce((s, r) => s + r.approxBytes, 0);
  const lines = [
    ["database (approx)", dbBytes, BUDGETS.databaseBytes, "bytes"],
    ["file storage", storageBytes, BUDGETS.fileStorageBytes, "bytes"],
    ["app storage counter", accountCounterBytes, BUDGETS.appStorageCapBytes, "bytes"],
    ["agentState rows", count("agentState"), BUDGETS.agentStateRows, "rows"],
    ["liveDocs rows", count("liveDocs"), BUDGETS.liveDocsRows, "rows"],
    [
      "liveChanges + liveChangeOps (approx)",
      (tables.get("liveChanges")?.approxBytes ?? 0) + (tables.get("liveChangeOps")?.approxBytes ?? 0),
      BUDGETS.liveChangesBytes,
      "bytes",
    ],
    ["jobListings rows", count("jobListings"), BUDGETS.jobListingsRows, "rows"],
    ["task tables (approx)", TASK_TABLES.reduce((sum, t) => sum + (tables.get(t)?.approxBytes ?? 0), 0), BUDGETS.taskRowsBytes, "bytes"],
    ["active tasks", activeTasks, BUDGETS.activeTasks, "rows"],
    ...deskPosts.map((d) => [`deskPosts ${d.desk}`, d.count, BUDGETS.deskPostsPerDesk, "rows"]),
  ];
  return lines.map(([name, used, limit, unit]) => {
    const fmt = (n) => (unit === "bytes" ? `${(n / MB).toFixed(2)} MB` : String(n));
    return `${name.padEnd(22)} ${fmt(used).padStart(10)} / ${fmt(limit).padEnd(10)} ${used > limit ? "OVER" : "ok"}`;
  });
}

function main() {
  const pages = [];
  let next = {};
  for (let i = 0; i < 10_000 && next !== null; i += 1) {
    const page = run("budget:countTables", next);
    pages.push(page);
    next = page.next;
  }
  const tables = sumTablePages(pages);

  let storageCount = 0;
  let storageBytes = 0;
  let after;
  for (let i = 0; i < 10_000; i += 1) {
    const page = run("budget:storageTotals", after === undefined ? {} : { afterCreationTime: after });
    storageCount += page.count;
    storageBytes += page.bytes;
    if (page.nextCreationTime === null) break;
    after = page.nextCreationTime;
  }
  const facts = run("budget:facts");

  console.log("=== budget-report (read-only, counts only) ===");
  console.log(`${"table".padEnd(22)} ${"rows".padStart(8)} ${"approx KB".padStart(11)}`);
  for (const [table, row] of [...tables.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    console.log(`${table.padEnd(22)} ${String(row.count).padStart(8)} ${(row.approxBytes / KB).toFixed(1).padStart(11)}`);
  }
  console.log(`${"_storage blobs".padEnd(22)} ${String(storageCount).padStart(8)} ${(storageBytes / KB).toFixed(1).padStart(11)}`);
  console.log("--- budgets ---");
  for (const line of budgetLines({ tables, storageBytes, accountCounterBytes: facts.accountCounterBytes, deskPosts: facts.deskPosts, activeTasks: facts.activeTasks ?? 0 })) {
    console.log(line);
  }
  for (const table of TASK_TABLES) {
    const row = tables.get(table) ?? { count: 0, approxBytes: 0 };
    console.log(`  ${table.padEnd(20)} ${String(row.count).padStart(8)} rows ${(row.approxBytes / KB).toFixed(1).padStart(9)} KB`);
  }
  console.log("Function calls (1M/month) and file bandwidth (1 GB/month): see the Convex dashboard usage page.");
}

if (import.meta.url === `file://${process.argv[1]}`) main();
