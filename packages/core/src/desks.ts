/**
 * Ownership: Desk posts (`packages/core/src/desks.ts`).
 * The payload each desk accepts from its keeper (Growth, News, Jobs), the plain-text and address
 * checks, and the small summaries Today shows. Pure: nothing here fetches an address. A News or
 * Jobs address is only ever checked and stored; a client shows its host and opens it through the
 * confirm sheet after the owner taps.
 */

import { z } from "zod";
import { DECEPTIVE_CHARS_RE } from "./connections";
import { DESK_KEYS, type DeskKey } from "./constants";
import { checkItemLine, isValidDayKey } from "./today";

export function isDeskKey(value: unknown): value is DeskKey {
  return typeof value === "string" && (DESK_KEYS as readonly string[]).includes(value);
}

export const DESK_LIMITS = {
  /** 5 rule 7: at most this many posts a day per desk (New York day). */
  postsPerDay: 4,
  /** 3.2 `deskPosts`: the newest this many are kept per desk. */
  postsKept: 14,
  /** 3.2 `deskPosts.payload`: validated JSON, at most 8 KB. */
  payloadBytes: 8 * 1024,
  growthLeadChars: 160,
  growthNoteChars: 400,
  meterLabelChars: 80,
  newsItemsMin: 1,
  newsItemsMax: 7,
  headlineChars: 120,
  whyChars: 160,
  jobsSentenceChars: 160,
  jobsListingsMax: 20,
  roleChars: 120,
  companyChars: 120,
  placeChars: 80,
  fitChars: 160,
  urlChars: 300,
  /** 3.2 `jobListings`: at most this many that the owner has not dismissed. */
  jobsOpenMax: 60,
} as const;

// ---------------------------------------------------------------------------------------------
// Addresses. Checked and normalised, never fetched.
// ---------------------------------------------------------------------------------------------

export type DeskUrlResult = { ok: true; url: string; host: string } | { ok: false; reason: string };

const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/**
 * A desk address must be `https://host/path` and nothing more: no credentials, no port, no query
 * string, no fragment. A bad address is refused, never rewritten (silently dropping a query would
 * change where the link goes). The host must be a public-looking name, not an IP address or a bare
 * word like `localhost`. The stored form is `https://` + the lower-case host + the path.
 */
