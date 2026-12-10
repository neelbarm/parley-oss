// Ownership: tests for the LRU cache used by artifact detail/text caching.
import { describe, expect, it } from "vitest";
import { Lru } from "./lru";

describe("Lru", () => {
  it("evicts the least recently used entry past its cap", () => {
    const c = new Lru<number>(3);
    c.set("a", 1);
    c.set("b", 2);
    c.set("c", 3);
    c.get("a"); // a is now freshest; b is oldest
    c.set("d", 4);
    expect(c.size).toBe(3);
    expect(c.get("b")).toBeUndefined();
    expect(c.get("a")).toBe(1);
    expect(c.get("d")).toBe(4);
  });
  it("caps at 50 by default", () => {
    const c = new Lru<number>();
    for (let i = 0; i < 80; i++) c.set(String(i), i);
    expect(c.size).toBe(50);
    expect(c.get("0")).toBeUndefined();
    expect(c.get("79")).toBe(79);
  });
});
