/**
 * Ownership: Owner CLI for the live task check (TA1): `pnpm task:live <command>`.
 * Uses the paired CLI owner session; never prints the session or any token.
 *
 *   on                                   switch tasks on
 *   start <room> "<title>" "<goal>" <lead> <member>... [--done "a|b|c"]   create and start a task (members include the lead);
 *                                        --done sets the owner's finish line (up to 5 lines, split on "|")
 *   council <room> "<title>" "<question>" <chair> <member>... [--done "a|b"]   start a council (sealed answers, anonymous critiques, the chair's verdict)
 *   close <taskId>                       close the open council round now (names who was absent)
 *   continue <taskId>                    continue a paused task or open the next council round
 *   status <taskId>                      show the task's state, steps and recent log
 *   stop <taskId>                        stop the task
 *   off                                  switch tasks off
 */

import { randomBytes } from "node:crypto";
import { api } from "../convex/_generated/api.js";
import { getOwnerClient } from "./lib/owner-client.mjs";
import { takeDoneFlag } from "./lib/done-flag.mjs";

const [cmd, ...given] = process.argv.slice(2);
let rest = given;
let doneWhen;
try {
  ({ args: rest, doneWhen } = takeDoneFlag(given));
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
const usage = `Usage:
  pnpm task:live on | off
  pnpm task:live start <room slug or name> "<title>" "<goal>" <lead> <member>... [--done "a|b|c"]
  pnpm task:live council <room slug or name> "<title>" "<question>" <chair> <member>... [--done "a|b|c"]
  pnpm task:live close <taskId> | continue <taskId>
  pnpm task:live status <taskId>
  pnpm task:live stop <taskId>`;
if (!cmd) {
  console.error(usage);
  process.exit(1);
}

const { client, sessionToken } = await getOwnerClient();
const q = (fn, a = {}) => client.query(fn, { sessionToken, ...a });
const m = (fn, a = {}) => client.mutation(fn, { sessionToken, ...a });
const cid = (tag) => `cli_task_${tag}_${Date.now()}_${randomBytes(4).toString("hex")}`;

async function findRoom(key) {
  const rooms = await q(api.rooms.list);
  const k = key.toLowerCase();
  const room = rooms.find((r) => r.slug?.toLowerCase() === k || r.name?.toLowerCase() === k);
  if (!room) throw new Error(`No room "${key}". Rooms: ${rooms.map((r) => r.slug ?? r.name).join(", ")}`);
  return room;
}

function printTask(page) {
  const t = page?.task;
  if (!t) return console.log("No such task.");
  console.log(`${t.title} — ${t.status}${t.waitReason ? ` (${t.waitReason})` : ""}`);
  console.log(`turns ${t.turnsUsed ?? "?"}/${t.turnsMax ?? "?"}, writes ${t.writesUsed ?? "?"}/${t.writesMax ?? "?"}`);
  if (t.council) {
    const c = t.council;
    const left = Math.max(0, Math.round((c.phaseEndsAt - Date.now()) / 60000));
    console.log(`council: round ${c.phase} of 3, chair ${c.chair}, ${left} min left${c.waitingForRound ? ", waiting for you to open the next round" : ""}`);
    for (const [i, r] of (c.rounds ?? []).entries()) console.log(`  round ${i + 1}: answered ${r.answered.join(", ") || "nobody"}${r.absent?.length ? `; absent ${r.absent.join(", ")}` : ""}`);
  }
  const checks = t.result?.checks ?? [];
  for (const [i, line] of (t.doneWhen ?? []).entries()) {
    const c = checks.find((x) => x.n === i + 1);
    const state = c === undefined ? "not checked" : c.met ? "met" : "not met";
    // The note is the agent's own words: printed as theirs, one line, cut short.
    console.log(`  done when ${i + 1}: ${line} — ${state}${c?.note ? ` (${t.result.by}'s note: ${String(c.note).replace(/\s+/g, " ").slice(0, 120)})` : ""}`);
  }
  for (const s of t.steps ?? []) console.log(`  [${s.status}] ${s.title ?? s.text ?? s.id}${s.owner ? ` — ${s.owner}` : ""}`);
  const log = page.log ?? [];
  for (const row of log.slice(-12)) {
    const who = row.actor ?? row.author ?? "";
    const what = row.kind ?? row.type ?? "";
    const text = typeof row.text === "string" ? row.text.slice(0, 160) : "";
    console.log(`  #${row.n ?? ""} ${who} ${what}${text ? `: ${text}` : ""}`);
  }
}

if (cmd === "on" || cmd === "off") {
  await m(api.tasks.setEnabled, { enabled: cmd === "on" });
  const { enabled } = await q(api.tasks.enabled);
  console.log(`Tasks are ${enabled ? "ON" : "OFF"}.`);
} else if (cmd === "start") {
  const [roomKey, title, goal, lead, ...others] = rest;
  if (!roomKey || !title || !goal || !lead) {
    console.error(usage);
    process.exit(1);
  }
  const room = await findRoom(roomKey);
  const members = [...new Set([lead, ...others])].map((participant) => ({ participant }));
  const created = await m(api.tasks.create, {
    clientId: cid("create"),
    roomId: room.id,
    title,
    goal,
    members,
    lead,
    deadlineMs: 3 * 3_600_000,
    ...(doneWhen ? { doneWhen } : {}),
  });
  await m(api.tasks.start, { clientId: cid("start"), taskId: created.taskId });
  console.log(`Started task ${created.taskId} in ${room.slug ?? room.name} with ${members.map((x) => x.participant).join(", ")} (lead ${lead}).${doneWhen ? ` Done when: ${doneWhen.length} lines.` : ""}`);
} else if (cmd === "council") {
  const [roomKey, title, goal, chair, ...others] = rest;
  if (!roomKey || !title || !goal || !chair || others.length === 0) {
    console.error(usage);
    process.exit(1);
  }
  const room = await findRoom(roomKey);
  const members = [...new Set([chair, ...others])].map((participant) => ({ participant }));
  const created = await m(api.tasks.create, {
    clientId: cid("create"),
    roomId: room.id,
    title,
    goal,
    members,
    lead: chair,
    type: "council",
    deadlineMs: 8 * 3_600_000,
    ...(doneWhen ? { doneWhen } : {}),
  });
  await m(api.tasks.start, { clientId: cid("start"), taskId: created.taskId });
  console.log(`Started council ${created.taskId} in ${room.slug ?? room.name} with ${members.map((x) => x.participant).join(", ")} (chair ${chair}).`);
} else if (cmd === "close") {
  await m(api.tasks.closeCouncilRound, { clientId: cid("close"), taskId: rest[0] });
  console.log("Round closed.");
} else if (cmd === "continue") {
  await m(api.tasks.continue, { clientId: cid("continue"), taskId: rest[0] });
  console.log("Continued.");
} else if (cmd === "status") {
  printTask(await q(api.tasks.get, { taskId: rest[0] }));
} else if (cmd === "stop") {
  await m(api.tasks.stop, { clientId: cid("stop"), taskId: rest[0] });
  console.log("Stopped.");
} else {
  console.error(usage);
  process.exit(1);
}
