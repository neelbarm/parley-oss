/**
 * Ownership: "Keep from agents" CLI (`pnpm agent:keep <artifactId> on|off`), until the apps have
 * the switch (MAC10/WEB10). Uses the owner session the way the other owner scripts do (read from
 * the repo's local files by `owner-client.mjs`); the session is never printed.
 *
 *   pnpm agent:keep <artifactId> on    keep this artifact from every agent
 *   pnpm agent:keep <artifactId> off   let agents in its room read it again
 *   pnpm agent:keep <artifactId>       show whether it is kept
 */

import { api } from "../convex/_generated/api.js";
import { getOwnerClient } from "./lib/owner-client.mjs";

const [artifactId, mode] = process.argv.slice(2);
if (!artifactId || !/^[a-z0-9]{10,64}$/.test(artifactId) || (mode !== undefined && mode !== "on" && mode !== "off")) {
  console.error("Usage: pnpm agent:keep <artifactId> [on|off]");
  process.exit(1);
}

const { client, sessionToken } = await getOwnerClient();
try {
  if (mode === undefined) {
    const state = await client.query(api.artifacts.agentAccess, { sessionToken, artifactId });
    if (!state) {
      console.error("No such artifact.");
      process.exit(1);
    }
    console.log(state.keepFromAgents ? "Kept from agents." : "Agents in its room can read it.");
  } else {
    const res = await client.mutation(api.artifacts.setKeepFromAgents, { sessionToken, artifactId, keep: mode === "on" });
    console.log(res.keepFromAgents ? "Kept from agents: no agent can list, read or edit it." : "Agents in its room can read it again.");
  }
} catch (err) {
  // Never echo the request (it carries the session); the server's message is enough.
  const message = err && typeof err === "object" && "data" in err && err.data && typeof err.data === "object" ? err.data.message : null;
  console.error(`Failed: ${message ?? "the server refused the change."}`);
  process.exit(1);
}
