/**
 * Ownership: Convex scheduled cron jobs (`convex/crons.ts`).
 * Triggers Today brief refresh at 06:00 and 22:00 America/New_York (DST-safe via NY hour check).
 * The brief can be switched off without a deploy: `settings.todayBriefCronOff` (B5), checked by
 * `runTodayCron`. Cron registration is static, so the flag lives in the handler, not here.
 */

import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Runs at UTC hours 02, 03 (22:00 EDT/EST) and 10, 11 (06:00 EDT/EST);
// `runTodayCron` filters to exact 06:00 / 22:00 America/New_York and deduplicates by slotKey.
crons.cron(
  "today-brief-ny-morning-evening",
  "0 2,3,10,11 * * *",
  internal.hostActions.runTodayCron,
  {},
);

// Removes expired abandoned uploads and deletes their unreferenced storage blobs.
crons.interval(
  "cleanup-abandoned-uploads",
  { minutes: 15 },
  internal.uploads.cleanupExpiredUploads,
  {},
);

// Connections housekeeping: expired OAuth states, 30-day tool-call log, 48 h device calendar context.
crons.interval(
  "cleanup-connections",
  { minutes: 30 },
  internal.connections.cleanupExpired,
  {},
);

// Question cards: marks open questions past 72 hours as expired (reads already treat them so).
crons.interval(
  "expire-questions",
  { hours: 1 },
  internal.questions.expireOpenQuestions,
  {},
);

// Audit #7: owner requests (`extract_due`) past their 48 h expiry are closed.
crons.interval(
  "expire-requests",
  { hours: 1 },
  internal.requests.expireOpenRequests,
  {},
);

// B9: open proposals past their 14 days are closed as expired (the proposer sees it in check_in).
crons.interval(
  "expire-proposals",
  { hours: 1 },
  internal.proposals.expireOpenProposals,
  {},
);

// B10: content proposal blobs are retained for 7 days after resolution, then swept and uncounted.
crons.interval(
  "cleanup-resolved-proposal-blobs",
  { hours: 1 },
  internal.proposals.cleanupResolvedProposalBlobs,
  {},
);

// Tasks TB2: tickets, runner jobs and act records of tasks ended 30 days ago, and old daily counters
// (at most 5 tasks a run). Stall and deadline timers are scheduled functions, never a scan here.
crons.cron(
  "sweep-ended-tasks",
  "45 8 * * *",
  internal.tasks.sweepEnded,
  {},
);

// Tasks TB6: finished room replies over 2 days old and old runner day counters (bounded per run).
crons.cron(
  "sweep-runner-jobs",
  "50 8 * * *",
  internal.runner.sweep,
  {},
);

// Audit #18: deletes blobs over a day old that nothing references (at most 100 a run). Live
// report-only check before enabling: 143 blobs, 0 orphans.
crons.cron(
  "sweep-orphan-blobs",
  "30 8 * * *",
  internal.storageReconcile.sweepOrphanBlobs,
  {},
);

export default crons;
