// Ownership: the live Alerts port — `today.get` (one subscription: needs, due today, timed to-dos, the Jobs desk's room) and
// `push.quietHours`, `push.setQuietHours`, `push.status`, `push.setPreviews` over the one ConvexClient. Every answer is parsed
// tolerantly; one that does not parse is ignored, never guessed at. Errors reach the screen only as the server's readable sentence.
import type { ConvexClient } from "convex/browser";
import { z } from "zod";
import type { AlertFeed, AlertSettings, AlertsPort, QuietHoursView } from "../alerts/types";
import { isSessionError, m, q, readableError } from "./convexApi";

const ref = {
  today: q("today:get"),
  quietHours: q("push:quietHours"),
  setQuietHours: m("push:setQuietHours"),
  status: q("push:status"),
  setPreviews: m("push:setPreviews"),
} as const;

/** One approval row (MAC13). A row that does not read is dropped; a list that does not read is no list. */
const approvalSchema = z.object({ id: z.string(), roomId: z.string(), agent: z.string(), title: z.string() });
const approvalsSchema = z
  .array(z.unknown())
  .transform((rows) => rows.flatMap((r) => {
    const p = approvalSchema.safeParse(r);
    return p.success ? [p.data] : [];
  }))
  .optional()
  .catch(undefined);

const feedSchema = z
  .object({
    needs: z.object({ count: z.number(), approvals: approvalsSchema }).passthrough(),
    dueOpenCount: z.number(),
    desks: z.array(z.object({ key: z.string(), roomId: z.string().nullable().catch(null) }).passthrough()).catch([]),
    due: z
      .array(
        z
          .object({
            id: z.string(),
            status: z.string(),
            dueAt: z.number().nullable(),
            allDay: z.boolean().catch(false),
            filedBy: z.string(),
            text: z.string().catch(""),
          })
          .passthrough(),
      )
      .catch([]),
  })
  .passthrough();

const quietSchema = z.object({ startMin: z.number(), endMin: z.number(), isDefault: z.boolean() }).passthrough();
const statusSchema = z.object({ previews: z.boolean() }).passthrough();

export type LiveAlertsHost = {
  client: () => ConvexClient | null;
  args: (extra?: Record<string, unknown>) => Record<string, unknown>;
  /** The session ended (an UNAUTHORIZED answer). */
  onSessionInvalid: () => void;
};

export class LiveAlerts implements AlertsPort {
  constructor(private readonly host: LiveAlertsHost) {}

  private async call(kind: "query" | "mutation", fn: (typeof ref)[keyof typeof ref], extra: Record<string, unknown> = {}): Promise<unknown> {
    const client = this.host.client();
    if (!client) throw new Error("Can't reach Parley right now.");
    try {
      return kind === "query"
        ? await client.query(fn as typeof ref.today, this.host.args(extra))
        : await client.mutation(fn as typeof ref.setPreviews, this.host.args(extra));
    } catch (err) {
      if (isSessionError(err)) this.host.onSessionInvalid();
      throw new Error(readableError(err), { cause: err });
    }
  }

  watchFeed(dayKey: string, cb: (feed: AlertFeed) => void): () => void {
    const client = this.host.client();
    if (!client || typeof client.onUpdate !== "function") return () => undefined;
    return client.onUpdate(
      ref.today as typeof ref.today,
      this.host.args({ dayKey }),
      (raw) => {
        const p = feedSchema.safeParse(raw);
        if (!p.success) return;
        const d = p.data;
        cb({
          needs: d.needs.count,
          dueToday: d.dueOpenCount,
          jobsRoomId: d.desks.find((x) => x.key === "jobs")?.roomId ?? null,
          due: d.due.flatMap((row) =>
            row.status === "open" && row.dueAt !== null && !row.allDay ? [{ id: row.id, dueAt: row.dueAt, filedBy: row.filedBy, text: row.text }] : [],
          ),
          ...(d.needs.approvals !== undefined ? { approvals: d.needs.approvals } : {}),
        });
      },
      (err) => {
        if (isSessionError(err)) this.host.onSessionInvalid();
      },
    );
  }

  async getSettings(): Promise<AlertSettings> {
    const [quiet, status] = await Promise.all([this.call("query", ref.quietHours), this.call("query", ref.status)]);
    const qh = quietSchema.safeParse(quiet);
    const st = statusSchema.safeParse(status);
    if (!qh.success || !st.success) throw new Error("Something went wrong. Try again.");
    return { quietHours: { startMin: qh.data.startMin, endMin: qh.data.endMin, isDefault: qh.data.isDefault }, previews: st.data.previews };
  }

  async setQuietHours(quiet: { startMin: number; endMin: number } | null): Promise<QuietHoursView> {
    const raw = await this.call("mutation", ref.setQuietHours, { quietHours: quiet === null ? null : { startMin: quiet.startMin, endMin: quiet.endMin } });
    const p = quietSchema.safeParse(raw);
    if (!p.success) throw new Error("Something went wrong. Try again.");
    return { startMin: p.data.startMin, endMin: p.data.endMin, isDefault: p.data.isDefault };
  }

  async setPreviews(on: boolean): Promise<boolean> {
    const raw = await this.call("mutation", ref.setPreviews, { previews: on });
    const p = statusSchema.safeParse(raw);
    if (!p.success) throw new Error("Something went wrong. Try again.");
    return p.data.previews;
  }
}
