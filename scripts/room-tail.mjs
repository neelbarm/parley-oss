/**
 * Ownership: Owner room reader CLI (`pnpm room:tail [limit]`).
 * Reads recent room messages via the authenticated Owner API (`api.messages.feed`).
 */

import { api } from "../convex/_generated/api.js";
import { getOwnerClient } from "./lib/owner-client.mjs";

const limitArg = process.argv[2] ? Number(process.argv[2]) : 50;
const limit =
  Number.isInteger(limitArg) && limitArg > 0 && limitArg <= 100
    ? limitArg
    : 50;

const { client, sessionToken } = await getOwnerClient();
const result = await client.query(api.messages.feed, {
  sessionToken,
  limit,
});

if (result.roomPaused) {
  console.log("[ROOM PAUSED]");
}

if (result.messages.length === 0) {
  console.log("(room is empty)");
  process.exit(0);
}

for (const msg of result.messages) {
  const time = new Date(msg.createdAt).toISOString();
  const artifactTag = msg.artifactId
    ? ` [artifact:${msg.artifactId} v${msg.artifactVersion ?? 1}]`
    : "";
  const controlTag = msg.hasControlChars ? " [CONTROL_CHARS]" : "";
  console.log(
    `[#${msg.seq}] ${msg.author} (${msg.authorType}, via=${msg.via}, hop=${msg.hop}) ${time}${artifactTag}${controlTag}: ${msg.text}`,
  );
}
