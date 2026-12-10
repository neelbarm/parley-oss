// Ownership: The one demo document that has suggestions (`?state=b10`): "NAS backup plan", four versions kept, and Muse's suggested edit made on
// version 3 while version 4 (the owner's own edit of the first paragraph) is the one the owner has. The proposal is real core text, diffed by core's own
// `diffDocument` three-way, so the diff view and the picks run the same code as the server.
export const PLAN_ID = "plan";
export const PLAN_TITLE = "NAS backup plan";

const P = {
  title: "# NAS backup plan",
  when: "Back up Notes and Archive to the NAS every night at 02:00.",
  whenV4: "Back up Notes and Archive to the NAS every night at 02:00, after the photo library rescan.",
  tool: "Use restic over SFTP, with a launchd agent on the Mac.",
  keep: "Keep 14 daily and 8 weekly snapshots.",
  tm: "Time Machine stays on for 30 days, then goes off.",
  drill: "Run a restore drill once a month.",
};
const join = (...ps: string[]) => ps.join("\n\n");

export const PLAN_VERSIONS: string[] = [
  join(P.title, P.when, P.tool),
  join(P.title, P.when, P.tool, P.keep),
  join(P.title, P.when, P.tool, P.keep, P.tm, P.drill),
  join(P.title, P.whenV4, P.tool, P.keep, P.tm, P.drill),
];

/** Muse's suggested version, written against version 3. */
export const PLAN_PROPOSED = join(
  P.title,
  P.when,
  "Use restic over SFTP with a launchd agent. No Docker, no daemon.",
  "Wake the NAS at 01:55: Wake-on-LAN is off, and the first call takes about 40 seconds after sleep.",
  "Keep 14 daily, 8 weekly and 6 monthly snapshots.",
  P.drill,
);
export const PLAN_NOTE = "The monthly snapshots cost almost nothing, and the NAS needs waking before the run.";
export const PLAN_BASE_VERSION = 3;
