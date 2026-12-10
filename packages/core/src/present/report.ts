/**
 * Ownership: The result presentation parse (`packages/core/src/present/report.ts`).
 * A pure function turns the lead's plain text into typed blocks, a preview of at most 900 bytes for the
 * room card, and the fixed notes the lead reads in a dry run. It never emits markup, runs no model and
 * reads no clock or random input. Nothing is computed: a figure is shown because the lead wrote it.
 *
 * Choices this parser makes (each is pinned by a test):
 * - A paragraph that Parley must not let pass as its own line carries `quoted: true`; the client draws
 *   the existing `quotedLine` words before it. The words are not in the data, so the nothing-lost check holds.
 * - Text written before an amount ("free, then $5 a month") is `lead`, drawn with the note, so the
 *   leaves stay in the order the lead wrote them.
 * - A ledger row from a numbered list keeps its `marker`.
 * - A fence's info string (` ```json `) is kept as the first line of the code block.
 * - The dry run says "no total" for a ledger of three or more rows, two or more with an amount.
 * - Key figures are read only when that section comes first (after the title and lede).
 */

import { z } from "zod";
import { TASK_COPY } from "../copy";
import { parleyMarkers } from "../tasks/result";
import { taskClip } from "../tasks/text";
import { inspectUntrustedText } from "../text";

// ---------------------------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------------------------

export const amountSchema = z
  .object({ qualifier: z.string().min(1).optional(), figure: z.string().min(1), unit: z.string().min(1).optional() })
  .strict();
export type Amount = z.infer<typeof amountSchema>;

export const spanSchema = z.object({ t: z.enum(["text", "strong", "code"]), text: z.string() }).strict();
export type Span = z.infer<typeof spanSchema>;

const paraSchema = z.object({ type: z.literal("para"), spans: z.array(spanSchema), quoted: z.literal(true).optional() }).strict();
const pointsSchema = z
  .object({
    type: z.literal("points"),
    ordered: z.boolean(),
    items: z
      .array(z.object({ marker: z.string().min(1).max(3).optional(), label: z.string().min(1).optional(), spans: z.array(spanSchema) }).strict())
      .min(1)
      .max(60),
  })
  .strict();
const ledgerSchema = z
  .object({
    type: z.literal("ledger"),
    rows: z
      .array(
        z
          .object({
            marker: z.string().min(1).max(3).optional(),
            label: z.string().min(1),
            lead: z.string().min(1).optional(),
            amount: amountSchema.optional(),
            note: z.string().min(1).optional(),
            total: z.boolean(),
          })
          .strict(),
      )
      .min(1)
      .max(60),
  })
  .strict();
const tableSchema = z
  .object({
    type: z.literal("table"),
    headers: z.array(z.string()).min(2).max(6),
    rows: z.array(z.array(z.string())).max(40),
  })
  .strict()
  .refine((t) => t.rows.every((r) => r.length === t.headers.length), "every row is as wide as the header");
const codeSchema = z.object({ type: z.literal("code"), text: z.string() }).strict();
export const rblockSchema = z.union([paraSchema, pointsSchema, ledgerSchema, tableSchema, codeSchema]);
export type RBlock = z.infer<typeof rblockSchema>;

export const headingSchema = z
  .object({
    text: z.string().min(1),
    unit: z.string().min(1).optional(),
    credit: z.object({ handle: z.string().min(1), words: z.string().min(1) }).strict().optional(),
  })
  .strict();
export type Heading = z.infer<typeof headingSchema>;

export const sectionSchema = z.object({ heading: headingSchema.optional(), blocks: z.array(rblockSchema) }).strict();
export type Section = z.infer<typeof sectionSchema>;

export const figureSchema = z
  .object({ label: z.string().min(1), lead: z.string().min(1).optional(), amount: amountSchema, note: z.string().min(1).optional() })
  .strict();
export type Figure = z.infer<typeof figureSchema>;

export const DIAGNOSTIC_CODES = ["LIST_PARAS", "TABLE_PARAS", "NOT_PROMOTED", "CREDIT_UNMATCHED", "PLAIN_HIDDEN", "PLAIN_ERROR"] as const;
/** Why the parse did less than it could. Only the dry-run notes read these; clients ignore them. */
export const diagnosticSchema = z
  .object({ code: z.enum(DIAGNOSTIC_CODES), text: z.string().optional(), count: z.number().int().optional() })
  .strict();
export type Diagnostic = z.infer<typeof diagnosticSchema>;

export const reportSchema = z
  .object({
    title: z.string().min(1).optional(),
    /** One short paragraph the lead wrote under the title (or a "Summary:" line). Parley never writes one. */
    lede: z.string().min(1).optional(),
    /** The marker of a "Summary:" line, kept so nothing the lead wrote is lost. */
    ledeMarker: z.string().min(1).optional(),
    figuresHeading: z.string().min(1).optional(),
    /** `figures[0]` is the headline figure; `figures[1..3]` are the fact chips. */
    figures: z.array(figureSchema).max(4),
    sections: z.array(sectionSchema).max(25),
    plain: z.boolean(),
    diagnostics: z.array(diagnosticSchema).max(40).optional(),
  })
  .strict();
export type Report = z.infer<typeof reportSchema>;

export const PREVIEW_MAX_BYTES = 900;
export const contentsKindSchema = z.enum(["points", "lines", "rows", "text"]);
export type ContentsKind = z.infer<typeof contentsKindSchema>;
const previewFigureSchema = z
  .object({ label: z.string().min(1).max(24), amount: amountSchema, note: z.string().min(1).max(16).optional() })
  .strict();