export function checkDeskUrl(raw: unknown): DeskUrlResult {
  if (typeof raw !== "string" || raw.length === 0) return { ok: false, reason: "needs an address" };
  if (raw.length > DESK_LIMITS.urlChars) {
    return { ok: false, reason: `must be at most ${DESK_LIMITS.urlChars} characters` };
  }
  // Printable ASCII only (no spaces); so a look-alike letter or hidden character cannot pass.
  if (!/^[\x21-\x7e]+$/.test(raw) || DECEPTIVE_CHARS_RE.test(raw)) {
    return { ok: false, reason: "must be a plain address with no spaces or hidden characters" };
  }
  if (!/^https:\/\//i.test(raw)) return { ok: false, reason: "must start with https://" };
  if (/[?#@\\]/.test(raw)) {
    return { ok: false, reason: "must be the host and path only: no credentials, query string or fragment" };
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, reason: "is not a valid address" };
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    return { ok: false, reason: "must be the host and path only: no credentials, query string or fragment" };
  }
  if (parsed.port !== "" || /^[^/]*:\d*$/.test(raw.slice("https://".length).split("/")[0] ?? "")) {
    return { ok: false, reason: "must not name a port" };
  }
  const host = parsed.hostname.toLowerCase();
  if (host.includes(":") || IPV4_RE.test(host) || !HOST_RE.test(host)) {
    return { ok: false, reason: "must use a site name, not an IP address or a private name" };
  }
  const url = `https://${host}${parsed.pathname}`;
  if (url.length > DESK_LIMITS.urlChars) {
    return { ok: false, reason: `must be at most ${DESK_LIMITS.urlChars} characters` };
  }
  return { ok: true, url, host };
}

// ---------------------------------------------------------------------------------------------
// Payloads.
// ---------------------------------------------------------------------------------------------

const meterSchema = z
  .object({
    done: z.number().int().min(0).max(1_000_000),
    total: z.number().int().min(1).max(1_000_000),
    label: z.string().max(400),
  })
  .strict();

const growthSchema = z
  .object({
    lead: z.string().max(4000),
    meter: meterSchema.optional(),
    note: z.string().max(4000).optional(),
    plan_artifact_id: z.string().min(1).max(64).optional(),
  })
  .strict();

const newsItemSchema = z
  .object({ headline: z.string().max(4000), why: z.string().max(4000), url: z.string().max(4000) })
  .strict();
const newsSchema = z.object({ items: z.array(newsItemSchema).max(100) }).strict();

const jobListingSchema = z
  .object({
    role: z.string().max(4000),
    company: z.string().max(4000),
    place: z.string().max(4000).optional(),
    fit: z.string().max(4000).optional(),
    closes_day: z.string().max(40).optional(),
    url: z.string().max(4000),
  })
  .strict();
const jobsSchema = z
  .object({ sentence: z.string().max(4000), listings: z.array(jobListingSchema).max(200).optional() })
  .strict();

export type GrowthPayload = {
  lead: string;
  meter?: { done: number; total: number; label: string };
  note?: string;
  plan_artifact_id?: string;
};
export type NewsPayload = { items: Array<{ headline: string; why: string; url: string }> };
export type JobListingInput = {
  role: string;
  company: string;
  place?: string;
  fit?: string;
  closes_day?: string;
  url: string;
};
export type JobsPayload = { sentence: string; listings: JobListingInput[] };

export type DeskPayload =
  | { desk: "growth"; payload: GrowthPayload }
  | { desk: "news"; payload: NewsPayload }
  | { desk: "jobs"; payload: JobsPayload };

export type DeskParse = { ok: true; value: DeskPayload } | { ok: false; reason: string };

function bad(reason: string): { ok: false; reason: string } {
  return { ok: false, reason };
}

/** One visible line, at most `max` characters, not blank. */
function line(label: string, text: string, max: number): string | null {
  if (text.trim().length === 0) return `${label} must not be blank`;
  if (text.length > max) return `${label} must be at most ${max} characters`;
  const why = checkItemLine(text);
  return why ? `${label} ${why}` : null;
}

/** Plain text that may run over several lines (a note): no hidden or control characters. */
function paragraph(label: string, text: string, max: number): string | null {
  if (text.trim().length === 0) return `${label} must not be blank`;
  if (text.length > max) return `${label} must be at most ${max} characters`;
  if (DECEPTIVE_CHARS_RE.test(text)) return `${label} contains hidden or control characters`;
  return null;
}

function firstError(...checks: Array<string | null>): string | null {
  for (const c of checks) if (c) return c;
  return null;
}

/**
 * Validates one desk post. `body` is the payload (for REST, the request body; for MCP, the tool
 * arguments). A `desk` field is accepted only when it names the same desk. Nothing is fetched and
 * nothing is rewritten except the address (host in lower case); text is kept as sent.
 */
export function parseDeskPost(desk: unknown, body: unknown): DeskParse {
  if (!isDeskKey(desk)) return bad("desk must be growth, news or jobs");
  if (body === null || typeof body !== "object" || Array.isArray(body)) return bad("expected an object");
  const { desk: bodyDesk, ...rest } = body as Record<string, unknown>;
  if (bodyDesk !== undefined && bodyDesk !== desk) return bad(`desk in the body ("${String(bodyDesk)}") does not match ${desk}`);

  if (desk === "growth") {
    const p = growthSchema.safeParse(rest);
    if (!p.success) return bad(zodReason(p.error));
    const d = p.data;
    const err = firstError(
      line("lead", d.lead, DESK_LIMITS.growthLeadChars),
      d.note !== undefined ? paragraph("note", d.note, DESK_LIMITS.growthNoteChars) : null,
      d.meter ? line("meter.label", d.meter.label, DESK_LIMITS.meterLabelChars) : null,
      d.meter && d.meter.done > d.meter.total ? "meter.done must not be more than meter.total" : null,
    );
    if (err) return bad(err);
    const payload: GrowthPayload = {
      lead: d.lead,
      ...(d.meter ? { meter: d.meter } : {}),
      ...(d.note !== undefined ? { note: d.note } : {}),
      ...(d.plan_artifact_id !== undefined ? { plan_artifact_id: d.plan_artifact_id } : {}),
    };
    return { ok: true, value: { desk, payload } };
  }

  if (desk === "news") {
    const p = newsSchema.safeParse(rest);
    if (!p.success) return bad(zodReason(p.error));
    const { items } = p.data;
    if (items.length < DESK_LIMITS.newsItemsMin || items.length > DESK_LIMITS.newsItemsMax) {
      return bad(`items must hold ${DESK_LIMITS.newsItemsMin} to ${DESK_LIMITS.newsItemsMax} entries (you sent ${items.length})`);
    }
    const out: NewsPayload["items"] = [];
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i]!;
      const err = firstError(
        line(`items[${i}].headline`, it.headline, DESK_LIMITS.headlineChars),
        line(`items[${i}].why`, it.why, DESK_LIMITS.whyChars),
      );
      if (err) return bad(err);
      const url = checkDeskUrl(it.url);
      if (!url.ok) return bad(`items[${i}].url ${url.reason}`);
      out.push({ headline: it.headline, why: it.why, url: url.url });
    }
    return { ok: true, value: { desk, payload: { items: out } } };
  }

  const p = jobsSchema.safeParse(rest);
  if (!p.success) return bad(zodReason(p.error));
  const d = p.data;
  const sentenceErr = line("sentence", d.sentence, DESK_LIMITS.jobsSentenceChars);
  if (sentenceErr) return bad(sentenceErr);
  const listings = d.listings ?? [];
  if (listings.length > DESK_LIMITS.jobsListingsMax) {
    return bad(`listings must hold at most ${DESK_LIMITS.jobsListingsMax} entries (you sent ${listings.length})`);
  }
  const out: JobListingInput[] = [];
  for (let i = 0; i < listings.length; i += 1) {
    const it = listings[i]!;
    const err = firstError(
      line(`listings[${i}].role`, it.role, DESK_LIMITS.roleChars),
      line(`listings[${i}].company`, it.company, DESK_LIMITS.companyChars),
      it.place !== undefined ? line(`listings[${i}].place`, it.place, DESK_LIMITS.placeChars) : null,
      it.fit !== undefined ? line(`listings[${i}].fit`, it.fit, DESK_LIMITS.fitChars) : null,
      it.closes_day !== undefined && !isValidDayKey(it.closes_day)
        ? `listings[${i}].closes_day must be a day as YYYY-MM-DD`
        : null,
    );
    if (err) return bad(err);
    const url = checkDeskUrl(it.url);
    if (!url.ok) return bad(`listings[${i}].url ${url.reason}`);
    out.push({
      role: it.role,
      company: it.company,
      ...(it.place !== undefined ? { place: it.place } : {}),
      ...(it.fit !== undefined ? { fit: it.fit } : {}),
      ...(it.closes_day !== undefined ? { closes_day: it.closes_day } : {}),
      url: url.url,
    });
  }
  return { ok: true, value: { desk, payload: { sentence: d.sentence, listings: out } } };
}

