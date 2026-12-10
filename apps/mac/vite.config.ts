// Vite config for the Parley Mac webview and the `pnpm mac:web` browser preview.
// Reads the public Convex URLs from the repo-root .env.local (never secrets), proxies owner file
// fetches in the browser preview (the /files route has no CORS), and — only when explicitly enabled
// with PARLEY_DEV_SESSION_FILE — serves a local dev session to 127.0.0.1 for live-mode QA.
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";

const repoRoot = path.resolve(import.meta.dirname, "../..");

function devSessionBridge(file: string | undefined): Plugin {
  return {
    name: "parley-dev-session-bridge",
    apply: "serve",
    configureServer(server) {
      if (!file) return;
      server.middlewares.use("/__parley/dev-session", (req, res) => {
        const remote = req.socket.remoteAddress ?? "";
        if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remote)) {
          res.statusCode = 403;
          res.end();
          return;
        }
        try {
          const parsed = JSON.parse(fs.readFileSync(path.resolve(repoRoot, file), "utf8")) as { sessionToken?: string };
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", "no-store");
          res.end(JSON.stringify({ sessionToken: parsed.sessionToken ?? null }));
        } catch {
          res.statusCode = 404;
          res.end();
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, repoRoot, ["CONVEX_", "VITE_"]);
  const convexUrl = env.VITE_CONVEX_URL ?? env.CONVEX_URL ?? "";
  const siteUrl = env.VITE_CONVEX_SITE_URL ?? env.CONVEX_SITE_URL ?? "";
  return {
    plugins: [react(), devSessionBridge(process.env.PARLEY_DEV_SESSION_FILE)],
    clearScreen: false,
    define: {
      "import.meta.env.VITE_CONVEX_URL": JSON.stringify(convexUrl),
      "import.meta.env.VITE_CONVEX_SITE_URL": JSON.stringify(siteUrl),
    },
    server: {
      port: 1420,
      strictPort: true,
      ...(siteUrl
        ? { proxy: { "/__convex-site": { target: siteUrl, changeOrigin: true, rewrite: (p: string) => p.replace(/^\/__convex-site/, "") } } }
        : {}),
    },
    envPrefix: ["VITE_", "TAURI_ENV_"],
    build: {
      target: "safari17",
      sourcemap: mode === "development",
      chunkSizeWarningLimit: 1500,
    },
  };
});
