// Ownership: monochrome code lines — line numbers in a 34 px gutter, comments in code.comment,
// lines added since the previous version on code.addedFill. Never wrapped; no syntax colours.
import type { ArtifactKind } from "../../data/types";

const LANG_BY_EXT: Record<string, string> = {
  sh: "shell",
  bash: "bash",
  zsh: "zsh",
  fish: "fish",
  ts: "TypeScript",
  tsx: "TSX",
  js: "JavaScript",
  jsx: "JSX",
  mjs: "JavaScript",
  py: "Python",
  rb: "Ruby",
  rs: "Rust",
  go: "Go",
  swift: "Swift",
  json: "JSON",
  yml: "YAML",
  yaml: "YAML",
  toml: "TOML",
  sql: "SQL",
  css: "CSS",
  html: "HTML",
  plist: "plist",
  md: "Markdown",
};

/** The language for a card's meta: a shebang names the shell ("zsh"), else the extension, else "Code". */
export function codeLanguage(kind: ArtifactKind, title: string, text?: string | null): string {
  if (kind === "json") return "JSON";
  const bang = /^#!\s*(?:\/usr\/bin\/env\s+)?\S*?([a-z0-9]+)\s*$/i.exec(text?.split("\n", 1)[0] ?? "");
  if (bang?.[1]) return bang[1].toLowerCase();
  const ext = title.includes(".") ? (title.split(".").pop()?.toLowerCase() ?? "") : "";
  return LANG_BY_EXT[ext] ?? "Code";
}

export function splitLines(text: string): string[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** JSON is shown pretty-printed, as text; anything that doesn't parse is shown as written. */
export function codeText(kind: ArtifactKind, text: string): string {
  if (kind !== "json") return text;
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

const MAX_DIFF_LINES = 4000;

/** 0-based indexes of the lines in `next` that are not in `prev` (a longest-common-subsequence line diff). */
export function addedLineIndexes(prev: string | null | undefined, next: string): Set<number> {
  const out = new Set<number>();
  if (prev === null || prev === undefined) return out;
  const a = splitLines(prev);
  const b = splitLines(next);
  if (a.length > MAX_DIFF_LINES || b.length > MAX_DIFF_LINES) return out;
  const n = a.length;
  const m = b.length;
  // dp[i][j]: LCS length of a[i..] and b[j..], in one flat array.
  const w = m + 1;
  const dp = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i * w + j] = a[i] === b[j] ? dp[(i + 1) * w + j + 1]! + 1 : Math.max(dp[(i + 1) * w + j]!, dp[i * w + j + 1]!);
    }
  }
  let i = 0;
  let j = 0;
  while (j < m) {
    if (i < n && a[i] === b[j]) {
      i += 1;
      j += 1;
    } else if (i < n && dp[(i + 1) * w + j]! >= dp[i * w + j + 1]!) {
      i += 1;
    } else {
      if (b[j]!.trim() !== "") out.add(j);
      j += 1;
    }
  }
  return out;
}

function isComment(line: string): boolean {
  const t = line.trimStart();
  return (t.startsWith("#") && !t.startsWith("#!")) || t.startsWith("//") || t.startsWith("--") || t.startsWith("/*") || t.startsWith("*");
}

/** Lines with numbers. `limit` cuts the list (the card shows 12); `added` tints those lines. */
export function CodeLines({
  lines,
  added,
  limit,
  className,
  label,
}: {
  lines: readonly string[];
  added?: ReadonlySet<number> | undefined;
  limit?: number | undefined;
  className?: string | undefined;
  label?: string | undefined;
}) {
  const shown = limit !== undefined ? lines.slice(0, limit) : lines;
  return (
    <pre className={["code-lines", className ?? ""].filter(Boolean).join(" ")} aria-label={label}>
      <code>
        {shown.map((line, i) => (
          <span key={i} className={["code-line", added?.has(i) ? "is-added" : "", isComment(line) ? "is-comment" : ""].filter(Boolean).join(" ")}>
            <span className="code-ln" aria-hidden="true">
              {i + 1}
            </span>
            <span className="code-tx">{line || " "}</span>
          </span>
        ))}
      </code>
    </pre>
  );
}
