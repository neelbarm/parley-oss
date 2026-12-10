// Ownership: The demo live-objects backend. It runs core's own engine (`liveEdit`, `liveAcceptProposal`, `liveScrubTo`, `liveRestore`,
// `liveMarkSeen`) over an in-memory store, so the demo and the tests route, refuse, loose-park and restore exactly as the server does.
// Agents do not act on their own here: seeds are real agent batches run through the engine at fixed minutes (so Loose, proposals, rings
// and requests are genuine), and `demo.agentBatch` lands one more on demand. `?state=live` seeds three objects with Labs on;
// `?state=live-off` seeds the same with Labs off; a plain demo has none and Labs off.
import {
  liveAcceptProposal,
  liveChangeSummary,
  liveEdit,
  liveEmptyDoc,
  liveIdCouldHaveExisted,
  liveLooseSentences,
  liveMarkSeen,
  liveNodeId,
  liveRemovedIdsAfter,
  liveRestore,
  liveScrubTo,
  liveShape,
  liveTallyOps,
  type LiveAgentOp,
  type LiveChange,
  type LiveDoc,
  type LiveEditResult,
  type LiveOwnerOp,
  type ParticipantHandle,
} from "@parley/core";
import { readLaunchParams } from "../../lib/launchParams";
import { DEMO_ROOM_IDS } from "../demoFixtures";
import {
  LiveError,
  type LiveBackend,
  type LiveBatch,
  type LiveCreateInput,
  type LiveHistoryPage,
  type LiveKind,
  type LiveObjectView,
  type LiveProposalRow,
  type LiveRequestRow,
  type LiveShelfEntry,
  type LiveSinceSeen,
  type Unsub,
} from "./types";

const MIN = 60_000;
const SCRUB = 50;
const ROOM_NAMES: Record<string, string> = { [DEMO_ROOM_IDS.main]: "Main", [DEMO_ROOM_IDS.health]: "Health", [DEMO_ROOM_IDS.wealth]: "Wealth", [DEMO_ROOM_IDS.career]: "Career" };

/** The owner's refusals in the owner's words (the server's own sentences; the demo says them the same way). */
const WORDS: Record<string, string> = {
  LIVE_KINDS_OFF: "Maps, boards and lists are switched off until both apps are updated.",
  NOT_FOUND: "That is not here any more.",
  VERSION_TOO_OLD: "That version is older than the ones kept.",
  PROPOSAL_CLOSED: "This proposal is already closed.",
  HASH_MISMATCH: "This is not the proposal you were shown. Reload it and decide again.",
  NOT_LOOSE: "Pick items that are in the Loose tray",
  CANNOT_EDIT: "That agent cannot edit objects by itself. Use Add to map instead.",
  KEPT_FROM_AGENTS: "This is kept from agents. Turn that off first to ask one for help.",
  VALIDATION_ERROR: "That was not shaped right.",
};
const refuse = (code: string, message?: string): never => {
  throw new LiveError(message ?? WORDS[code] ?? "That did not work. Try again.", code);
};

/** Demo-only stand-in for the stored SHA-256 of a proposal's ops JSON (the demo never leaves the page). */
function demoHash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return `demo-${text.length}-${h.toString(16)}`;
}

type Stored = { change: LiveChange; summary: string; createdAt: number; clientId?: string };
type Prop = LiveProposalRow & { status: "open" | "accepted" | "partly" | "rejected" | "stale" | "expired" };
type Obj = {
  id: string;
  roomId: string;
  roomName: string;
  kind: LiveKind;
  title: string;
  doc: LiveDoc;
  stored: Stored[];
  proposals: Prop[];
  requests: LiveRequestRow[];
  removed: Set<string>;
  ownerSeenAt: number | null;
  /** When the rings began (unseen went from empty to not empty); null while none shows. */
  unseenSince: number | null;
  contributors: ParticipantHandle[];
  createdAt: number;
  updatedAt: number;
  lastChangeBy: ParticipantHandle | null;
  lastChangeSummary: string | null;
  replays: Map<string, LiveBatch>;
  /** The ledger's rule: every agent op becomes a proposal. */
  policy?: "open" | "propose_only";
  slug?: string;
};

/** `?state=live-big` (demo only; the hosted build reads no `state`): one map of 500 thoughts, to try the drawn map's limits. */
export const DEMO_BIG_MAP_ID = "demo-live-big";
const BIG_AUTHORS: ParticipantHandle[] = ["owner", "muse", "instinct", "duet", "dots", "owner", "muse"];
const BIG_WORDS = ["Book", "Check", "Ask about", "Compare", "Decide on", "Draft", "Look up", "Cost of", "Order of", "Who goes to"];
const BIG_THINGS = ["the early train", "a table for six", "the museum queue", "tram 28 on the hill", "a quiet hotel", "tickets for Sintra", "the airport transfer", "a rain plan", "the second week", "pastries"];

