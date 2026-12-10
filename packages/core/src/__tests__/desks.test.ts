/**
 * Ownership: Core tests for B6 desks (`packages/core/src/__tests__/desks.test.ts`): the address
 * rules (https, host and path only, never rewritten), each desk's payload limits, what is stored
 * (Jobs keeps its sentence only), and what Today reads back.
 */

import { describe, expect, it } from "vitest";
import { checkDeskUrl, parseDeskPost, storedDeskPayload, summarizeDeskPost } from "../index";

describe("checkDeskUrl", () => {
  it("accepts https host and path only, and stores a lower-case host", () => {
    expect(checkDeskUrl("https://example.com/a/b")).toEqual({ ok: true, url: "https://example.com/a/b", host: "example.com" });
    expect(checkDeskUrl("HTTPS://News.Example.COM/Story-1")).toEqual({
      ok: true,
      url: "https://news.example.com/Story-1",
      host: "news.example.com",
    });
    expect(checkDeskUrl("https://example.com")).toMatchObject({ ok: true, url: "https://example.com/" });
  });

  it.each([
    ["http scheme", "http://example.com/a"],
    ["no scheme", "example.com/a"],
    ["protocol-relative", "//example.com/a"],
    ["javascript", "javascript:alert(1)"],
    ["credentials", "https://user:pw@example.com/a"],
    ["user only", "https://user@example.com/a"],
    ["look-alike userinfo", "https://example.com@evil.example/a"],
    ["query string", "https://example.com/a?utm=1"],
    ["empty query", "https://example.com/a?"],
    ["fragment", "https://example.com/a#top"],
    ["explicit port", "https://example.com:8443/a"],
    ["default port written out", "https://example.com:443/a"],
    ["backslash", "https://example.com\\evil.example/a"],
    ["space", "https://example.com/a b"],
    ["newline", "https://example.com/a\n"],
    ["non-ASCII host", "https://exämple.com/a"],
    ["zero-width", "https://exam​ple.com/a"],
    ["IPv4", "https://127.0.0.1/a"],
    ["IPv6", "https://[::1]/a"],
    ["bare name", "https://localhost/a"],
    ["intranet name", "https://intranet/a"],
    ["empty", ""],
  ])("refuses %s", (_label, raw) => {
    expect(checkDeskUrl(raw).ok).toBe(false);
  });

  it("refuses an address over 300 characters", () => {
    expect(checkDeskUrl(`https://example.com/${"a".repeat(300)}`).ok).toBe(false);
  });
});

