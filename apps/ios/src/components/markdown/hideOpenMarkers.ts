// Ownership: Mid-stream marker hider (web preview streaming) — pure, so it is tested without the platform text renderers.

/**
 * Mid-stream or at a clamp, an opener whose closer hasn't arrived ("takes **40", "[the plan](https://exa") is hidden
 * instead of shown raw.
 */
export function hideOpenMarkers(text: string): string {
  let out = text;
  // An unfinished link keeps its words: "[the plan](https://exa" and "[the pl" read "the plan" / "the pl".
  const bracket = out.lastIndexOf("[");
  if (bracket >= 0) {
    const rest = out.slice(bracket);
    const half = /^\[([^\]]*)\]\([^)]*$/.exec(rest);
    if (half) out = out.slice(0, bracket) + half[1];
    else if (!rest.includes("]")) out = out.slice(0, bracket) + rest.slice(1);
  }
  if ((out.match(/\*\*/g) ?? []).length % 2 === 1) {
    const i = out.lastIndexOf("**");
    out = out.slice(0, i) + out.slice(i + 2);
  }
  if ((out.match(/`/g) ?? []).length % 2 === 1) {
    const i = out.lastIndexOf("`");
    out = out.slice(0, i) + out.slice(i + 1);
  }
  // A single `*` or `_` that opens a word ("a *key", "a _key") and has no closer after it yet.
  for (const mark of ["*", "_"] as const) {
    const opener = new RegExp(mark === "*" ? "(^|[^\\w*])\\*(?=[^\\s*])" : "(^|[^\\w_])_(?=[^\\s_])", "g");
    let last = -1;
    for (const m of out.matchAll(opener)) last = (m.index ?? 0) + m[1]!.length;
    if (last >= 0 && !out.slice(last + 1).includes(mark)) out = out.slice(0, last) + out.slice(last + 1);
  }
  return out;
}
