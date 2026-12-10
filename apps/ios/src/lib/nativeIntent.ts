// Ownership: Which incoming links the app follows. A link is a string from outside: it may land only on the first
// screen or pairing, never on a room, a sheet or an artifact — those open by the owner's tap inside the app.

const SCHEME = /^parley:\/\//i;

/** The path part of `parley://pair?x=1`, `parley:///pair`, `/pair` or a bare `pair`; anything with another scheme is not ours. */
function pathOf(raw: string): string | null {
  let rest = raw.trim();
  if (SCHEME.test(rest)) rest = rest.replace(SCHEME, "/");
  else if (/^[a-z][a-z0-9+.-]*:/i.test(rest)) return null;
  const clean = rest.split(/[?#]/)[0] ?? "";
  return `/${clean.replace(/^\/+/, "")}`.replace(/\/+$/, "") || "/";
}

/** `/` for the first screen and pairing pass through; everything else is sent to `/`. */
export function safeSystemPath(raw: string): string {
  const path = pathOf(raw);
  if (path === "/" || path === "/pair") return path;
  return "/";
}