export const previewSchema = z
  .object({
    title: z.string().min(1).max(80).optional(),
    lede: z.string().min(1).max(280).optional(),
    figures: z.array(previewFigureSchema).max(4),
    contents: z.array(z.object({ heading: z.string().min(1).max(32), kind: contentsKindSchema, count: z.number().int().min(0) }).strict()).max(3),
    /** The first headed section's first point, for the thumbnail's first tile. */
    first: z
      .object({
        heading: z.string().min(1).max(32),
        point: z.object({ label: z.string().min(1).max(40).optional(), text: z.string().max(80) }).strict(),
      })
      .strict()
      .optional(),
    /** Headed sections beyond `contents`: "and 2 more". */
    more: z.number().int().min(1).optional(),
  })
  .strict();
export type Preview = z.infer<typeof previewSchema>;

export const presentationSchema = z
  .object({
    title: z.string().optional(),
    figures: z.number().int().min(0),
    sections: z.array(z.object({ heading: z.string(), kind: contentsKindSchema, count: z.number().int().min(0) }).strict()),
    notes: z.array(z.string()).max(6),
  })
  .strict();
export type Presentation = z.infer<typeof presentationSchema>;

export type ReportContext = { credited: readonly { handle: string; name: string }[] };

// ---------------------------------------------------------------------------------------------
// Letters (the nothing-lost check)
// ---------------------------------------------------------------------------------------------

/** The text with everything that is not a letter or a digit removed. */
export function lettersOf(text: string): string {
  return text.replace(/[^\p{L}\p{N}]/gu, "");
}

function spansText(spans: readonly Span[]): string {
  let out = "";
  for (const s of spans) out += s.text;
  return out;
}

/** Every string leaf of the report in reading order, reduced to letters and digits. */
export function reportLetters(report: Report): string {
  const parts: string[] = [];
  const add = (s: string | undefined) => {
    if (s !== undefined) parts.push(s);
  };
  const amount = (a: Amount | undefined) => {
    if (a === undefined) return;
    add(a.qualifier);
    add(a.figure);
    add(a.unit);
  };
  add(report.title);
  add(report.ledeMarker);
  add(report.lede);
  add(report.figuresHeading);
  for (const f of report.figures) {
    add(f.label);
    add(f.lead);
    amount(f.amount);
    add(f.note);
  }
  for (const s of report.sections) {
    if (s.heading !== undefined) {
      add(s.heading.text);
      add(s.heading.unit);
      add(s.heading.credit?.words);
    }
    for (const b of s.blocks) {
      if (b.type === "para") add(spansText(b.spans));
      else if (b.type === "points") {
        for (const it of b.items) {
          add(it.marker);
          add(it.label);
          add(spansText(it.spans));
        }
      } else if (b.type === "ledger") {
        for (const r of b.rows) {
          add(r.marker);
          add(r.label);
          add(r.lead);
          amount(r.amount);
          add(r.note);
        }
      } else if (b.type === "table") {
        for (const h of b.headers) add(h);
        for (const row of b.rows) for (const c of row) add(c);
      } else add(b.text);
    }
  }
  return lettersOf(parts.join(" "));
}

// ---------------------------------------------------------------------------------------------
// Small text helpers (all linear; no pattern here has a nested repeat)
// ---------------------------------------------------------------------------------------------

const LINE_END_RE = /\r\n|\r|\n/;
const MAX_LINE = 2000;
const MAX_SECTIONS = 24;
const MAX_ITEMS = 60;
const MAX_LABEL = 48;
const MAX_HEADING = 60;
const MAX_TITLE = 80;
const MAX_LEDE = 280;

function isLetterOrDigit(c: string | undefined): boolean {
  return c !== undefined && /[\p{L}\p{N}]/u.test(c);
}

/** `. `, `? ` or `! ` inside the line, or one of them at its end. */
function hasSentenceEnd(s: string): boolean {
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if ((c === "." || c === "?" || c === "!") && (i === s.length - 1 || s[i + 1] === " ")) return true;
  }
  return false;
}

/** `**x**` is strong and a backtick pair is code; everything else is the characters written. */
function parseSpans(text: string): Span[] {
  const spans: Span[] = [];
  let buf = "";
  const flush = () => {
    if (buf.length > 0) {
      spans.push({ t: "text", text: buf });
      buf = "";
    }
  };
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === "*" && text[i + 1] === "*") {
      const e = text.indexOf("**", i + 2);
      if (e > i + 2) {
        flush();
        spans.push({ t: "strong", text: text.slice(i + 2, e) });
        i = e + 2;
      } else {
        buf += "**";
        i += 2;
      }
    } else if (c === "`") {
      const e = text.indexOf("`", i + 1);
      if (e > i + 1) {
        flush();
        spans.push({ t: "code", text: text.slice(i + 1, e) });
        i = e + 1;
      } else {
        buf += "`";
        i += 1;
      }
    } else {
      buf += c;
      i += 1;
    }
  }
  flush();
  return spans;
}

/** A string leaf: the pairs are structure, so a label, note or cell is its words only. */
function plainOf(text: string): string {
  return spansText(parseSpans(text)).trim();
}

