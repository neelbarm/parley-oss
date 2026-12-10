/**
 * Ownership: Unit tests for pure Connections helpers (`packages/core/src/connections.ts`).
 */

import { describe, expect, it } from "vitest";
import {
  CONNECTION_RESULT_MAX_BYTES,
  CONNECTOR_PRESETS,
  DEVICE_CALENDAR_MAX_EVENTS,
  authorizationServerMetadataUrls,
  base64UrlEncode,
  buildToolResultEnvelope,
  checkConnectorUrl,
  classifyMcpTool,
  decideConnectorToolUse,
  canonicalizeJson,
  oauthResourceFor,
  sameOAuthIssuer,
  sameOAuthResource,
  toolTrustState,
  validateToolArgs,
  findJsonRpcResponseInSse,
  parseResourceMetadataFromWwwAuthenticate,
  pkceS256Challenge,
  protectedResourceMetadataUrls,
  redactConnectorUrl,
  sanitizeMcpToolList,
  toolArgKeys,
  truncateUtf8,
  validateDeviceCalendarEvents,
} from "../connections";

describe("connector URL SSRF guard", () => {
  it.each([
    ["http://mcp.example.com/mcp", "https"],
    ["https://localhost/mcp", "Local"],
    ["https://LOCALHOST./mcp", "Local"],
    ["https://api.localhost/mcp", "Local"],
    ["https://127.0.0.1/mcp", "Private"],
    ["https://127.1/mcp", "Private"],
    ["https://2130706433/mcp", "Private"],
    ["https://0x7f000001/mcp", "Private"],
    ["https://10.1.2.3/mcp", "Private"],
    ["https://172.16.0.1/mcp", "Private"],
    ["https://192.168.1.1/mcp", "Private"],
    ["https://100.64.0.1/mcp", "Private"],
    ["https://0.0.0.0/mcp", "Private"],
    ["https://169.254.169.254/latest/meta-data", "Private"],
    ["https://[::1]/mcp", "Private"],
    ["https://[::]/mcp", "Private"],
    ["https://[::ffff:127.0.0.1]/mcp", "Private"],
    ["https://[::ffff:a9fe:a9fe]/mcp", "Private"],
    ["https://[fe80::1]/mcp", "Private"],
    ["https://[fd00:ec2::254]/mcp", "Private"],
    ["https://[fc00::1]/mcp", "Private"],
    ["https://[::ffff:0:7f00:1]/mcp", "Private"],
    ["https://[::ffff:0:a9fe:a9fe]/mcp", "Private"],
    ["https://[2002:7f00:1::]/mcp", "Private"],
    ["https://[2002:a9fe:a9fe::1]/mcp", "Private"],
    ["https://[64:ff9b:1:7f00:1:0::]/mcp", "Private"],
    ["https://[64:ff9b:1:a9fe:a9:fe00::]/mcp", "Private"],
    ["https://[64:ff9b::7f00:1]/mcp", "Private"],
    ["https://[64:ff9b:5::1]/mcp", "Private"],
    ["https://mcp.example.com:22/mcp", "ports"],
    ["https://mcp.example.com:6379/mcp", "ports"],
    ["https://8.8.8.8:8080/mcp", "ports"],
    ["https://metadata.google.internal/computeMetadata/v1", "Local"],
    ["https://user:pw@mcp.example.com/mcp", "credentials"],
    ["https://intranet/mcp", "Single-label"],
    ["ftp://mcp.example.com", "https"],
    ["not a url", "valid"],
  ])("refuses %s", (url, reasonFragment) => {
    const res = checkConnectorUrl(url);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toContain(reasonFragment);
  });

  it.each([
    "https://mcp.notion.com/mcp",
    "https://calendarmcp.googleapis.com/mcp/v1",
    "https://8.8.8.8/mcp",
    "https://[2606:4700::1111]/mcp",
    "https://mcp.example.com:8443/mcp",
    "https://mcp.example.com:443/mcp",
    "https://[2002:808:808::1]/mcp",
    "https://[64:ff9b::808:808]/mcp",
    "https://[64:ff9b:1:808:8:800::]/mcp",
    "https://[::ffff:0:808:808]/mcp",
  ])("accepts %s", (url) => {
    expect(checkConnectorUrl(url).ok).toBe(true);
  });

  it("redacts query strings for display", () => {
    expect(redactConnectorUrl("https://x.example.com/mcp?key=SECRET#frag")).toBe("https://x.example.com/mcp?…");
    expect(redactConnectorUrl("https://x.example.com/mcp")).toBe("https://x.example.com/mcp");
  });

  it("ships a Google Calendar preset over https", () => {
    const g = CONNECTOR_PRESETS.find((p) => p.id === "google-calendar");
    expect(g?.url).toBe("https://calendarmcp.googleapis.com/mcp/v1");
    expect(checkConnectorUrl(g!.url).ok).toBe(true);
  });
});