function zodReason(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "invalid payload";
  const path = issue.path.length > 0 ? issue.path.join(".") : "payload";
  return issue.code === "unrecognized_keys"
    ? `${path}: unknown field ${(issue as unknown as { keys: string[] }).keys.join(", ")}`
    : `${path}: ${issue.message}`;
}

// ---------------------------------------------------------------------------------------------
// What is stored, and what Today shows of it.
// ---------------------------------------------------------------------------------------------

/**
 * The JSON kept in `deskPosts.payload`. Jobs keeps the sentence only: its listings live in
 * `jobListings` and nowhere that Today, Needs you or a count reads (10.3).
 */
export function storedDeskPayload(post: DeskPayload): string {
  return JSON.stringify(post.desk === "jobs" ? { sentence: post.payload.sentence } : post.payload);
}

export type DeskSummary =
  | {
      kind: "growth";
      lead: string;
      meter: { done: number; total: number; label: string } | null;
      note: string | null;
      planArtifactId: string | null;
    }
  | { kind: "news"; headlines: Array<{ headline: string; why: string; host: string }>; total: number }
  | { kind: "jobs"; sentence: string };

/** Today's reading of the latest post, or null when the stored JSON is not a valid post. */
export function summarizeDeskPost(desk: DeskKey, storedPayload: string): DeskSummary | null {
  let raw: unknown;
  try {
    raw = JSON.parse(storedPayload);
  } catch {
    return null;
  }
  if (raw === null || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (desk === "jobs") {
    return typeof o.sentence === "string" ? { kind: "jobs", sentence: o.sentence } : null;
  }
  if (desk === "growth") {
    if (typeof o.lead !== "string") return null;
    const m = o.meter as { done?: unknown; total?: unknown; label?: unknown } | undefined;
    const meter =
      m && typeof m.done === "number" && typeof m.total === "number" && typeof m.label === "string"
        ? { done: m.done, total: m.total, label: m.label }
        : null;
    return {
      kind: "growth",
      lead: o.lead,
      meter,
      note: typeof o.note === "string" ? o.note : null,
      planArtifactId: typeof o.plan_artifact_id === "string" ? o.plan_artifact_id : null,
    };
  }
  if (!Array.isArray(o.items)) return null;
  const items = (o.items as Array<Record<string, unknown>>).filter(
    (it) => typeof it.headline === "string" && typeof it.why === "string" && typeof it.url === "string",
  );
  return {
    kind: "news",
    total: items.length,
    headlines: items.slice(0, 3).map((it) => ({
      headline: it.headline as string,
      why: it.why as string,
      host: hostOf(it.url as string),
    })),
  };
}

/** The host of a stored address, for display ("example.com"); empty if it does not parse. */
export function hostOf(url: string): string {
  const m = /^https:\/\/([^/]+)/.exec(url);
  return m ? m[1]! : "";
}
