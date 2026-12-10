/**
 * Ownership: Test harness for the pure task module: builds tasks and plays turns and owner actions the
 * way TB2's mutations will (tickets, log, daily counts), with no Convex.
 */

import {
  taskApplyTurn,
  taskCreateState,
  taskStart,
  taskValidateCreate,
  type TaskCreateInput,
  type TaskLogEntry,
  type TaskNewTicket,
  type TaskOwnerResult,
  type TaskState,
  type TaskTicket,
  type TaskTurnInput,
  type TaskTurnOutcome,
} from "../tasks";

export const T0 = Date.parse("2026-12-10T14:00:00Z");

export class TaskSim {
  state: TaskState;
  tickets: TaskTicket[] = [];
  log: TaskLogEntry[] = [];
  now: number;
  daily = { total: 0, byAgent: {} as Record<string, number> };
  flags: Record<string, { paused?: boolean; muted?: boolean }> = {};
  roomPaused = false;
  /** Tests that make many refusals on one ticket on purpose keep it open (the cancel rule has its own test). */
  keepTickets = false;
  applied = 0;
  refused = 0;
  dropped = 0;
  private nextId = 1;
  private key = 1;

  constructor(input: Partial<TaskCreateInput> & { members: TaskCreateInput["members"] }, now = T0) {
    const full: TaskCreateInput = { title: "Lisbon plan", goal: "Plan Lisbon in March under a thousand", type: "work", ...input };
    const check = taskValidateCreate(full);
    if (!check.ok) throw new Error(`bad create: ${check.code}`);
    this.now = now;
    this.state = taskCreateState(full, check.settings, check.lead, now);
  }

  start(): this {
    this.owner(taskStart(this.state, this.now, 0));
    return this;
  }

  open(): TaskTicket[] {
    return this.tickets.filter((t) => t.status === "open");
  }

  ticketOf(p: string): TaskTicket | undefined {
    return this.open().find((t) => t.participant === p);
  }

  addTickets(news: readonly TaskNewTicket[]): void {
    for (const n of news) {
      this.tickets.push({ ...n, id: `t${this.nextId++}`, status: "open", refusals: 0, createdAt: this.now });
    }
  }

  cancel(ids: readonly string[], status: "cancelled" | "expired" = "cancelled"): void {
    for (const t of this.tickets) if (ids.includes(t.id) && t.status === "open") t.status = status;
  }

  owner(r: TaskOwnerResult): TaskOwnerResult {
    if (r.ok) {
      this.state = r.state;
      this.log.push(...r.log);
      this.cancel(r.cancelTickets);
      this.addTickets(r.newTickets);
    }
    return r;
  }

  /** Plays a turn for `actor` with its open ticket (or `ticketId`), advancing the clock past the pace floor. */
  turn(actor: string, body: Partial<TaskTurnInput> = {}, opts: { ticketId?: string; advanceMs?: number; seed?: number | null } = {}): TaskTurnOutcome {
    this.now += opts.advanceMs ?? 25_000;
    const ticket = opts.ticketId !== undefined ? (this.tickets.find((t) => t.id === opts.ticketId) ?? null) : (this.ticketOf(actor) ?? null);
    const input: TaskTurnInput = {
      task_id: "task1",
      ticket_id: ticket?.id ?? opts.ticketId ?? "none",
      idempotency_key: `k${this.key++}`,
      ...body,
    };
    const out = taskApplyTurn(this.state, input, {
      now: this.now,
      actor,
      via: "mcp",
      ticket,
      openTickets: this.open(),
      memberFlags: this.flags,
      roomPaused: this.roomPaused,
      daily: this.daily,
      councilSeed: opts.seed === undefined ? 7 : opts.seed,
    });
    if (!out.ok) {
      this.refused += 1;
      // A test that keeps tickets on purpose also keeps the task running.
      this.state = this.keepTickets && out.cancelTicket ? { ...this.state, logN: out.logN } : out.state;
      if (out.log) this.log.push(out.log);
      if (ticket && out.ticketWindow) {
        ticket.refusalWindowStart = out.ticketWindow.start;
        ticket.refusalWindowCount = out.ticketWindow.count;
      }
      if (ticket && out.ticketRefusals !== null) {
        ticket.refusals = out.ticketRefusals;
        if (out.cancelTicket && !this.keepTickets) ticket.status = "cancelled";
      }
      return out;
    }
    this.applied += 1;
    if (out.chain === "dropped") this.dropped += 1;
    this.state = out.state;
    this.log.push(...out.log);
    const closing = this.tickets.find((t) => t.id === out.closeTicket.id);
    if (closing) closing.status = out.closeTicket.status;
    this.cancel(out.cancelTickets);
    for (const m of out.mergeTickets) {
      const t = this.tickets.find((x) => x.id === m.ticketId);
      if (t) t.more = [...(t.more ?? []), m.add];
    }
    this.addTickets(out.newTickets);
    if (out.closeTicket.status === "used") {
      this.daily = { total: this.daily.total + 1, byAgent: { ...this.daily.byAgent, [actor]: (this.daily.byAgent[actor] ?? 0) + 1 } };
    }
    return out;
  }
}

export function members(...handles: string[]): TaskCreateInput["members"] {
  return handles.map((participant) => ({ participant }));
}
