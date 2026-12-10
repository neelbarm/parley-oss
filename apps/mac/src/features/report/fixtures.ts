// Ownership: test and demo fixtures for the result reader — the real NAS text from design/directions/v6/present/compare.html.
export { NAS_FULL_TEXT } from "../../data/demo/nasText";

/** The text exactly as Muse filed it: no summary, no key figures, no power line, no total. */
export const NAS_TODAY_TEXT = `Nightly Mac-to-NAS backup plan

Outline:
1. What to back up: the Mac home folder, photos, and documents, every night.
2. Where it goes: a dedicated backup share on the NAS over the local network.
3. How it runs: an incremental sync after midnight, waking the Mac if it is asleep.
4. Safety net: keep several versions, verify each run, and alert on any failure.
5. Proof it works: test a full restore once a month and record the result.

Rough costs (USD):
- 2-bay NAS enclosure: about $300-350.
- Two 4TB NAS-rated drives: about $380-400 total, roughly 4TB usable mirrored (RAID 1).
- Software: built-in Time Machine over SMB at no extra cost.`;

export const NAS_CREDITED = [{ handle: "instinct", name: "Instinct" }];