/** Lowercase letters and digits with single spaces: the key Parley's own lines are compared by. */
function spoofKey(text: string): string {
  // Combining marks are dropped first, so "Wri\u0301tten by Parley" keys as "written by parley".
  return text.toLowerCase().replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

let spoofSet: Set<string> | null = null;
function isSpoofKey(key: string): boolean {
  if (spoofSet === null) {
    spoofSet = new Set<string>();
    for (const m of parleyMarkers()) spoofSet.add(spoofKey(m));
    for (const b of [TASK_COPY.actions.readResult, TASK_COPY.actions.accept, TASK_COPY.actions.sendBack, TASK_COPY.actions.takeOver]) spoofSet.add(spoofKey(b));
  }
  if (key === "") return false;
  if (spoofSet.has(key) || key.startsWith("written by") || key.startsWith("accepted by") || key === "parley" || key.startsWith("parley ")) return true;
  // The reader's own lines that carry a name: "Arranged by Parley from Muse's text." and the end rule "End of Muse's text".
  return spoofTemplates().some(([head, tail]) => key.startsWith(`${head} `) && key.endsWith(` ${tail}`));
}

let spoofPairs: [string, string][] | null = null;
function spoofTemplates(): [string, string][] {
  if (spoofPairs === null) {
    const P = TASK_COPY.present;
    spoofPairs = [P.arranged, P.endOfText, P.fromText].map((t) => {
      const [head = "", tail = ""] = t.split("{name}");
      return [spoofKey(head), spoofKey(tail)];
    });
  }
  return spoofPairs;
}

// ---------------------------------------------------------------------------------------------
// Amounts
// ---------------------------------------------------------------------------------------------

const QUALIFIERS = ["at least", "up to", "approx.", "approx", "around", "roughly", "about", "under", "over", "~"] as const;
const SIGNS = "$£€₹";
const NUM_RE = /\d+(?:,\d{3})*(?:\.\d+)?/y;
const UNIT_RE = / ?(?:%|(?:months?|minutes?|mins?|hours?|hrs?|weeks?|years?|days?|gb|tb|mb|k|m|h)(?![\p{L}\p{N}]))/iuy;
const SEP_RE = /(?: ?[-–] ?| to )/y;
const UNIT_PHRASE_RE = /(?: (?:a|per) (?:year|month|week|day)| (?:total|each)| ?\/(?:yr|year|mo|month|wk|week|day))(?![\p{L}\p{N}])/iuy;

type Found = { start: number; end: number; amount: Amount };

function sticky(re: RegExp, s: string, at: number): RegExpExecArray | null {
  re.lastIndex = at;
  return re.exec(s);
}

/** A number with an optional sign before it and a unit after it, at `at`. */
function numberAt(v: string, at: number): { end: number; sign: boolean; unit: boolean } | null {
  let p = at;
  let sign = false;
  if (SIGNS.includes(v[p] ?? "\0") && v[p] !== undefined) {
    sign = true;
    p += 1;
    if (v[p] === " ") p += 1;
  } else {
    const prev = v[at - 1];
    if (at > 0 && (isLetterOrDigit(prev) || prev === "." || prev === ",")) return null;
  }
  const num = sticky(NUM_RE, v, p);
  if (num === null) return null;
  p += num[0].length;
  const unit = sticky(UNIT_RE, v, p);
  if (unit !== null) p += unit[0].length;
  return { end: p, sign, unit: unit !== null };
}

function tryAmountAt(v: string, at: number): Found | null {
  let qualifier: string | undefined;
  let p = at;
  const c = v[at]!;
  const ql = c.toLowerCase();
  if ("aourr~".includes(ql) && (at === 0 || !isLetterOrDigit(v[at - 1]))) {
    for (const q of QUALIFIERS) {
      if (v.slice(at, at + q.length).toLowerCase() !== q) continue;
      let after = at + q.length;
      const wordy = q !== "~" && q !== "approx.";
      if (wordy && v[after] !== " ") continue;
      while (v[after] === " ") after += 1;
      qualifier = v.slice(at, at + q.length);
      p = after;
      break;
    }
  }
  const first = numberAt(v, p);
  if (first === null) return null;
  let end = first.end;
  let sign = first.sign;
  let unit = first.unit;
  const sep = sticky(SEP_RE, v, end);
  if (sep !== null) {
    const second = numberAt(v, end + sep[0].length);
    if (second !== null) {
      end = second.end;
      sign = sign || second.sign;
      unit = unit || second.unit;
    }
  }
  if (!sign && !unit) return null;
  if (!unit && isLetterOrDigit(v[end])) return null;
  const phrase = sticky(UNIT_PHRASE_RE, v, end);
  const figure = enDash(v.slice(p, end));
  const amount: Amount = { figure };
  if (qualifier !== undefined) amount.qualifier = qualifier;
  let stop = end;
  if (phrase !== null) {
    amount.unit = phrase[0].trim();
    stop = end + phrase[0].length;
  }
  return { start: at, end: stop, amount };
}

/** A hyphen between two digits is drawn as an en dash (3.4, 4). */
function enDash(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i]!;
    out += c === "-" && /\d/.test(s[i - 1] ?? "") && /\d/.test(s[i + 1] ?? "") ? "–" : c;
  }
  return out;
}

function findAmount(v: string): Found | null {
  for (let i = 0; i < v.length; i += 1) {
    const c = v[i]!;
    const startsNumber = (c >= "0" && c <= "9") || SIGNS.includes(c);
    if (!startsNumber && !"aAoOuUrR~".includes(c)) continue;
    const hit = tryAmountAt(v, i);
    if (hit !== null) return hit;
  }
  return null;
}