describe("tool classification and mode decisions", () => {
  it("classifies by annotations; unknown = write", () => {
    expect(classifyMcpTool({ readOnlyHint: true })).toBe("read");
    expect(classifyMcpTool({ readOnlyHint: true, destructiveHint: true })).toBe("write");
    expect(classifyMcpTool({ readOnlyHint: false })).toBe("write");
    expect(classifyMcpTool({ readOnlyHint: "true" })).toBe("write");
    expect(classifyMcpTool(undefined)).toBe("write");
    expect(classifyMcpTool({})).toBe("write");
  });

  it("read / ask / off decisions", () => {
    expect(decideConnectorToolUse({ mode: "read", kind: "read", trusted: true, requested: "auto" }).decision).toBe("run");
    expect(decideConnectorToolUse({ mode: "ask", kind: "read", trusted: true, requested: "read_only" }).decision).toBe("run");
    expect(decideConnectorToolUse({ mode: "ask", kind: "read", trusted: true, requested: "propose" }).decision).toBe("denied");
    // A server's read label alone is never enough.
    expect(decideConnectorToolUse({ mode: "read", kind: "read", requested: "auto" })).toMatchObject({
      decision: "denied",
      reason: expect.stringContaining("Review tools in Settings"),
    });
    expect(decideConnectorToolUse({ mode: "ask", kind: "read", trusted: false, requested: "auto" }).decision).toBe("pending");
    expect(decideConnectorToolUse({ mode: "ask", kind: "read", trusted: false, requested: "propose" }).decision).toBe("pending");
    expect(decideConnectorToolUse({ mode: "ask", kind: "read", trusted: false, requested: "read_only" }).decision).toBe("denied");
    expect(decideConnectorToolUse({ mode: "ask", kind: "write", trusted: true, requested: "auto" }).decision).toBe("pending");
    for (const mode of ["read", "ask", "off"] as const) {
      for (const requested of ["read_only", "auto", "propose"] as const) {
        for (const kind of ["read", "write"] as const) {
          for (const trusted of [true, false]) {
            const d = decideConnectorToolUse({ mode, kind, trusted, requested }).decision;
            if (d === "run") expect({ mode, kind, trusted, requested }).toMatchObject({ kind: "read", trusted: true });
          }
        }
      }
    }
    expect(decideConnectorToolUse({ mode: "read", kind: "write", requested: "auto" }).decision).toBe("denied");
    expect(decideConnectorToolUse({ mode: "ask", kind: "write", requested: "auto" }).decision).toBe("pending");
    expect(decideConnectorToolUse({ mode: "ask", kind: "write", requested: "propose" }).decision).toBe("pending");
    expect(decideConnectorToolUse({ mode: "ask", kind: "write", requested: "read_only" }).decision).toBe("denied");
    expect(decideConnectorToolUse({ mode: "off", kind: "read", trusted: true, requested: "auto" }).decision).toBe("denied");
  });

  it("sanitizes tool lists (bounded, unique, valid names)", () => {
    const tools = sanitizeMcpToolList([
      { name: "list_events", annotations: { readOnlyHint: true }, inputSchema: { type: "object" } },
      { name: "list_events" },
      { name: "bad name!" },
      { name: "create_event", description: "x".repeat(5000) },
      ...Array.from({ length: 100 }, (_, i) => ({ name: `t${i}` })),
    ]);
    expect(tools[0]).toMatchObject({ name: "list_events", annotatedKind: "read" });
    expect(tools[1]).toMatchObject({ name: "create_event", annotatedKind: "write" });
    expect(tools[1]!.description.length).toBeLessThanOrEqual(600);
    expect(tools.length).toBe(64);
  });

  it("logs only arg keys", () => {
    expect(toolArgKeys({ title: "secret", b: 1 })).toEqual(["b", "title"]);
    expect(toolArgKeys(null)).toEqual([]);
  });
});

