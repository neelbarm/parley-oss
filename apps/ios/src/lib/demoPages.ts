// Ownership: Whether the demo-only pages (`app/task-card.tsx`, `app/result-reader.tsx`: fixed demo text, no backend) are served. They are for
// looking at and shooting a local or preview build with `?demo=1`; the hosted build (the owner's live web app) never serves them.
import { readLaunchParams } from "./launchParams";
import { HOSTED_WEB } from "./webStore";

export function demoPagesAllowed(): boolean {
  return !HOSTED_WEB && readLaunchParams().demo;
}