function trimLead(s: string): string {
  let i = 0;
  while (i < s.length && (s[i] === " " || s[i] === "," || s[i] === ";")) i += 1;
  return s.slice(i).trim();
}

type ValueParts = { lead?: string; amount?: Amount; note?: string };
function valueParts(value: string): ValueParts {
  const hit = findAmount(value);
  const out: ValueParts = {};
  if (hit === null) {
    if (value.length > 0) out.note = value;
    return out;
  }
  const lead = value.slice(0, hit.start).trim();
  if (lead.length > 0) out.lead = lead;
  out.amount = hit.amount;
  const note = trimLead(value.slice(hit.end));
  if (note.length > 0) out.note = note;
  return out;
}

// ---------------------------------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------------------------------

type Kind = "blank" | "long" | "hash" | "ordered" | "bullet" | "table" | "text";
type Line = {
  kind: Kind;
  /** The line trimmed on both sides. */
  body: string;
  indent: number;
  /** `hash`: the words after the marks. `ordered`/`bullet`: the item's words. */
  content: string;
  marker?: string;
  /** A short line ending in ":" that could be a heading when a list or table follows. */
  colon: boolean;
};
type Entry = { code: string } | { line: Line };

function classify(raw: string): Line {
  const s = raw.trimEnd();
  const body = s.trimStart();
  let indent = 0;
  for (let i = 0; i < s.length - body.length; i += 1) indent += s[i] === "\t" ? 4 : 1;
  const line: Line = { kind: "text", body, indent, content: body, colon: false };
  if (body.length === 0) {
    line.kind = "blank";
    return line;
  }
  if (s.length > MAX_LINE) {
    line.kind = "long";
    return line;
  }
  let m: RegExpExecArray | null;
  if (indent <= 3 && (m = /^(#{1,3}) +(\S.*)$/.exec(body)) !== null) {
    line.kind = "hash";
    line.content = m[2]!;
    return line;
  }
  if ((m = /^(\d{1,3})[.)] +(\S.*)$/.exec(body)) !== null) {
    line.kind = "ordered";
    line.marker = m[1]!;
    line.content = m[2]!;
    return line;
  }
  if ((m = /^[-*•] +(\S.*)$/.exec(body)) !== null) {
    line.kind = "bullet";
    line.content = m[1]!;
    return line;
  }
  if (body.length >= 3 && body[0] === "|" && body[body.length - 1] === "|" && body.slice(1, -1).split("|").length >= 2) {
    line.kind = "table";
    return line;
  }
  if (indent <= 3 && body.length <= MAX_HEADING && body.endsWith(":") && body.indexOf(":") === body.length - 1 && !hasSentenceEnd(body)) {
    line.colon = true;
  }
  return line;
}

function fenceOpen(raw: string): { ch: string; len: number; info: string } | null {
  let i = 0;
  while (i < 3 && raw[i] === " ") i += 1;
  const ch = raw[i];
  if (ch !== "`" && ch !== "~") return null;
  let j = i;
  while (raw[j] === ch) j += 1;
  if (j - i < 3) return null;
  const info = raw.slice(j).trim();
  if (ch === "`" && info.includes("`")) return null;
  return { ch, len: j - i, info };
}

function fenceCloses(raw: string, open: { ch: string; len: number }): boolean {
  const t = raw.trim();
  if (t.length < open.len) return false;
  for (let i = 0; i < t.length; i += 1) if (t[i] !== open.ch) return false;
  return true;
}

function toEntries(text: string): Entry[] {
  const raws = text.split(LINE_END_RE);
  const out: Entry[] = [];
  for (let i = 0; i < raws.length; i += 1) {
    const raw = raws[i]!;
    const open = raw.length <= MAX_LINE ? fenceOpen(raw) : null;
    if (open === null) {
      out.push({ line: classify(raw) });
      continue;
    }
    const inner: string[] = [];
    if (lettersOf(open.info).length > 0) inner.push(raw.trim());
    let j = i + 1;
    while (j < raws.length && !fenceCloses(raws[j]!, open)) {
      inner.push(raws[j]!);
      j += 1;
    }
    while (inner.length > 0 && inner[inner.length - 1]!.trim() === "") inner.pop();
    out.push({ code: inner.join("\n") });
    i = j;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Headings
// ---------------------------------------------------------------------------------------------

const KEY_HEADINGS = new Set(["key figures", "key numbers", "headline figures", "at a glance"]);

function credit(text: string, credited: readonly { handle: string; name: string }[], diags: Diagnostic[]): { text: string; credit?: Heading["credit"] } {
  const lower = text.toLowerCase();
  const byLength = [...credited].sort((a, b) => b.name.length - a.name.length);
  for (const c of byLength) {
    const name = c.name.toLowerCase();
    if (name.length === 0) continue;
    const words = 5 + name.length;
    const comma = `, from ${name}`;
    if (lower.endsWith(comma) && text.length > comma.length) {
      return { text: text.slice(0, text.length - comma.length).trimEnd(), credit: { handle: c.handle, words: text.slice(text.length - words) } };
    }
    const paren = ` (from ${name})`;
    if (lower.endsWith(paren) && text.length > paren.length) {
      return { text: text.slice(0, text.length - paren.length).trimEnd(), credit: { handle: c.handle, words: text.slice(text.length - 1 - words, text.length - 1) } };
    }
  }
  const stray = /(?:, from ([^,()]{1,24})| \(from ([^()]{1,24})\))$/i.exec(text);
  if (stray !== null) diags.push({ code: "CREDIT_UNMATCHED", text: (stray[1] ?? stray[2] ?? "").trim() });
  return { text };
}

function parseHeading(words: string, credited: readonly { handle: string; name: string }[], diags: Diagnostic[]): Heading {
  const c = credit(words.trim(), credited, diags);
  let text = c.text;
  let unit: string | undefined;
  const u = /\s*[([]([^()[\]]{1,12})[)\]]$/.exec(text);
  if (u !== null && u[1]!.trim().length > 0 && text.slice(0, u.index).trim().length > 0) {
    unit = u[1]!.trim();
    text = text.slice(0, u.index).trimEnd();
  }
  const out: Heading = { text };
  if (unit !== undefined) out.unit = unit;
  if (c.credit !== undefined) out.credit = c.credit;
  return out;
}

// ---------------------------------------------------------------------------------------------
// The parse
// ---------------------------------------------------------------------------------------------

type Item = { marker?: string; content: string; raw: string };

function dropOneFullStop(v: string): string {
  return v.endsWith(".") ? v.slice(0, -1) : v;
}

function splitLabel(content: string, diags: Diagnostic[]): { label?: string; value: string } {
  let label: string | undefined;
  let value = content;
  if (content.startsWith("**")) {
    const e = content.indexOf("**", 2);
    if (e > 2) {
      let inner = content.slice(2, e).trim();
      let rest = content.slice(e + 2);
      if (inner.endsWith(":")) inner = inner.slice(0, -1).trim();
      else if (rest.startsWith(":")) rest = rest.slice(1);
      if (inner.length > 0 && rest.trim().length > 0 && (rest.startsWith(" ") || content.slice(e + 2).startsWith(":"))) {
        label = inner;
        value = rest.trim();
      }
    }
  }
  if (label === undefined) {
    const at = content.indexOf(": ");
    if (at >= 1) {
      const l = content.slice(0, at).trim();
      const v = content.slice(at + 2).trim();
      if (l.length > 0 && l.length <= MAX_LABEL && !hasSentenceEnd(l) && v.length > 0) {
        label = l;
        value = v;
      }
    }
  }
  if (label === undefined) return { value };
  if (label.length > MAX_LABEL || hasSentenceEnd(label)) return { value: content };
  const plainLabel = plainOf(label);
  if (plainLabel.length === 0) return { value: content };
  if (isSpoofKey(spoofKey(plainLabel))) {
    diags.push({ code: "NOT_PROMOTED", text: taskClip(plainLabel, 40) });
    return { value: content };
  }
  return { label: plainLabel, value };
}

const TOTAL_RE = /^(?:total|sum|pick)(?![\p{L}\p{N}])/iu;

function fullParas(blocks: RBlock[], texts: readonly string[]): void {
  for (const t of texts) blocks.push({ type: "para", spans: parseSpans(t) });
}

function buildList(items: Item[], ordered: boolean, heading: Heading | undefined, blocks: RBlock[], diags: Diagnostic[]): void {
  if (items.length === 0) return;
  if (items.length > MAX_ITEMS) {
    diags.push({ code: "LIST_PARAS", count: items.length, ...(heading !== undefined ? { text: taskClip(heading.text, 40) } : {}) });
    fullParas(blocks, items.map((i) => i.raw));
    return;
  }
  const split = items.map((i) => splitLabel(i.content, diags));
  const keyHeading = heading !== undefined && heading.unit === undefined && heading.credit === undefined && KEY_HEADINGS.has(heading.text.toLowerCase());
  const allLabelled = split.every((s) => s.label !== undefined);
  let ledger = false;
  if (allLabelled && (items.length >= 2 || keyHeading)) {
    let withAmount = 0;
    for (const s of split) if (findAmount(plainOf(dropOneFullStop(s.value))) !== null) withAmount += 1;
    ledger = withAmount * 2 >= items.length;
  }
  if (ledger) {
    blocks.push({
      type: "ledger",
      rows: items.map((it, i) => {
        const label = split[i]!.label!;
        const parts = valueParts(plainOf(dropOneFullStop(split[i]!.value)));
        const row: Extract<RBlock, { type: "ledger" }>["rows"][number] = { label, total: TOTAL_RE.test(label) };
        if (it.marker !== undefined) row.marker = it.marker;
        if (parts.lead !== undefined) row.lead = parts.lead;
        if (parts.amount !== undefined) row.amount = parts.amount;
        if (parts.note !== undefined) row.note = parts.note;
        return row;
      }),
    });
    return;
  }
  blocks.push({
    type: "points",
    ordered,
    items: items.map((it, i) => {
      const point: Extract<RBlock, { type: "points" }>["items"][number] = { spans: parseSpans(split[i]!.value) };
      if (it.marker !== undefined) point.marker = it.marker;
      if (split[i]!.label !== undefined) point.label = split[i]!.label!;
      return point;
    }),
  });
}

function dividerRow(body: string): boolean {
  const cells = body.slice(1, -1).split("|");
  return cells.every((c) => /^\s*:?-{3,}:?\s*$/.test(c));
}

function parseReport(text: string, ctx: ReportContext): Report {
  const diags: Diagnostic[] = [];
  const entries = toEntries(text);
  const sections: Section[] = [];
  let cur: Section = { blocks: [] };
  let para: string[] = [];
  let list: { items: Item[]; ordered: boolean; base: number } | null = null;
  let forceText = false;
  let title: string | undefined;

  const flushPara = () => {
    if (para.length > 0) {
      // Lines that join into one of Parley's own lines ("Written by" then "Parley") are quoted too.
      const joined = para.join(" ");
      cur.blocks.push(isSpoofKey(spoofKey(joined)) ? { type: "para", spans: parseSpans(joined), quoted: true } : { type: "para", spans: parseSpans(joined) });
    }
    para = [];
  };
  const flushList = () => {
    if (list !== null) buildList(list.items, list.ordered, cur.heading, cur.blocks, diags);
    list = null;
  };
  const flushAll = () => {
    flushPara();
    flushList();
  };
  const pushSection = () => {
    flushAll();
    if (cur.heading !== undefined || cur.blocks.length > 0) sections.push(cur);
  };
  const quotedPara = (line: string) => {
    flushAll();
    cur.blocks.push({ type: "para", spans: parseSpans(line), quoted: true });
  };
  const textLine = (body: string) => {
    if (isSpoofKey(spoofKey(body))) quotedPara(body);
    else para.push(body);
  };

  const lineAt = (i: number): Line | null => {
    const e = entries[i];
    return e !== undefined && "line" in e ? e.line : null;
  };
  const isListOrTable = (l: Line | null) => l !== null && (l.kind === "ordered" || l.kind === "bullet" || l.kind === "table");
  const colonHeadingOk = (i: number): boolean => {
    const next = lineAt(i + 1);
    if (isListOrTable(next)) return true;
    return next !== null && next.kind === "blank" && isListOrTable(lineAt(i + 2));
  };

  // The title.
  let first = 0;
  while (first < entries.length) {
    const l = lineAt(first);
    if (l !== null && l.kind === "blank") first += 1;
    else break;
  }
  let start = first;
  const firstLine = lineAt(first);
  if (firstLine !== null) {
    if (firstLine.kind === "hash" || firstLine.kind === "text") {
      let words = firstLine.kind === "hash" ? firstLine.content.trim() : firstLine.body;
      if (firstLine.kind === "hash" && words.endsWith(":")) words = words.slice(0, -1).trim();
      let ok: boolean;
      if (firstLine.kind === "hash") ok = words.length > 0 && words.length <= MAX_TITLE;
      else {
        const after = lineAt(first + 1);
        let more = false;
        for (let k = first + 2; k < entries.length && !more; k += 1) {
          const e = entries[k]!;
          if (!("line" in e) || e.line.kind !== "blank") more = true;
        }
        ok = !firstLine.colon && words.length <= MAX_TITLE && !hasSentenceEnd(words) && after !== null && after.kind === "blank" && more;
      }
      const plain = plainOf(words);
      if (ok && plain.length > 0 && !isSpoofKey(spoofKey(plain))) {
        title = plain;
        start = first + 1;
      }
    }
  }

  for (let i = start; i < entries.length; i += 1) {
    const e = entries[i]!;
    if ("code" in e) {
      flushAll();
      cur.blocks.push({ type: "code", text: e.code });
      continue;
    }
    const line = e.line;
    if (line.kind === "blank") {
      flushAll();
      continue;
    }
    if (line.kind === "long") {
      flushAll();
      cur.blocks.push({ type: "para", spans: parseSpans(line.body) });
      continue;
    }
    if (forceText) {
      textLine(line.body);
      continue;
    }
    // A line indented under an open item continues it (nested items are continuation lines).
    if (list !== null && line.indent >= list.base + 2) {
      const item = list.items[list.items.length - 1]!;
      item.content += ` ${line.body}`;
      item.raw += ` ${line.body}`;
      continue;
    }
    const heading = line.kind === "hash" || (line.colon && colonHeadingOk(i));
    if (heading) {
      let words = line.kind === "hash" ? line.content.trim() : line.body;
      if (words.endsWith(":")) words = words.slice(0, -1).trim();
      const key = spoofKey(words);
      if (isSpoofKey(key)) {
        diags.push({ code: "NOT_PROMOTED", text: taskClip(words, 40) });
        quotedPara(line.body);
        continue;
      }
      if (words.length === 0 || words.length > MAX_HEADING) {
        flushList();
        textLine(line.body);
        continue;
      }
      // Tested again once the credit and unit are off: "What was done (USD)" must not become "What was done".
      const headingDiags: Diagnostic[] = [];
      const parsed = parseHeading(words, ctx.credited, headingDiags);
      if (isSpoofKey(spoofKey(parsed.text))) {
        diags.push({ code: "NOT_PROMOTED", text: taskClip(parsed.text, 40) });
        quotedPara(line.body);
        continue;
      }
      pushSection();
      if (sections.length >= MAX_SECTIONS) {
        // The rest is one last section of paragraphs.
        cur = { blocks: [] };
        forceText = true;
        diags.push({ code: "NOT_PROMOTED", text: taskClip(words, 40) });
        para.push(line.body);
        continue;
      }
      diags.push(...headingDiags);
      cur = { heading: parsed, blocks: [] };
      continue;
    }
    if ((line.kind === "ordered" || line.kind === "bullet") && isSpoofKey(spoofKey(plainOf(line.content)))) {
      // An item that is one of Parley's own lines is a quoted paragraph, never a list entry.
      quotedPara(line.body);
      continue;
    }
    if (line.kind === "ordered" || line.kind === "bullet") {
      const ordered = line.kind === "ordered";
      flushPara();
      if (list !== null && (list.ordered !== ordered || line.indent < list.base)) flushList();
      if (list === null) list = { items: [], ordered, base: line.indent };
      const item: Item = { content: line.content, raw: line.body };
      if (line.marker !== undefined) item.marker = line.marker;
      list.items.push(item);
      continue;
    }
    if (line.kind === "table") {
      const second = lineAt(i + 1);
      if (second !== null && second.kind === "table" && dividerRow(second.body)) {
        let j = i;
        while (j < entries.length) {
          const l = lineAt(j);
          if (l === null || l.kind !== "table") break;
          j += 1;
        }
        const rows: string[] = [];
        for (let k = i; k < j; k += 1) rows.push(lineAt(k)!.body);
        flushAll();
        const headers = rows[0]!.slice(1, -1).split("|").map((c) => plainOf(c));
        const data = rows.slice(2).map((r) => r.slice(1, -1).split("|").map((c) => plainOf(c)));
        const widest = Math.max(headers.length, ...data.map((r) => r.length));
        if (headers.length >= 2 && headers.length <= 6 && data.length <= 40 && widest === headers.length) {
          cur.blocks.push({ type: "table", headers, rows: data.map((r) => [...r, ...Array.from({ length: headers.length - r.length }, () => "")]) });
        } else {
          diags.push({ code: "TABLE_PARAS" });
          fullParas(cur.blocks, rows);
        }
        i = j - 1;
        continue;
      }
      flushList();
      textLine(line.body);
      continue;
    }
    // Text (also a colon line that is not a heading, a `####` line, a table-looking line with no divider).
    flushList();
    textLine(line.body);
  }
  pushSection();

  const report: Report = { figures: [], sections, plain: false };
  if (title !== undefined) report.title = title;

  // The lede: one short paragraph under the title (or a "Summary:" line), only when the lead wrote it.
  const head = sections[0];
  if (head !== undefined && head.heading === undefined) {
    const b = head.blocks[0];
    if (b !== undefined && b.type === "para" && b.quoted !== true) {
      const words = spansText(b.spans).trim();
      const summary = /^(summary):\s*(\S.*)$/i.exec(words);
      // A lede is the lead's words under its name on the card: never one of Parley's own lines.
      if (summary !== null) {
        if (summary[2]!.length <= MAX_LEDE && !isSpoofKey(spoofKey(summary[2]!))) {
          report.ledeMarker = summary[1]!;
          report.lede = plainOf(summary[2]!);
          head.blocks.shift();
        }
      } else if (title !== undefined && head.blocks.length === 1 && words.length > 0 && words.length <= MAX_LEDE) {
        report.lede = plainOf(words);
        head.blocks.shift();
      }
      if (head.blocks.length === 0) sections.shift();
    }
  }

  // Key figures: the first section, headed with one of the four names, holding only a ledger of 1 to 4 rows with amounts.
  const key = sections[0];
  if (key !== undefined && key.heading !== undefined && key.heading.unit === undefined && key.heading.credit === undefined && KEY_HEADINGS.has(key.heading.text.toLowerCase())) {
    const only = key.blocks.length === 1 ? key.blocks[0]! : null;
    if (only !== null && only.type === "ledger" && only.rows.length <= 4 && only.rows.every((r) => r.amount !== undefined && r.marker === undefined)) {
      report.figuresHeading = key.heading.text;
      report.figures = only.rows.map((r) => {
        const f: Figure = { label: r.label, amount: r.amount! };
        if (r.lead !== undefined) f.lead = r.lead;
        if (r.note !== undefined) f.note = r.note;
        return f;
      });
      sections.shift();
    }
  }
  if (diags.length > 0) report.diagnostics = diags.slice(0, 40);
  return report;
}

function plainReport(text: string, code: "PLAIN_HIDDEN" | "PLAIN_ERROR"): Report {
  const clean = inspectUntrustedText(text).displayPlainText;
  const blocks: RBlock[] = [];
  let cur: string[] = [];
  const flush = () => {
    if (cur.length > 0) blocks.push({ type: "para", spans: [{ t: "text", text: cur.join(" ") }] });
    cur = [];
  };
  for (const raw of clean.split(LINE_END_RE)) {
    const s = raw.trim();
    if (s.length === 0) flush();
    else cur.push(s);
  }
  flush();
  return { figures: [], sections: blocks.length > 0 ? [{ blocks }] : [], plain: true, diagnostics: [{ code }] };
}

/**
 * Arranges the lead's text. `ctx.credited` is the task's members who took at
 * least one turn, never read from the text. Any throw, hidden or control characters, an output that
 * fails its schema, or one that loses a letter or digit gives the plain report.
 */
export function presentReport(text: string, ctx: ReportContext): Report {
  if (inspectUntrustedText(text).hasControlChars) return plainReport(text, "PLAIN_HIDDEN");
  try {
    const report = parseReport(text, ctx);
    const checked = reportSchema.safeParse(report);
    if (!checked.success) return plainReport(text, "PLAIN_ERROR");
    if (reportLetters(checked.data).toLowerCase() !== lettersOf(text).toLowerCase()) return plainReport(text, "PLAIN_ERROR");
    return checked.data;
  } catch {
    return plainReport(text, "PLAIN_ERROR");
  }
}

// ---------------------------------------------------------------------------------------------
// The preview and the notes
// ---------------------------------------------------------------------------------------------

function sectionKind(s: Section): { kind: ContentsKind; count: number } {
  for (const b of s.blocks) {
    if (b.type === "points") return { kind: "points", count: b.items.length };
    if (b.type === "ledger") return { kind: "lines", count: b.rows.length };
    if (b.type === "table") return { kind: "rows", count: b.rows.length };
  }
  return { kind: "text", count: s.blocks.length };
}

function bytesOf(v: unknown): number {
  return new TextEncoder().encode(JSON.stringify(v)).length;
}

function clipFigure(f: Figure): Preview["figures"][number] {
  const label = taskClip(f.label, 24);
  let room = 24;
  const amount: Amount = { figure: "" };
  if (f.amount.qualifier !== undefined) {
    amount.qualifier = taskClip(f.amount.qualifier, 24);
    room -= amount.qualifier.length + 1;
  }
  amount.figure = taskClip(f.amount.figure, Math.max(2, room));
  room -= amount.figure.length + 1;
  if (f.amount.unit !== undefined && room >= 2) amount.unit = taskClip(f.amount.unit, room);
  const out: Preview["figures"][number] = { label, amount };
  if (f.note !== undefined) out.note = taskClip(f.note, 16);
  return out;
}

/** What the room card keeps: at most 900 bytes of JSON; figures go first, then contents, and the lede is cut last. */
export function presentPreview(report: Report): Preview {
  const pv: Preview = { figures: [], contents: [] };
  if (report.plain) return pv;
  if (report.title !== undefined) pv.title = taskClip(report.title, 80);
  if (report.lede !== undefined) pv.lede = taskClip(report.lede, MAX_LEDE);
  pv.figures = report.figures.slice(0, 4).map(clipFigure);
  const headed = report.sections.filter((s) => s.heading !== undefined);
  pv.contents = headed.slice(0, 3).map((s) => ({ heading: taskClip(s.heading!.text, 32), ...sectionKind(s) }));
  const firstSection = headed[0];
  const points = firstSection?.blocks.find((b) => b.type === "points");
  if (firstSection !== undefined && points !== undefined && points.type === "points") {
    const it = points.items[0]!;
    const point: NonNullable<Preview["first"]>["point"] = { text: taskClip(spansText(it.spans), 80) };
    if (it.label !== undefined) point.label = taskClip(it.label, 40);
    pv.first = { heading: taskClip(firstSection.heading!.text, 32), point };
  }
  const fit = () => {
    const more = headed.length - pv.contents.length;
    if (more > 0) pv.more = more;
    else delete pv.more;
  };
  fit();
  while (bytesOf(pv) > PREVIEW_MAX_BYTES && pv.figures.length > 0) {
    pv.figures.pop();
    fit();
  }
  while (bytesOf(pv) > PREVIEW_MAX_BYTES && pv.contents.length > 0) {
    pv.contents.pop();
    fit();
  }
  if (bytesOf(pv) > PREVIEW_MAX_BYTES && pv.first !== undefined) delete pv.first;
  while (bytesOf(pv) > PREVIEW_MAX_BYTES && pv.lede !== undefined) {
    const next = Math.floor(pv.lede.length * 0.8);
    if (next < 24) delete pv.lede;
    else pv.lede = taskClip(report.lede!, next);
  }
  while (bytesOf(pv) > PREVIEW_MAX_BYTES && pv.title !== undefined) {
    const next = Math.floor(pv.title.length * 0.8);
    if (next < 8) delete pv.title;
    else pv.title = taskClip(report.title!, next);
  }
  return pv;
}

function fill(template: string, values: Record<string, string | number>): string {
  let out = template;
  for (const [k, v] of Object.entries(values)) out = out.split(`{${k}}`).join(String(v));
  return out;
}

/** The dry-run answer (6): how the text is arranged and what is missing, as fixed sentences chosen by rule. */
export function presentationNotes(report: Report): Presentation {
  const N = TASK_COPY.present.notes;
  const headed = report.sections.filter((s) => s.heading !== undefined);
  const out: Presentation = {
    figures: report.figures.length,
    sections: headed.map((s) => ({ heading: taskClip(s.heading!.text, 80), ...sectionKind(s) })),
    notes: [],
  };
  if (report.title !== undefined) out.title = report.title;
  const notes: string[] = [];
  if (report.plain) {
    const hidden = report.diagnostics?.some((d) => d.code === "PLAIN_HIDDEN") === true;
    notes.push(hidden ? N.plainHidden : N.plainError);
  } else {
    if (report.title === undefined) notes.push(N.noTitle);
    if (report.figures.length === 0) notes.push(N.noFigures);
    for (const s of headed) {
      for (const b of s.blocks) {
        if (b.type !== "ledger") continue;
        const amounts = b.rows.filter((r) => r.amount !== undefined).length;
        if (b.rows.length >= 3 && amounts >= 2 && !b.rows.some((r) => r.total)) notes.push(fill(N.noTotal, { heading: taskClip(s.heading!.text, 40) }));
      }
    }
    for (const d of report.diagnostics ?? []) {
      if (d.code === "LIST_PARAS") notes.push(fill(N.listFellBack, { count: d.count ?? 0, max: MAX_ITEMS }));
      else if (d.code === "TABLE_PARAS") notes.push(N.tableFellBack);
    }
    for (const d of report.diagnostics ?? []) if (d.code === "NOT_PROMOTED") notes.push(fill(N.notPromoted, { text: d.text ?? "" }));
    for (const d of report.diagnostics ?? []) if (d.code === "CREDIT_UNMATCHED") notes.push(fill(N.creditUnmatched, { name: d.text ?? "" }));
  }
  out.notes = notes.slice(0, 6);
  return out;
}