describe("parseDeskPost", () => {
  const news = (n: number, extra: Record<string, unknown> = {}) => ({
    items: Array.from({ length: n }, (_, i) => ({ headline: `H${i}`, why: `Why ${i}`, url: `https://example.com/${i}`, ...extra })),
  });

  it("rejects an unknown desk, a mismatched desk field and unknown fields", () => {
    expect(parseDeskPost("sports", {}).ok).toBe(false);
    expect(parseDeskPost("news", { desk: "jobs", ...news(1) }).ok).toBe(false);
    expect(parseDeskPost("news", { desk: "news", ...news(1) }).ok).toBe(true);
    expect(parseDeskPost("growth", { lead: "x", surprise: 1 }).ok).toBe(false);
    expect(parseDeskPost("growth", [1]).ok).toBe(false);
  });

  it("growth: lead 160, note 400, meter, plan id", () => {
    expect(parseDeskPost("growth", { lead: "a".repeat(160) }).ok).toBe(true);
    expect(parseDeskPost("growth", { lead: "a".repeat(161) }).ok).toBe(false);
    expect(parseDeskPost("growth", { lead: "x", note: "a".repeat(400) }).ok).toBe(true);
    expect(parseDeskPost("growth", { lead: "x", note: "a".repeat(401) }).ok).toBe(false);
    expect(parseDeskPost("growth", { lead: "two\nlines" }).ok).toBe(false);
    expect(parseDeskPost("growth", { lead: "x", note: "two\nlines are fine here" }).ok).toBe(true);
    expect(parseDeskPost("growth", { lead: "x", note: "hidden‮text" }).ok).toBe(false);
    expect(parseDeskPost("growth", { lead: "x", meter: { done: 3, total: 4, label: "3 of 4 runs" } }).ok).toBe(true);
    expect(parseDeskPost("growth", { lead: "x", meter: { done: 5, total: 4, label: "over" } }).ok).toBe(false);
    expect(parseDeskPost("growth", { lead: "x", meter: { done: 1, total: 0, label: "zero" } }).ok).toBe(false);
    expect(parseDeskPost("growth", { lead: "  " }).ok).toBe(false);
  });

  it("news: 1 to 7 items, line limits, https only, address normalised not rewritten", () => {
    expect(parseDeskPost("news", news(0)).ok).toBe(false);
    expect(parseDeskPost("news", news(1)).ok).toBe(true);
    expect(parseDeskPost("news", news(7)).ok).toBe(true);
    expect(parseDeskPost("news", news(8)).ok).toBe(false);
    expect(parseDeskPost("news", { items: [{ headline: "h".repeat(121), why: "w", url: "https://example.com/a" }] }).ok).toBe(false);
    expect(parseDeskPost("news", { items: [{ headline: "h", why: "w".repeat(161), url: "https://example.com/a" }] }).ok).toBe(false);
    const bad = parseDeskPost("news", { items: [{ headline: "h", why: "w", url: "http://example.com/a" }] });
    expect(bad).toMatchObject({ ok: false });
    expect(!bad.ok && bad.reason).toContain("items[0].url");
    const q = parseDeskPost("news", { items: [{ headline: "h", why: "w", url: "https://example.com/a?x=1" }] });
    expect(q.ok).toBe(false);
  });

  it("jobs: sentence 160, up to 20 listings, closes_day a real day, address rules", () => {
    const listing = (extra: Record<string, unknown> = {}) => ({ role: "Engineer", company: "Acme", url: "https://acme.example/jobs/1", ...extra });
    expect(parseDeskPost("jobs", { sentence: "Nothing new." }).ok).toBe(true);
    expect(parseDeskPost("jobs", { sentence: "a".repeat(161) }).ok).toBe(false);
    expect(parseDeskPost("jobs", { sentence: "ok", listings: Array.from({ length: 20 }, (_, i) => listing({ url: `https://acme.example/j/${i}` })) }).ok).toBe(true);
    expect(parseDeskPost("jobs", { sentence: "ok", listings: Array.from({ length: 21 }, (_, i) => listing({ url: `https://acme.example/j/${i}` })) }).ok).toBe(false);
    expect(parseDeskPost("jobs", { sentence: "ok", listings: [listing({ closes_day: "2026-12-18" })] }).ok).toBe(true);
    expect(parseDeskPost("jobs", { sentence: "ok", listings: [listing({ closes_day: "2026-02-30" })] }).ok).toBe(false);
    expect(parseDeskPost("jobs", { sentence: "ok", listings: [listing({ closes_day: "Friday" })] }).ok).toBe(false);
    expect(parseDeskPost("jobs", { sentence: "ok", listings: [listing({ url: "https://user:pw@acme.example/j" })] }).ok).toBe(false);
    expect(parseDeskPost("jobs", { sentence: "ok", listings: [listing({ url: "https://acme.example/j?ref=1" })] }).ok).toBe(false);
    expect(parseDeskPost("jobs", { sentence: "ok", listings: [listing({ place: "p".repeat(81) })] }).ok).toBe(false);
  });
});

describe("what is stored and what Today reads", () => {
  it("Jobs stores its sentence only; the listings never reach the post", () => {
    const parsed = parseDeskPost("jobs", {
      sentence: "Two kept. None closes soon.",
      listings: [{ role: "Engineer", company: "Acme", url: "https://acme.example/jobs/1", closes_day: "2026-12-10" }],
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const stored = storedDeskPayload(parsed.value);
    expect(JSON.parse(stored)).toEqual({ sentence: "Two kept. None closes soon." });
    expect(stored).not.toContain("acme");
    expect(summarizeDeskPost("jobs", stored)).toEqual({ kind: "jobs", sentence: "Two kept. None closes soon." });
  });

  it("summarises growth and news, and tolerates junk", () => {
    expect(summarizeDeskPost("growth", JSON.stringify({ lead: "Week 6", meter: { done: 3, total: 4, label: "3 of 4" }, note: "n" }))).toEqual({
      kind: "growth",
      lead: "Week 6",
      meter: { done: 3, total: 4, label: "3 of 4" },
      note: "n",
      planArtifactId: null,
    });
    const items = Array.from({ length: 5 }, (_, i) => ({ headline: `H${i}`, why: "w", url: `https://example.com/${i}` }));
    const news = summarizeDeskPost("news", JSON.stringify({ items }));
    expect(news).toMatchObject({ kind: "news", total: 5 });
    expect(news && news.kind === "news" && news.headlines).toHaveLength(3);
    expect(news && news.kind === "news" && news.headlines[0]).toEqual({ headline: "H0", why: "w", host: "example.com" });
    expect(summarizeDeskPost("news", "not json")).toBeNull();
    expect(summarizeDeskPost("jobs", JSON.stringify({ nope: 1 }))).toBeNull();
  });
});
