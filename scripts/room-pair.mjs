/**
 * Ownership: Owner CLI device pairing helper (`pnpm room:pair`).
 * Pairs a CLI device against the deployed Convex Owner API and writes
 * `.local/cli-session.json` (mode 0600) without printing tokens.
 */

import path from "node:path";
import { CLI_SESSION_PATH, pairCliDevice } from "./lib/owner-client.mjs";

const name = process.argv.slice(2).join(" ").trim() || "Parley CLI";
const session = await pairCliDevice(name);
console.log(
  `Paired CLI device "${session.name}" (${session.deviceId}) -> ${path.relative(process.cwd(), CLI_SESSION_PATH)} (mode 0600).`,
);