export type DemoLiveOptions = { enabled?: boolean; seed?: "none" | "all"; /** `?state=live-big`: also the 500-thought map. */ big?: boolean; /** `?state=b10`: Main's ledger, on, with three agents' proposals waiting. */ ledger?: boolean; now?: () => number };

export function createDemoLive(opts: DemoLiveOptions = {}): LiveBackend {
  const clock = opts.now ?? (() => Date.now());
  let enabled = opts.enabled ?? false;
  let seq = 0;
  const objects = new Map<string, Obj>();
  const created = new Map<string, string>();
  const watchers = new Map<string, Set<() => void>>();
  const reqWatchers = new Map<string, Set<() => void>>();
  const enabledWatchers = new Set<(on: boolean) => void>();
  const openedElsewhere = new Map<string, number>();

  const ping = (id: string) => watchers.get(id)?.forEach((f) => f());
  const pingReq = (id: string) => reqWatchers.get(id)?.forEach((f) => f());

  function looseSentences(o: Obj): string[] {
    const byId = new Map(o.doc.nodes.map((n) => [n.id, n]));
    return liveLooseSentences(o.kind, o.doc.loose.flatMap((l) => (byId.get(l.nodeId) ? [{ author: byId.get(l.nodeId)!.author }] : [])));
  }

  /** `live.get.sinceSeen` for the demo: what others did since the rings began (never complete: false here, the demo keeps every op). */
  function sinceSeenOf(o: Obj): LiveSinceSeen | null {
    if (o.doc.unseen.length === 0) return null;
    const since = o.unseenSince ?? o.ownerSeenAt ?? o.createdAt;
    const ringed = new Set(o.doc.unseen);
    const byAuthor = new Map<ParticipantHandle, LiveSinceSeen["byAuthor"][number]>();
    const movedFrom = new Map<string, LiveSinceSeen["movedFrom"][number]>();
    for (const s of o.stored) {
      const c = s.change;
      if (s.createdAt < since || c.author === "owner" || c.acceptedBy === "owner") continue;
      const t = liveTallyOps(c.ops);
      const row = byAuthor.get(c.author) ?? { author: c.author, versions: 0, added: 0, moved: 0, reworded: 0, edited: 0, ticked: 0, unticked: 0, removed: 0 };
      row.versions += 1;
      for (const k of ["added", "moved", "reworded", "edited", "ticked", "unticked", "removed"] as const) row[k] += t[k];
      byAuthor.set(c.author, row);
      for (const op of c.ops) if (op.kind === "move" && ringed.has(op.id) && !movedFrom.has(op.id)) movedFrom.set(op.id, { nodeId: op.id, fromParentId: op.fromParentId, fromText: op.fromParentText, by: c.author });
    }
    return byAuthor.size === 0 ? null : { since, complete: true, byAuthor: [...byAuthor.values()], movedFrom: [...movedFrom.values()] };
  }

  /** Changes by others since the owner last looked, as the shelf's "N new" counts them. */
  function changesSince(o: Obj): number {
    let n = 0;
    for (const s of o.stored) {
      const c = s.change;
      if (s.createdAt <= (o.ownerSeenAt ?? 0) || c.author === "owner" || c.acceptedBy === "owner") continue;
      const t = liveTallyOps(c.ops);
      n += t.added + t.moved + t.reworded + t.edited + t.ticked + t.unticked + t.removed;
    }
    return n;
  }

  function floorOf(o: Obj): number {
    return Math.max(1, o.doc.version - SCRUB + 1);
  }

  function view(o: Obj): LiveObjectView {
    const now = clock();
    return {
      artifact: {
        id: o.id,
        roomId: o.roomId,
        roomName: o.roomName,
        kind: o.kind,
        title: o.title,
        author: "owner",
        policy: o.policy ?? "open",
        ownerOnly: false,
        contributors: [...o.contributors],
        currentVersion: o.doc.version,
        ownerSeenAt: o.ownerSeenAt,
        lastChangeBy: o.lastChangeBy,
        lastChangeSummary: o.lastChangeSummary,
        createdAt: o.createdAt,
        updatedAt: o.updatedAt,
      },
      doc: { ...o.doc, nodes: o.doc.nodes.map((n) => ({ ...n })), unseen: [...o.doc.unseen], loose: o.doc.loose.map((l) => ({ ...l })) },
      looseSentences: looseSentences(o),
      sinceSeen: sinceSeenOf(o),
      changes: o.stored.slice(-SCRUB).map((s) => ({ version: s.change.version, author: s.change.author, summary: s.summary, acceptedBy: s.change.acceptedBy ?? null, createdAt: s.createdAt, hasOps: s.change.version >= floorOf(o) })),
      oldestScrubVersion: Math.max(0, floorOf(o) - 1),
      proposals: o.proposals.filter((p) => p.status === "open" && p.expiresAt > now).map(({ status: _s, ...p }) => ({ ...p })),
    };
  }

  function commit(o: Obj, res: LiveEditResult, opts2: { ownerTouch: boolean; clientId?: string; at?: number }): string | null {
    if (!res.change) return null;
    const at = opts2.at ?? clock();
    const summary = liveChangeSummary(o.kind, res.change);
    const hadRings = o.doc.unseen.length > 0;
    o.doc = res.doc;
    if (!hadRings && o.doc.unseen.length > 0) o.unseenSince = at;
    o.stored.push({ change: res.change, summary, createdAt: at, ...(opts2.clientId ? { clientId: opts2.clientId } : {}) });
    o.removed = new Set(liveRemovedIdsAfter([...o.removed], res.change.patches));
    for (const p of res.change.patches) if (p.before === null && p.after && !o.contributors.includes(p.after.author)) o.contributors.push(p.after.author);
    if (!o.contributors.includes(res.change.author)) o.contributors.push(res.change.author);
    o.updatedAt = at;
    o.lastChangeBy = res.change.author;
    o.lastChangeSummary = summary;
    if (opts2.ownerTouch) o.ownerSeenAt = at;
    return summary;
  }

  function runOwner(o: Obj, ops: LiveOwnerOp[], baseVersion: number | undefined, clientId: string | undefined): LiveBatch {
    if (clientId) {
      const prev = o.replays.get(clientId);
      if (prev) return { ...prev, changed: true, results: [], loose: [] };
    }
    if (baseVersion !== undefined && baseVersion > o.doc.version) refuse("VALIDATION_ERROR", "That batch was made against a version that does not exist yet.");
    const version = o.doc.version + 1;
    const res = liveEdit({
      doc: o.doc,
      actor: "owner",
      ops,
      ...(baseVersion !== undefined ? { baseVersion } : {}),
      newId: (_t, i) => liveNodeId(version, i),
      wasEverInDoc: (id) => o.removed.has(id) && liveIdCouldHaveExisted(id, o.doc.version),
    });
    const summary = commit(o, res, { ownerTouch: true, ...(clientId ? { clientId } : {}) });
    const out: LiveBatch = {
      artifactId: o.id,
      version: o.doc.version,
      changed: res.change !== null,
      summary,
      results: res.results.map((r) => ({ ...r })),
      idMap: Object.entries(res.idMap).map(([tempId, id]) => ({ tempId, id })),
      loose: [...res.loose],
    };
    if (clientId && res.change) o.replays.set(clientId, out);
    ping(o.id);
    return out;
  }

  function get(id: string): Obj {
    const o = objects.get(id);
    if (!o) return refuse("NOT_FOUND");
    return o;
  }

  function make(input: { roomId: string; kind: LiveKind; title: string; at: number; ops?: LiveOwnerOp[]; id?: string }): Obj {
    const id = input.id ?? `demo-live-${++seq}`;
    const o: Obj = {
      id,
      roomId: input.roomId,
      roomName: ROOM_NAMES[input.roomId] ?? "Main",
      kind: input.kind,
      title: input.title,
      doc: liveEmptyDoc(input.kind),
      stored: [],
      proposals: [],
      requests: [],
      removed: new Set(),
      ownerSeenAt: input.at,
      unseenSince: null,
      contributors: ["owner"],
      createdAt: input.at,
      updatedAt: input.at,
      lastChangeBy: "owner",
      lastChangeSummary: null,
      replays: new Map(),
    };
    objects.set(id, o);
    // Version 1 is the owner's creation, with or without a first batch.
    const res = liveEdit({ doc: o.doc, actor: "owner", ops: input.ops ?? [], newId: (_t, i) => liveNodeId(1, i) });
    if (res.change) commit(o, res, { ownerTouch: true, at: input.at });
    else o.doc = { ...o.doc, version: 1 };
    return o;
  }

  /** An agent's batch through the engine: direct ops land ringed, the rest becomes at most one proposal (one open per agent). */
  function agent(o: Obj, author: ParticipantHandle, ops: LiveAgentOp[], at: number, note?: string): void {
    const version = o.doc.version + 1;
    const res = liveEdit({
      doc: o.doc,
      actor: author,
      ops,
      ...(o.policy ? { policy: o.policy } : {}),
      newId: (_t, i) => liveNodeId(version, i),
      wasEverInDoc: (id) => o.removed.has(id) && liveIdCouldHaveExisted(id, o.doc.version),
    });
    commit(o, res, { ownerTouch: false, at });
    if (res.proposal && !o.proposals.some((p) => p.author === author && p.status === "open")) {
      const json = JSON.stringify(res.proposal.ops);
      o.proposals.push({ id: `${o.id}-p${o.proposals.length + 1}`, author, baseVersion: res.doc.version, ops: json, contentHash: demoHash(json), note: note ?? null, createdAt: at, expiresAt: at + 14 * 24 * 60 * MIN, status: "open" });
    }
    for (const r of o.requests) if (r.status === "open" && r.target === author) Object.assign(r, { status: "fulfilled", fulfilledAt: at });
    o.updatedAt = at;
    ping(o.id);
    pingReq(o.id);
  }

  function seedAll(): void {
    const now = clock();
    const at = (min: number) => now - min * MIN;
    // March trip (map, Main): the owner's root branches, Muse and Instinct add, then a branch the owner removed takes Duet's add to Loose.
    const trip = make({
      roomId: DEMO_ROOM_IDS.main,
      kind: "map",
      title: "Lisbon in March",
      at: at(300),
      ops: [
        { op: "add", temp_id: "stay", parent_id: null, text: "Where to stay" },
        { op: "add", temp_id: "food", parent_id: null, text: "Food" },
        { op: "add", temp_id: "costs", parent_id: null, text: "Costs" },
        { op: "add", temp_id: "route", parent_id: null, text: "Route" },
        { op: "add", temp_id: "alfama", parent_id: "stay", text: "Alfama, hill side" },
        { op: "add", temp_id: "pastel", parent_id: "food", text: "Pastéis de nata at Manteigaria" },
      ],
    });
    const idOf = (o: Obj, text: string) => o.doc.nodes.find((n) => n.text === text)!.id;
    trip.ownerSeenAt = at(60);
    agent(trip, "muse", [{ op: "add", temp_id: "m1", parent_id: idOf(trip, "Alfama, hill side"), text: "Check the tram 28 queue before 9" }], at(55));
    // The owner then removes the Route branch; Duet, working from the older version, adds under it, so it goes to Loose.
    const route = trip.doc.nodes.find((n) => n.text === "Route")!;
    runOwner(trip, [{ op: "remove", id: route.id }], undefined, undefined);
    trip.ownerSeenAt = at(40);
    agent(trip, "instinct", [
      { op: "add", temp_id: "i1", parent_id: idOf(trip, "Food"), text: "Time Out Market is loud; book Cervejaria Ramiro instead" },
      { op: "add", temp_id: "i2", parent_id: idOf(trip, "Costs"), text: "Budget 90 euros a day, not 70" },
    ], at(25));
    agent(trip, "duet", [
      { op: "add", temp_id: "d1", parent_id: route.id, text: "Train to Sintra on the Tuesday" },
      { op: "add", temp_id: "d2", parent_id: route.id, text: "Fly in the evening, out before noon" },
    ], at(18));
    // Muse proposes rewording the owner's own node (a proposal against the owner's words: Accept or Keep mine).
    agent(trip, "muse", [{ op: "edit", id: idOf(trip, "Alfama, hill side"), text: "Alfama, hill side, with a lift" }], at(12), "The hill is steep with bags.");
    // A request the owner made, still waiting.
    trip.requests.push({ requestId: `${trip.id}-r1`, target: "duet", kind: "expand", nodeId: idOf(trip, "Costs"), note: null, status: "open", createdAt: at(9), expiresAt: at(9) + 48 * 60 * MIN, fulfilledAt: null, usualGapMs: 60 * MIN });

    // Flat move (board, Wealth): the owner's columns and cards; Muse moved a card, Duet added, Instinct proposes against the owner's card.
    const flat = make({
      roomId: DEMO_ROOM_IDS.wealth,
      kind: "board",
      title: "Flat move",
      at: at(500),
      ops: [
        { op: "add", temp_id: "todo", parent_id: null, text: "To do" },
        { op: "add", temp_id: "doing", parent_id: null, text: "Doing" },
        { op: "add", temp_id: "done", parent_id: null, text: "Done" },
        { op: "add", temp_id: "parked", parent_id: null, text: "Parked" },
        { op: "add", temp_id: "c1", parent_id: "doing", text: "Give notice on the old flat", due: "2026-12-15" },
        { op: "add", temp_id: "c2", parent_id: "todo", text: "Measure the hallway before ordering the wardrobe" },
        { op: "add", temp_id: "c3", parent_id: "todo", text: "Book the van for the 20th" },
        { op: "add", temp_id: "c4", parent_id: "done", text: "Sign the lease" },
        { op: "add", temp_id: "c5", parent_id: "parked", text: "Sell the old sofa" },
      ],
    });
    flat.ownerSeenAt = at(90);
    const col = (title: string) => flat.doc.nodes.find((n) => n.text === title)!.id;
    const card = (text: string) => flat.doc.nodes.find((n) => n.text === text)!.id;
    agent(flat, "muse", [{ op: "move", id: card("Measure the hallway before ordering the wardrobe"), parent_id: col("Doing") }], at(50));
    agent(flat, "duet", [{ op: "add", temp_id: "q", parent_id: col("Doing"), text: "Get three quotes for the movers and put them in one table", due: "2026-12-11" }], at(34));
    agent(flat, "instinct", [{ op: "edit", id: card("Give notice on the old flat"), text: "Give notice by registered post, and keep the receipt" }], at(20), "Notice by email may not count under the lease.");

    // Packing (list, Main): sections and rows, with an agent's rows and a tick.
    const pack = make({
      roomId: DEMO_ROOM_IDS.main,
      kind: "list",
      title: "Packing",
      at: at(700),
      ops: [
        { op: "add", temp_id: "s1", parent_id: null, text: "At the airport", section: true },
        { op: "add", temp_id: "s2", parent_id: null, text: "In the bag", section: true },
        { op: "add", temp_id: "r1", parent_id: "s1", text: "Passport and printed booking" },
        { op: "add", temp_id: "r2", parent_id: "s1", text: "Charger and a plug adapter" },
        { op: "add", temp_id: "r3", parent_id: "s2", text: "Rain jacket" },
        { op: "add", temp_id: "r4", parent_id: "s2", text: "Walking shoes" },
      ],
    });
    pack.ownerSeenAt = at(120);
    runOwner(pack, [{ op: "edit", id: pack.doc.nodes.find((n) => n.text === "Passport and printed booking")!.id, done: true }], undefined, undefined);
    pack.ownerSeenAt = at(100);
    agent(pack, "duet", [
      { op: "add", temp_id: "d1", parent_id: pack.doc.nodes.find((n) => n.text === "At the airport")!.id, text: "Download the plan, read aloud, for the flight" },
      { op: "add", temp_id: "d2", parent_id: pack.doc.nodes.find((n) => n.text === "In the bag")!.id, text: "Travel insurance card" },
    ], at(30));
    if (opts.ledger) seedLedger(at);
    for (const o of objects.values()) o.replays.clear();
  }

  /** Main's room ledger (a list, `propose_only`): the owner's rows in the five fixed sections, and one waiting proposal each from Muse, Instinct and Duet. */
  function seedLedger(at: (min: number) => number): void {
    const led = make({
      id: "demo-ledger",
      roomId: DEMO_ROOM_IDS.main,
      kind: "list",
      title: "Ledger",
      at: at(900),
      ops: [
        { op: "add", temp_id: "s1", parent_id: null, text: "Purpose", section: true },
        { op: "add", temp_id: "s2", parent_id: null, text: "Decisions", section: true },
        { op: "add", temp_id: "s3", parent_id: null, text: "Who is doing what", section: true },
        { op: "add", temp_id: "s4", parent_id: null, text: "Open questions", section: true },
        { op: "add", temp_id: "s5", parent_id: null, text: "Facts to remember", section: true },
        { op: "add", temp_id: "r1", parent_id: "s1", text: "Keep the NAS backup boring: nightly, tested every month, no Docker." },
        { op: "add", temp_id: "r2", parent_id: "s2", text: "Restic over SFTP, run by a launchd agent on the Mac." },
        { op: "add", temp_id: "r3", parent_id: "s2", text: "Time Machine stays on for 30 days." },
        { op: "add", temp_id: "r4", parent_id: "s3", text: "Duet writes the script. Instinct reads the logs every morning." },
        { op: "add", temp_id: "r5", parent_id: "s4", text: "Does the NAS wake in time for the 02:00 run?" },
        { op: "add", temp_id: "r6", parent_id: "s5", text: "The NAS answers SFTP about 40 seconds after sleep." },
        { op: "add", temp_id: "r7", parent_id: "s5", text: "A year of nightly snapshots needs about 2 TB." },
      ],
    });
    led.policy = "propose_only";
    led.slug = "ledger";
    led.ownerSeenAt = at(80);
    const row = (text: string) => led.doc.nodes.find((n) => n.text === text)!.id;
    agent(led, "muse", [{ op: "add", temp_id: "m1", parent_id: row("Decisions"), text: "Keep 14 daily, 8 weekly and 6 monthly snapshots." }], at(41), "The monthly ones cost almost nothing.");
    agent(led, "instinct", [{ op: "edit", id: row("Time Machine stays on for 30 days."), text: "Time Machine stays on for 30 days, then goes off once two restore drills pass." }], at(33));
    agent(led, "duet", [{ op: "add", temp_id: "d1", parent_id: row("Open questions"), text: "Who restores first if the Mac dies while the owner is travelling?" }], at(27));
  }

  /** 10 branches of 7 thoughts, each with 6 below it: 500 nodes. Built straight into the doc, since a real map stops at 300. */
  function seedBig(): void {
    const at = clock() - 90 * MIN;
    const nodes: LiveDoc["nodes"] = [];
    const unseen: string[] = [];
    let n = 0;
    const add = (parentId: string | null, order: number, depth: number): string => {
      const i = n++;
      const id = `big-${i}`;
      const author = depth === 1 ? "owner" : BIG_AUTHORS[i % BIG_AUTHORS.length]!;
      const text = `${BIG_WORDS[i % BIG_WORDS.length]!} ${BIG_THINGS[(i * 3) % BIG_THINGS.length]!}${i % 17 === 0 ? ", and what it does to the rest of the week if it slips" : ""}`;
      nodes.push({ id, parentId, order, text, author, createdV: 1 });
      if (author !== "owner" && i % 9 === 0) unseen.push(id);
      return id;
    };
    for (let a = 0; a < 10; a++) {
      const top = add(null, a + 1, 1);
      for (let b = 0; b < 7; b++) {
        const mid = add(top, b + 1, 2);
        for (let c = 0; c < 6; c++) add(mid, c + 1, 3);
      }
    }
    const o: Obj = {
      id: DEMO_BIG_MAP_ID,
      roomId: DEMO_ROOM_IDS.main,
      roomName: "Main",
      kind: "map",
      title: "Everything about the move",
      doc: { kind: "map", version: 1, nodes, unseen, loose: [] },
      stored: [],
      proposals: [],
      requests: [],
      removed: new Set(),
      ownerSeenAt: at,
      unseenSince: at,
      contributors: ["owner", "muse", "instinct", "duet", "dots"],
      createdAt: at,
      updatedAt: at,
      lastChangeBy: "muse",
      lastChangeSummary: null,
      replays: new Map(),
    };
    objects.set(o.id, o);
  }

  if ((opts.seed ?? "none") === "all") seedAll();
  if (opts.big) seedBig();

  const backend: LiveBackend = {
    mode: "demo",
    watchEnabled: (cb) => {
      enabledWatchers.add(cb);
      cb(enabled);
      return () => void enabledWatchers.delete(cb);
    },
    setEnabled: async (on) => {
      enabled = on;
      enabledWatchers.forEach((f) => f(enabled));
      return enabled;
    },
    watchObject: (id, cb) => {
      const push = () => cb(objects.has(id) ? view(objects.get(id)!) : null);
      const set = watchers.get(id) ?? new Set<() => void>();
      watchers.set(id, set);
      set.add(push);
      push();
      return () => void set.delete(push);
    },
    watchRequests: (id, cb) => {
      const push = () => {
        const o = objects.get(id);
        const now = clock();
        cb(o ? o.requests.map((r) => ({ ...r, status: r.status === "open" && r.expiresAt <= now ? "expired" : r.status })) : []);
      };
      const set = reqWatchers.get(id) ?? new Set<() => void>();
      reqWatchers.set(id, set);
      set.add(push);
      push();
      return () => void set.delete(push);
    },
    create: async (input: LiveCreateInput) => {
      if (!enabled) refuse("LIVE_KINDS_OFF");
      const title = input.title.replace(/\s+/gu, " ").trim();
      if (!title || title.length > 120) refuse("VALIDATION_ERROR", "A title is one line of plain text, 1 to 120 characters.");
      // A retried create (same clientId) returns the object it made.
      const prior = input.clientId ? created.get(input.clientId) : undefined;
      if (prior && objects.has(prior)) return { artifactId: prior, version: objects.get(prior)!.doc.version, changed: true, summary: objects.get(prior)!.stored[0]?.summary ?? null, results: [], idMap: [], loose: [] };
      const o = make({ roomId: input.roomId ?? DEMO_ROOM_IDS.main, kind: input.kind, title, at: clock(), ...(input.ops ? { ops: input.ops } : {}) });
      if (input.clientId) created.set(input.clientId, o.id);
      return { artifactId: o.id, version: o.doc.version, changed: true, summary: o.stored[0]?.summary ?? null, results: [], idMap: [], loose: [] };
    },
    edit: async (id, baseVersion, ops, clientId) => runOwner(get(id), ops, baseVersion, clientId),
    markOpened: async (id) => {
      const o = objects.get(id);
      // Not a live object (a document): remembered, so the demo shelf takes it off the table.
      if (!o) {
        openedElsewhere.set(id, clock());
        return;
      }
      o.ownerSeenAt = clock();
      ping(id);
    },
    markSeen: async (id, nodeIds) => {
      const o = get(id);
      o.doc = liveMarkSeen(o.doc, nodeIds);
      if (o.doc.unseen.length === 0) o.unseenSince = null;
      if (!nodeIds) o.ownerSeenAt = clock();
      ping(id);
    },
    reattach: async (id, nodeIds, parentId, clientId) => {
      const o = get(id);
      const prev = o.replays.get(clientId);
      if (prev) return { ...prev, changed: true, results: [], loose: [] };
      const loose = new Set(o.doc.loose.map((l) => l.nodeId));
      if (nodeIds.length === 0 || nodeIds.some((n) => !loose.has(n))) refuse("NOT_LOOSE");
      return runOwner(o, nodeIds.map((n) => ({ op: "move" as const, id: n, parent_id: parentId })), undefined, clientId);
    },
    discardLoose: async (id, nodeIds, clientId) => {
      const o = get(id);
      const prev = o.replays.get(clientId);
      if (prev) return { ...prev, changed: true, results: [], loose: [] };
      const loose = o.doc.loose.map((l) => l.nodeId);
      const ids = nodeIds ?? loose;
      if (ids.length === 0 || ids.some((n) => !loose.includes(n))) refuse("NOT_LOOSE");
      return runOwner(o, ids.map((n) => ({ op: "remove" as const, id: n })), undefined, clientId);
    },
    restore: async (id, version, clientId) => {
      const o = get(id);
      const prev = o.replays.get(clientId);
      if (prev) return { artifactId: id, version: prev.version, restoredFrom: version, summary: prev.summary ?? "" };
      const target = liveScrubTo(o.doc, o.stored.filter((s) => s.change.version >= floorOf(o)).map((s) => s.change), version);
      if (!target || version < Math.max(0, floorOf(o) - 1)) refuse("VERSION_TOO_OLD");
      const { doc, change } = liveRestore(o.doc, target!);
      const at = clock();
      const summary = liveChangeSummary(o.kind, change);
      o.doc = doc;
      o.stored.push({ change, summary, createdAt: at, clientId });
      o.removed = new Set(liveRemovedIdsAfter([...o.removed], change.patches));
      o.updatedAt = at;
      o.ownerSeenAt = at;
      o.lastChangeBy = "owner";
      o.lastChangeSummary = summary;
      o.replays.set(clientId, { artifactId: id, version: doc.version, changed: true, summary, results: [], idMap: [], loose: [] });
      ping(id);
      return { artifactId: id, version: doc.version, restoredFrom: version, summary };
    },
    history: async (id, beforeVersion): Promise<LiveHistoryPage> => {
      const o = get(id);
      const before = beforeVersion ?? o.doc.version + 1;
      const rows = o.stored.filter((s) => s.change.version < before).sort((a, b) => b.change.version - a.change.version);
      const page = rows.slice(0, SCRUB);
      return {
        changes: page.map((s) => ({ version: s.change.version, author: s.change.author, summary: s.summary, acceptedBy: s.change.acceptedBy ?? null, createdAt: s.createdAt, ops: s.change.version >= floorOf(o) ? JSON.stringify(s.change) : null })),
        oldestScrubVersion: Math.max(0, floorOf(o) - 1),
        isDone: rows.length <= SCRUB,
      };
    },
    resolveProposal: async (proposalId, contentHash, decision, items) => {
      const o = [...objects.values()].find((x) => x.proposals.some((p) => p.id === proposalId));
      const p = o?.proposals.find((x) => x.id === proposalId);
      if (!o || !p) return refuse("NOT_FOUND", "Proposal not found");
      if (p.status !== "open") refuse("PROPOSAL_CLOSED", `This proposal is already ${p.status}.`);
      if (contentHash !== p.contentHash) refuse("HASH_MISMATCH");
      const now = clock();
      if (p.expiresAt <= now) {
        p.status = "expired";
        ping(o.id);
        return { status: "expired", version: null, acceptedItems: [], summary: null, results: [] };
      }
      if (decision === "reject" || (items !== undefined && items.length === 0)) {
        p.status = "rejected";
        o.ownerSeenAt = now;
        ping(o.id);
        return { status: "rejected", version: null, acceptedItems: [], summary: null, results: [] };
      }
      const ops = JSON.parse(p.ops ?? "[]") as LiveAgentOp[];
      if (items) {
        const seen = new Set<number>();
        for (const i of items) {
          if (!Number.isInteger(i) || i < 0 || i >= ops.length || seen.has(i)) refuse("VALIDATION_ERROR", `items must be distinct indexes from 0 to ${ops.length - 1}`);
          seen.add(i);
        }
      }
      const version = o.doc.version + 1;
      const res = liveAcceptProposal({ doc: o.doc, proposer: p.author, ops, ...(items ? { items } : {}), newId: (_t, i) => liveNodeId(version, i) });
      const acceptedItems = res.results.filter((r) => r.route === "direct").map((r) => r.index).sort((a, b) => a - b);
      const results = res.results.map((r) => ({ ...r }));
      if (!res.change) {
        p.status = "stale";
        o.ownerSeenAt = now;
        ping(o.id);
        return { status: "stale", version: null, acceptedItems: [], summary: null, results };
      }
      const summary = commit(o, res, { ownerTouch: true });
      p.status = acceptedItems.length === ops.length ? "accepted" : "partly";
      ping(o.id);
      return { status: p.status, version: o.doc.version, acceptedItems, summary, results };
    },
    createRequest: async ({ artifactId, target, kind, nodeId }) => {
      const o = get(artifactId);
      if (target === "dots" || target === "host") refuse("CANNOT_EDIT");
      const open = o.requests.find((r) => r.status === "open" && r.target === target && r.kind === kind && (r.nodeId ?? null) === (nodeId ?? null));
      if (open) return { requestId: open.requestId, created: false, expiresAt: open.expiresAt };
      const at = clock();
      const row: LiveRequestRow = { requestId: `${o.id}-r${o.requests.length + 1}`, target, kind, nodeId: nodeId ?? null, note: null, status: "open", createdAt: at, expiresAt: at + 48 * 60 * MIN, fulfilledAt: null };
      o.requests.push(row);
      pingReq(o.id);
      return { requestId: row.requestId, created: true, expiresAt: row.expiresAt };
    },
    cancelRequest: async (requestId) => {
      for (const o of objects.values()) {
        const r = o.requests.find((x) => x.requestId === requestId);
        if (r && r.status === "open") {
          r.status = "cancelled";
          pingReq(o.id);
        }
      }
    },
    askAbout: async ({ artifactId }) => {
      const o = get(artifactId);
      o.ownerSeenAt = clock();
    },
    demo: {
      shelf: (): LiveShelfEntry[] =>
        [...objects.values()].map((o) => ({
          id: o.id,
          roomId: o.roomId,
          roomName: o.roomName,
          kind: o.kind,
          title: o.title,
          author: "owner" as const,
          contributors: [...o.contributors],
          updatedAt: o.updatedAt,
          version: o.doc.version,
          shape: liveShape(o.doc),
          changesSinceSeen: changesSince(o),
          ...(o.slug ? { slug: o.slug } : {}),
          openProposals: o.proposals.filter((p) => p.status === "open" && p.expiresAt > clock()).length,
          lastChangeAt: o.stored.length ? o.stored[o.stored.length - 1]!.createdAt : null,
          lastChangeBy: o.lastChangeBy,
          ownerSeenAt: o.ownerSeenAt,
        })),
      opened: () => openedElsewhere,
      withdrawOpen: (id) => {
        const o = objects.get(id);
        if (!o) return;
        o.proposals = o.proposals.filter((p) => p.status !== "open");
        ping(id);
      },
      agentBatch: (id, author, ops, note) => agent(get(id), author, ops, clock(), note),
      reset: () => {
        objects.clear();
        created.clear();
        openedElsewhere.clear();
        seq = 0;
        if ((opts.seed ?? "none") === "all") seedAll();
        if (opts.big) seedBig();
      },
    },
  };
  return backend;
}

let shared: LiveBackend | null = null;

/** The one demo backend for the app, seeded from the launch state (`?state=live`, `?state=live-off`). */
export function getDemoLive(): LiveBackend {
  if (!shared) {
    const st = readLaunchParams().demoState;
    shared = createDemoLive({ seed: st === "live" || st === "live-off" || st === "live-big" || st === "b10" ? "all" : "none", enabled: st === "live" || st === "live-big" || st === "b10", ledger: st === "b10", big: st === "live-big" });
  }
  return shared;
}

export type { Unsub };
