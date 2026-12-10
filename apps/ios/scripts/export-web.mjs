#!/usr/bin/env node
/**
 * Ownership: Builds the hosted web app (the Home Screen web build of the iPhone app) into apps/ios/dist-web.
 * Run from the repo root:  pnpm ios:web:export
 *
 * - Bakes in EXPO_PUBLIC_PARLEY_HOSTED=1 (localStorage pairing) and the Convex URLs.
 * - Convex URLs: EXPO_PUBLIC_CONVEX_URL / EXPO_PUBLIC_CONVEX_SITE_URL from the environment, else from apps/ios/.env.local
 *   (the same file the app already uses; its contents are never printed). Deployment hostnames are public, not secrets.
 * - Writes vercel.json (SPA rewrite, strict headers, CSP built from the two hosts and the hashes of any inline scripts,
 *   all from src/lib/webHeaders.ts) into dist-web, and a copy at apps/ios/vercel.json. Pass --no-build to only rebuild vercel.json from an existing dist-web.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildVercelConfig } from "../src/lib/webHeaders.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist-web");

function fromEnvFile(file, name) {
  try {
    const line = fs
      .readFileSync(file, "utf8")
      .split("\n")
      .find((l) => l.startsWith(`${name}=`));
    return line ? line.slice(name.length + 1).trim().replace(/^["']|["']$/g, "") : undefined;
  } catch {
    return undefined;
  }
}
const pick = (name) => process.env[name] || fromEnvFile(path.join(root, ".env.local"), name) || fromEnvFile(path.join(root, ".env"), name);

function host(url, suffix, label) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`${label} is missing or not a URL.`);
  }
  if (u.protocol !== "https:" || !u.hostname.endsWith(suffix)) throw new Error(`${label} must be https://<deployment>${suffix}.`);
  return u.hostname;
}

const convexUrl = pick("EXPO_PUBLIC_CONVEX_URL");
const siteUrl = pick("EXPO_PUBLIC_CONVEX_SITE_URL") || (convexUrl ? convexUrl.replace(".convex.cloud", ".convex.site") : undefined);
const cloudHost = host(convexUrl, ".convex.cloud", "EXPO_PUBLIC_CONVEX_URL");
const siteHost = host(siteUrl, ".convex.site", "EXPO_PUBLIC_CONVEX_SITE_URL");

if (!process.argv.includes("--no-build")) {
  fs.rmSync(dist, { recursive: true, force: true });
  const r = spawnSync("npx", ["expo", "export", "--platform", "web", "--output-dir", "dist-web"], {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      NODE_ENV: "production",
      EXPO_PUBLIC_PARLEY_HOSTED: "1",
      EXPO_PUBLIC_CONVEX_URL: `https://${cloudHost}`,
      EXPO_PUBLIC_CONVEX_SITE_URL: `https://${siteHost}`,
    },
  });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

// Vercel's upload skips every directory named `node_modules` (and the export puts package assets — the
// Inter/JetBrains fonts, expo-router's images — under assets/__node_modules/.pnpm/…/node_modules/…), so
// on the live site those files 404 and every screen falls back to Times. Rename those path segments and
// rewrite the references in the bundle.
{
  const assetsDir = path.join(dist, "assets");
  const segMap = { __node_modules: "nm", node_modules: "nm", ".pnpm": "pnpm" };
  const moves = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) walk(full);
      else {
        const rel = path.relative(dist, full).split(path.sep);
        if (rel.some((s) => s in segMap)) moves.push(rel);
      }
    }
  };
  if (fs.existsSync(assetsDir)) walk(assetsDir);
  const urlMap = new Map();
  for (const rel of moves) {
    // Vercel also fails to match a raw "@" in a static path (only %40 works), so drop "@" and "+" too.
    // A leading "_" also failed to serve, so a scope "@x" becomes "x" and other "@"/"+" become "-".
    const next = rel.map((s) => (segMap[s] ?? s).replace(/^@/, "").replace(/[@+]/g, "-"));
    const to = path.join(dist, ...next);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(path.join(dist, ...rel), to);
    urlMap.set(`/${rel.join("/")}`, `/${next.join("/")}`);
  }
  for (const s of Object.keys(segMap)) {
    const leftover = path.join(assetsDir, s);
    if (fs.existsSync(leftover)) fs.rmSync(leftover, { recursive: true, force: true });
  }
  if (urlMap.size > 0) {
    const textFiles = [];
    const walkText = (dir) => {
      for (const name of fs.readdirSync(dir)) {
        const full = path.join(dir, name);
        if (fs.statSync(full).isDirectory()) walkText(full);
        else if (/\.(js|mjs|css|html|json|webmanifest)$/.test(name)) textFiles.push(full);
      }
    };
    walkText(dist);
    const edit = (map) => {
      const touched = new Set();
      for (const f of textFiles) {
        if (!fs.existsSync(f)) continue;
        let t = fs.readFileSync(f, "utf8");
        let changed = false;
        for (const [from, to] of map) {
          if (t.includes(from)) {
            t = t.split(from).join(to);
            changed = true;
          }
        }
        if (changed) {
          fs.writeFileSync(f, t);
          touched.add(f);
        }
      }
      return touched;
    };
    // Files under /_expo are served immutable for a year and named by a hash of their original content,
    // so a file whose content changed here must get a new name, and so must every file naming it.
    let touched = edit(urlMap);
    const renamed = new Set();
    while (true) {
      const nameMap = new Map();
      for (const f of touched) {
        const rel = path.relative(dist, f).split(path.sep).join("/");
        if (!rel.startsWith("_expo/") || renamed.has(f)) continue;
        const ext = path.extname(f);
        const digest = createHash("sha256").update(fs.readFileSync(f)).digest("hex").slice(0, 8);
        const nextFile = f.slice(0, -ext.length) + `-r${digest}` + ext;
        fs.renameSync(f, nextFile);
        renamed.add(nextFile);
        const i = textFiles.indexOf(f);
        if (i >= 0) textFiles[i] = nextFile;
        nameMap.set(path.basename(f), path.basename(nextFile));
      }
      if (nameMap.size === 0) break;
      touched = edit(nameMap);
    }
    console.log(`dist-web: renamed ${renamed.size} bundle file(s) so cached copies are not reused.`);
  }
  // Nothing the host would skip may remain.
  const bad = [];
  const scan = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      if (name === "node_modules" || name === "__node_modules" || name === ".pnpm") bad.push(path.relative(dist, path.join(dir, name)));
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) scan(full);
    }
  };
  scan(dist);
  if (bad.length) throw new Error(`dist-web still has host-skipped folders: ${bad.slice(0, 3).join(", ")}`);
  console.log(`dist-web: moved ${urlMap.size} package asset(s) out of node_modules paths.`);
}

// pdf.js runs its parser in a same-origin worker (CSP worker-src 'self', no blob:); `.js` so every host serves a JavaScript type.
fs.mkdirSync(path.join(dist, "pdfjs"), { recursive: true });
fs.copyFileSync(path.join(root, "node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs"), path.join(dist, "pdfjs/pdf.worker.min.js"));

for (const f of ["index.html", "manifest.webmanifest", "icon-192.png", "icon-512.png", "apple-touch-icon.png", "sw.js", "pdfjs/pdf.worker.min.js"]) {
  if (!fs.existsSync(path.join(dist, f))) throw new Error(`dist-web/${f} is missing from the export.`);
}

// Inline scripts (if the export has any) are allowed by hash, never by 'unsafe-inline'.
const html = fs.readFileSync(path.join(dist, "index.html"), "utf8");
const hashes = [];
for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
  if (/\bsrc=/.test(m[1]) || !m[2].trim()) continue;
  hashes.push(`'sha256-${createHash("sha256").update(m[2]).digest("base64")}'`);
}

const vercel = buildVercelConfig({ cloudHost, siteHost }, hashes);
const out = `${JSON.stringify(vercel, null, 2)}\n`;
fs.writeFileSync(path.join(dist, "vercel.json"), out);
fs.writeFileSync(path.join(root, "vercel.json"), out);
console.log(`dist-web ready: ${path.relative(process.cwd(), dist)} (vercel.json written; ${hashes.length} inline script hash(es))`);
