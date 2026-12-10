// Ownership: tests that the shipped network scope is pinned to the single build-time Convex deployment.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BASE_CONNECT_SRC, buildCsp, buildScope, httpsHost } from "./tauri-scope.mjs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

const CLOUD = "https://example-deploy-123.convex.cloud";
const SITE = "https://example-deploy-123.convex.site";

describe("buildScope", () => {
  it("pins connect-src and the http scope to exactly the one deployment host", () => {
    const s = buildScope({ convexUrl: CLOUD, siteUrl: SITE });
    expect(s.csp).toContain("connect-src 'self' ipc: http://ipc.localhost https://example-deploy-123.convex.cloud wss://example-deploy-123.convex.cloud https://example-deploy-123.convex.site;");
    expect(s.csp).not.toContain("*");
    expect(s.capability?.permissions).toEqual([{ identifier: "http:default", allow: [{ url: "https://example-deploy-123.convex.site/files/*" }] }]);
    expect(JSON.stringify(s.capability)).not.toContain("*.");
  });
  it("fails closed without a valid https host: no remote connect-src, no http capability", () => {
    for (const bad of [undefined, "", "http://x.convex.site", "not a url", "https://user:pw@x.convex.site", "https://x.convex.site;evil.com"]) {
      const s = buildScope({ convexUrl: bad, siteUrl: bad });
      expect(s.capability).toBeNull();
      expect(s.csp).toContain("connect-src 'self' ipc: http://ipc.localhost;");
    }
  });
  it("only dev builds may talk to the local Vite server", () => {
    expect(buildScope({ convexUrl: CLOUD, siteUrl: SITE }).csp).not.toContain("localhost:1420");
    expect(buildScope({ convexUrl: CLOUD, siteUrl: SITE, dev: true }).csp).toContain("ws://localhost:1420");
  });
  it("keeps frames, objects and base-uri locked", () => {
    const { csp } = buildScope({ convexUrl: CLOUD, siteUrl: SITE });
    for (const d of ["frame-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"]) expect(csp).toContain(d);
  });
  it("allows media only from the site's signed-file path, images never from the network, and workers only from self/blob", () => {
    const { csp } = buildScope({ convexUrl: CLOUD, siteUrl: SITE });
    // Every <img> is a blob: or data: URL; only <audio>/<video> load a signed URL directly.
    expect(csp).toContain("media-src 'self' blob: https://example-deploy-123.convex.site/files/signed/;");
    expect(csp).toContain("img-src 'self' data: blob:;");
    expect(csp).not.toMatch(/img-src[^;]*https:/);
    expect(csp).toContain("worker-src 'self' blob:;");
    expect(csp).not.toContain("convex.cloud;");
    const bare = buildScope({});
    expect(bare.csp).toContain("media-src 'self' blob:;");
    expect(bare.csp).not.toContain("https://");
  });
});

describe("httpsHost", () => {
  it("accepts a plain https host and rejects everything else", () => {
    expect(httpsHost(CLOUD)).toBe("example-deploy-123.convex.cloud");
    expect(httpsHost("wss://x.convex.cloud")).toBeNull();
  });
});

// TR1: the runner starts its CLI from Rust with fixed argv. No shell plugin, no shell capability, no new CSP source.
describe("runner adds no shell and no network source", () => {
  it("has no shell plugin in Cargo.toml, package.json, the Rust code or the capabilities", () => {
    const cargo = read("../src-tauri/Cargo.toml");
    const pkg = read("../package.json");
    const lib = read("../src-tauri/src/lib.rs");
    const caps = read("../src-tauri/capabilities/default.json");
    expect(cargo).not.toMatch(/tauri-plugin-shell/);
    expect(pkg).not.toMatch(/plugin-shell/);
    expect(lib).not.toMatch(/tauri_plugin_shell/);
    expect(caps).not.toMatch(/shell:/);
    const perms = JSON.parse(caps).permissions.map((p) => (typeof p === "string" ? p : p.identifier));
    expect(perms.filter((p) => p.startsWith("allow-runner-")).sort()).toEqual([
      "allow-runner-cancel",
      "allow-runner-pick-binary",
      "allow-runner-resume",
      "allow-runner-run",
      "allow-runner-set-switches",
      "allow-runner-status",
    ]);
    expect(JSON.parse(caps).windows).toEqual(["main"]);
  });

  it("keeps the checked-in CSP equal to the fail-closed base (no source added for the runner)", () => {
    const conf = JSON.parse(read("../src-tauri/tauri.conf.json"));
    expect(conf.app.security.csp).toBe(buildCsp(BASE_CONNECT_SRC));
    expect(conf.plugins?.shell).toBeUndefined();
  });
});
