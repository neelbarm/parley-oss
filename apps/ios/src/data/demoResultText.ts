// Ownership: Demo text (made up for the demo, two variants) for the demo galleries and the web shots: a result as an agent
// files it without guidance, and the same text written under the agent guidance (a summary line and Key figures).
const OUTLINE = `Outline:
1. What to back up: the Mac home folder, photos, and documents, every night.
2. Where it goes: a dedicated backup share on the NAS over the local network.
3. How it runs: an incremental sync after midnight, waking the Mac if it is asleep.
4. Safety net: keep several versions, verify each run, and alert on any failure.
5. Proof it works: test a full restore once a month and record the result.`;

export const NAS_TODAY = `Nightly Mac-to-NAS backup plan

${OUTLINE}

Rough costs (USD):
- 2-bay NAS enclosure: about $300-350.
- Two 4TB NAS-rated drives: about $380-400 total, roughly 4TB usable mirrored (RAID 1).
- Software: built-in Time Machine over SMB at no extra cost.`;

export const NAS_FULL = `Nightly Mac-to-NAS backup plan

Summary: Back the Mac up to a mirrored two-bay NAS every night, keep several versions, and prove it with a monthly restore.

Key figures:
- Upfront: about $680-750
- Power: about $15-30 a year
- Usable space: 4 TB mirrored

${OUTLINE}

Rough costs (USD), from Instinct:
- 2-bay NAS enclosure: about $300-350.
- Two 4TB NAS-rated drives: about $380-400 total, roughly 4TB usable mirrored (RAID 1).
- Software: built-in Time Machine over SMB at no extra cost.
- Power: about $15-30 a year.
- Total upfront: about $680-750.`;
