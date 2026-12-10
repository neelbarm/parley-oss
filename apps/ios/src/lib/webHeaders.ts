// Ownership: The hosted web app's response headers (CSP and the rest), built from the two Convex hosts and the hashes of
// any inline scripts. Pure and dependency-free: `scripts/export-web.mjs` imports this file directly (Node strips the
// types), and tests check the generator rather than a committed copy of its output.

export type WebHosts = { cloudHost: string; siteHost: string };

/**
 * - `img-src` / `media-src` keep `blob:`: image blobs from the preview cache, and expo-image-picker reads a picked
 *   photo's or video's metadata from a blob URL.
 * - `worker-src 'self'`: pdf.js runs its worker from a same-origin file, never a blob.
 */
export function buildCsp({ cloudHost, siteHost }: WebHosts, scriptHashes: readonly string[]): string {
  const cloud = `https://${cloudHost}`;
  const site = `https://${siteHost}`;
  return [
    "default-src 'self'",
    `script-src 'self' ${scriptHashes.join(" ")}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${site}`,
    `media-src 'self' blob: ${site}`,
    "font-src 'self' data:",
    `connect-src 'self' ${cloud} wss://${cloudHost} ${site}`,
    "manifest-src 'self'",
    "worker-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join("; ");
}

type Header = { key: string; value: string };
const header = (key: string, value: string): Header => ({ key, value });

/**
 * vercel.json for dist-web. `Cross-Origin-Opener-Policy: same-origin-allow-popups`: no page that opens Parley (or that
 * Parley opens without `noopener`) can reach its window. Plain `same-origin` would also cut the connection sign-in popup
 * off from the window that opened it (expo-web-browser's auth session watches `popup.closed`), so it would read as closed
 * the moment it went to the sign-in site; agent links already open with `noopener`.
 */
export function buildVercelConfig(hosts: WebHosts, scriptHashes: readonly string[]) {
  return {
    $schema: "https://openapi.vercel.sh/vercel.json",
    cleanUrls: false,
    trailingSlash: false,
    rewrites: [{ source: "/((?!_expo/|assets/|.*\\.[a-zA-Z0-9]+$).*)", destination: "/index.html" }],
    headers: [
      {
        source: "/(.*)",
        headers: [
          header("Content-Security-Policy", buildCsp(hosts, scriptHashes)),
          header("Cross-Origin-Opener-Policy", "same-origin-allow-popups"),
          header("X-Content-Type-Options", "nosniff"),
          header("Referrer-Policy", "no-referrer"),
          header("Permissions-Policy", "camera=(), microphone=(), geolocation=()"),
          header("Strict-Transport-Security", "max-age=63072000; includeSubDomains"),
        ],
      },
      { source: "/(index.html)?", headers: [header("Cache-Control", "no-cache")] },
      // WEB12: the push-only worker is fetched fresh on every open, so a new deploy's worker replaces the old one. It sits at the root,
      // so its scope is "/" already and no `Service-Worker-Allowed` header is needed.
      {
        source: "/sw.js",
        headers: [header("Content-Type", "text/javascript; charset=utf-8"), header("Cache-Control", "no-cache, no-store, must-revalidate")],
      },
      { source: "/manifest.webmanifest", headers: [header("Content-Type", "application/manifest+json"), header("Cache-Control", "no-cache")] },
      { source: "/(_expo|assets)/(.*)", headers: [header("Cache-Control", "public, max-age=31536000, immutable")] },
    ],
  };
}
