/**
 * Ownership: Owner message CLI (`pnpm room:say "<text>"`).
 * Posts an owner message via the authenticated Owner API (`api.messages.send`).
 */

import { randomBytes } from "node:crypto";
import { api } from "../convex/_generated/api.js";
import { getOwnerClient } from "./lib/owner-client.mjs";

const text = process.argv.slice(2).join(" ").trim();
if (!text) {
  console.error('Usage: pnpm room:say "<message text>"');
  process.exit(1);
}

const { client, sessionToken } = await getOwnerClient();
const clientId = `cli_${Date.now()}_${randomBytes(6).toString("hex")}`;

const result = await client.mutation(api.messages.send, {
  sessionToken,
  text,
  clientId,
  via: "cli",
});

const mentionsLabel =
  result.mentions.length > 0
    ? ` (mentions: ${result.mentions.map((m) => `@${m}`).join(", ")})`
    : "";
console.log(`Posted owner message #${result.seq}${mentionsLabel}`);