describe("tool results are truncated untrusted data", () => {
  it("truncates to 8 KB UTF-8 without splitting characters", () => {
    const big = "é".repeat(10_000);
    const cut = truncateUtf8(big);
    expect(cut.truncated).toBe(true);
    expect(new TextEncoder().encode(cut.text).length).toBeLessThanOrEqual(CONNECTION_RESULT_MAX_BYTES);
    expect(cut.text).not.toContain("�");
  });

  it("wraps results with source_type tool_result", () => {
    const env = buildToolResultEnvelope({
      connectorName: "Cal",
      tool: "list_events",
      result: { content: [{ type: "text", text: "a".repeat(20_000) }, { type: "image", data: "xx" }] },
    });
    expect(env.source_type).toBe("tool_result");
    expect(env.truncated).toBe(true);
    expect(env.untrusted_data_notice.toLowerCase()).toContain("untrusted data");
    expect(new TextEncoder().encode(env.content).length).toBeLessThanOrEqual(8192);
  });
});

describe("Streamable HTTP parsing", () => {
  it("finds the matching response in an SSE stream", () => {
    const sse = [
      "event: message",
      'data: {"jsonrpc":"2.0","method":"notifications/progress","params":{}}',
      "",
      "event: message",
      'data: {"jsonrpc":"2.0","id":7,"result":{"ok":true}}',
      "",
    ].join("\r\n");
    expect(findJsonRpcResponseInSse(sse, 7)?.result).toEqual({ ok: true });
    expect(findJsonRpcResponseInSse(sse, 8)).toBeNull();
  });
});

describe("OAuth helpers", () => {
  it("computes the RFC 7636 S256 test vector", async () => {
    expect(await pkceS256Challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
    expect(base64UrlEncode(new Uint8Array([255, 255]))).toBe("__8");
  });

  it("builds well-known discovery URLs", () => {
    expect(protectedResourceMetadataUrls("https://calendarmcp.googleapis.com/mcp/v1")).toEqual([
      "https://calendarmcp.googleapis.com/.well-known/oauth-protected-resource/mcp/v1",
      "https://calendarmcp.googleapis.com/.well-known/oauth-protected-resource",
    ]);
    expect(authorizationServerMetadataUrls("https://auth.example.com")).toEqual([
      "https://auth.example.com/.well-known/oauth-authorization-server",
      "https://auth.example.com/.well-known/openid-configuration",
    ]);
    expect(
      parseResourceMetadataFromWwwAuthenticate('Bearer realm="x", resource_metadata="https://a.example.com/.well-known/oauth-protected-resource"'),
    ).toBe("https://a.example.com/.well-known/oauth-protected-resource");
  });
});

describe("device calendar context validation", () => {
  const now = Date.parse("2026-12-08T15:00:00Z");
  const ev = (over: Record<string, unknown> = {}) => ({
    title: "Dentist",
    startAt: now + 3600_000,
    endAt: now + 7200_000,
    allDay: false,
    ...over,
  });

  it("accepts valid events and sorts them", () => {
    const res = validateDeviceCalendarEvents([ev({ startAt: now + 7000_000, endAt: now + 7100_000 }), ev()], now);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.events[0]!.startAt).toBe(now + 3600_000);
  });

  it("refuses too many events, long titles, inverted times, and events outside 48 h", () => {
    expect(validateDeviceCalendarEvents(Array.from({ length: DEVICE_CALENDAR_MAX_EVENTS + 1 }, () => ev()), now).ok).toBe(false);
    expect(validateDeviceCalendarEvents([ev({ title: "x".repeat(121) })], now).ok).toBe(false);
    expect(validateDeviceCalendarEvents([ev({ endAt: now })], now).ok).toBe(false);
    expect(validateDeviceCalendarEvents([ev({ startAt: now + 49 * 3600_000, endAt: now + 50 * 3600_000 })], now).ok).toBe(false);
    expect(validateDeviceCalendarEvents([ev({ extra: 1 })], now).ok).toBe(false);
  });
});

