// Ownership: A deliberately small code colouriser for the monochrome v6 code card: keywords, comments and
// plain text are told apart so comments can be dimmer; nothing is coloured. Line-based, no regex backtracking on untrusted
// input beyond simple word scans. Only a known language (a fence info word or a file extension) is split; string contents
// stay plain; neighbouring tokens of one kind are merged so a large file is few Text nodes.
export type CodeToken = { text: string; kind: "plain" | "keyword" | "comment" };

const KEYWORDS = new Set(
  (
    "const let var function return if else for while do switch case break continue new class extends import export from default async await try catch finally throw typeof instanceof in of " +
    "def elif lambda pass yield with as global nonlocal not and or is None True False self " +
    "fn pub use mod impl struct enum trait match mut loop where crate " +
    "func package type interface go defer select chan map range " +
    "then fi done esac echo local readonly true false null undefined void"
  ).split(" "),
);

const HASH_LANGS = new Set(["py", "python", "sh", "bash", "zsh", "shell", "rb", "ruby", "yaml", "yml", "toml", "conf"]);
const DATA_LANGS = new Set(["json"]);
const SLASH_LANGS = new Set(["js", "jsx", "ts", "tsx", "mjs", "cjs", "javascript", "typescript", "rs", "rust", "go", "swift", "java", "kt", "c", "h", "cpp", "cc", "cs", "php"]);

/** The language of a fence info string ("sh") or a document title ("nightly-backup.sh"); "" when unknown. */
export function languageFor(info = ""): string {
  const trimmed = info.trim();
  const ext = /\.([A-Za-z0-9]{1,8})$/.exec(trimmed)?.[1];
  const lang = (ext ?? trimmed.split(/\s+/)[0] ?? "").toLowerCase();
  return HASH_LANGS.has(lang) || SLASH_LANGS.has(lang) || DATA_LANGS.has(lang) ? lang : "";
}

/** Index where a comment starts, ignoring comment markers inside quotes; -1 when there is none. */
function commentStart(line: string, hashComments: boolean): number {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (!hashComments && ch === "/" && line[i + 1] === "/") return i;
    else if (hashComments && ch === "#" && (i === 0 || /\s/.test(line[i - 1]!))) return i;
  }
  return -1;
}

function push(out: CodeToken[], text: string, kind: CodeToken["kind"]) {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.kind === kind) last.text += text;
  else out.push({ text, kind });
}

/** Splits code before a comment into quoted strings (plain) and words (keywords only outside quotes). */
function scanBody(body: string, out: CodeToken[]) {
  let quote: string | null = null;
  let start = 0;
  let i = 0;
  const flushWords = (text: string) => {
    for (const part of text.split(/(\b[A-Za-z_]+\b)/)) push(out, part, KEYWORDS.has(part) ? "keyword" : "plain");
  };
  for (; i < body.length; i++) {
    const ch = body[i]!;
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) {
        push(out, body.slice(start, i + 1), "plain");
        start = i + 1;
        quote = null;
      }
    } else if (ch === '"' || ch === "'" || ch === "`") {
      flushWords(body.slice(start, i));
      start = i;
      quote = ch;
    }
  }
  if (quote) push(out, body.slice(start), "plain");
  else flushWords(body.slice(start));
}

export function tokenizeCode(code: string, info = ""): CodeToken[][] {
  const lang = languageFor(info);
  if (!lang) return code.split("\n").map((line) => (line ? [{ text: line, kind: "plain" as const }] : []));
  const hash = HASH_LANGS.has(lang);
  return code.split("\n").map((line) => {
    const out: CodeToken[] = [];
    const c = DATA_LANGS.has(lang) ? -1 : commentStart(line, hash);
    scanBody(c >= 0 ? line.slice(0, c) : line, out);
    if (c >= 0) push(out, line.slice(c), "comment");
    return out;
  });
}
