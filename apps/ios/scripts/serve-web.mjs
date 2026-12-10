#!/usr/bin/env node
/**
 * Ownership: Serves apps/ios/dist-web locally the way Vercel will: every header block and the SPA rewrite from
 * dist-web/vercel.json (so the CSP under test is the generated one), JavaScript types for .js/.mjs (nosniff is on),
 * and single byte ranges (206 / 416) so media seeking and pdf.js range loading behave as in production.
 * Usage:  node apps/ios/scripts/serve-web.mjs [port]     (default 8790; binds 127.0.0.1 only)
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist-web");
const port = Number(process.argv[2] ?? 8790);
const config = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".ttf": "font/ttf",
  ".woff2": "font/woff2",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".pdf": "application/pdf",
  ".map": "application/json",
};

const anchored = (source) => new RegExp(`^${source}$`);
const rewrites = (config.rewrites ?? []).map((r) => ({ re: anchored(r.source), to: r.destination }));
const blocks = (config.headers ?? []).map((h) => ({ re: anchored(h.source), headers: h.headers }));

function resolve(urlPath) {
  for (const r of rewrites) if (r.re.test(urlPath)) return r.to;
  return urlPath;
}

http
  .createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    for (const b of blocks) if (b.re.test(urlPath)) for (const h of b.headers) res.setHeader(h.key, h.value);
    const target = path.join(root, path.normalize(resolve(urlPath)).replace(/^([/\\])+/, ""));
    if (!target.startsWith(root) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      res.statusCode = 404;
      res.end("Not found");
      return;
    }
    const size = fs.statSync(target).size;
    res.setHeader("Content-Type", TYPES[path.extname(target).toLowerCase()] ?? "application/octet-stream");
    res.setHeader("Accept-Ranges", "bytes");
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
    if (range && (range[1] || range[2])) {
      let start = range[1] ? Number(range[1]) : size - Number(range[2]);
      let end = range[1] ? (range[2] ? Math.min(Number(range[2]), size - 1) : size - 1) : size - 1;
      if (start < 0) start = 0;
      if (start >= size || end < start) {
        res.statusCode = 416;
        res.setHeader("Content-Range", `bytes */${size}`);
        res.end();
        return;
      }
      res.statusCode = 206;
      res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
      res.setHeader("Content-Length", String(end - start + 1));
      if (req.method === "HEAD") return void res.end();
      fs.createReadStream(target, { start, end }).pipe(res);
      return;
    }
    res.setHeader("Content-Length", String(size));
    if (req.method === "HEAD") return void res.end();
    fs.createReadStream(target).pipe(res);
  })
  .listen(port, "127.0.0.1", () => console.log(`serving ${root} on http://127.0.0.1:${port}`));