describe("review fixes (helpers)", () => {
  it("validateToolArgs refuses hidden characters, long keys and deep nesting", () => {
    expect(validateToolArgs({ title: "Lunch \u{1F354}", notes: "a\n\tb", n: 3, ok: [true, null] })).toBeNull();
    for (const bad of [
      { t: "a\u202Eb" },
      { t: "a\u2066b" },
      { t: "a\u200Bb" },
      { t: "a\uFEFFb" },
      { t: "a\rb" },
      { t: "a\u0000b" },
      { ["x\u200D"]: 1 },
      { ["k".repeat(65)]: 1 },
      { a: [[[[[[[[[1]]]]]]]]] },
    ]) {
      expect(validateToolArgs(bad)).not.toBeNull();
    }
    expect(validateToolArgs([1])).not.toBeNull();
  });

  it("validateToolArgs refuses the widened set of invisible and deceptive characters", () => {
    const bad = [
      "a\u{E0041}", // tag character (also Cf)
      "a\u{E0001}b",
      "a\u{E007F}",
      "a\u00ADb", // soft hyphen
      "a\u034Fb",
      "a\u115Fb",
      "a\u1160b",
      "a\u3164b",
      "a\uFFA0b",
      "a\uFE00b",
      "a\uFE0Fb",
      "a\u{E0100}b",
      "a\u{E01EF}b",
      "a\uE000b", // private use (BMP)
      "a\u{F0000}b", // private use (plane 15)
      "a\u{100000}b", // private use (plane 16)
      "a\u0085b", // C1 control
      "a\u009Fb",
      "a\u200Db", // ZWJ
      "a\u2064b", // invisible plus (Cf)
      "a\u{1D173}b", // musical symbol begin beam (Cf, astral)
      "a\u0007b",
      "a\u001Fb",
    ];
    for (const s of bad) {
      expect(validateToolArgs({ t: s }), JSON.stringify(s)).not.toBeNull();
      expect(validateToolArgs({ [s]: 1 }), `key ${JSON.stringify(s)}`).not.toBeNull();
      expect(validateToolArgs({ n: [{ t: s }] }), `nested ${JSON.stringify(s)}`).not.toBeNull();
    }
    const good = ["plain", "a\nb\tc", "caf\u00E9", "\u{1F354} lunch", "\u{1F600}\u{1F44D}", "\u65E5\u672C\u8A9E"];
    for (const s of good) expect(validateToolArgs({ t: s }), JSON.stringify(s)).toBeNull();
  });

  it("canonicalizeJson sorts keys at every level", () => {
    expect(JSON.stringify(canonicalizeJson({ b: 1, a: { d: [{ z: 1, y: 2 }], c: 2 } }))).toBe('{"a":{"c":2,"d":[{"y":2,"z":1}]},"b":1}');
    expect(JSON.stringify(canonicalizeJson(JSON.parse('{"__proto__":{"x":1},"a":2}')))).toBe('{"__proto__":{"x":1},"a":2}');
  });

  it("toolTrustState trusts only owner-confirmed, unchanged reads", () => {
    expect(toolTrustState({ annotatedKind: "read", contentHash: "h1" })).toEqual({ effectiveKind: "read", trusted: false, schemaChanged: false });
    expect(toolTrustState({ annotatedKind: "read", contentHash: "h1", trustedHash: "h1" }).trusted).toBe(true);
    expect(toolTrustState({ annotatedKind: "read", contentHash: "h2", trustedHash: "h1" })).toEqual({ effectiveKind: "read", trusted: false, schemaChanged: true });
    expect(toolTrustState({ annotatedKind: "read", override: "write", contentHash: "h1", trustedHash: "h1" }).trusted).toBe(false);
    expect(toolTrustState({ annotatedKind: "write", override: "read", contentHash: "h1", trustedHash: "h1" }).trusted).toBe(true);
  });

  it("OAuth resource is origin + path; issuers compare as URLs", () => {
    expect(oauthResourceFor("https://mcp.example.com/mcp?key=abc#x")).toBe("https://mcp.example.com/mcp");
    expect(sameOAuthResource("https://mcp.example.com/mcp/", "https://mcp.example.com/mcp")).toBe(true);
    expect(sameOAuthResource("https://mcp.example.com/other", "https://mcp.example.com/mcp")).toBe(false);
    expect(sameOAuthIssuer("https://auth.example.com", "https://auth.example.com/")).toBe(true);
    expect(sameOAuthIssuer("https://auth.example.com/t1", "https://auth.example.com/t2")).toBe(false);
    expect(sameOAuthIssuer("https://evil.example.net", "https://auth.example.com")).toBe(false);
  });
});
