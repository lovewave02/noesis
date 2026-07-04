import { describe, it, expect } from "vitest";
import { LruCache } from "../../src/query-gen/lru-cache.js";

describe("LruCache", () => {
  it("returns undefined for missing keys", () => {
    const cache = new LruCache<string, string>(2);
    expect(cache.get("missing")).toBeUndefined();
  });

  it("stores and retrieves values", () => {
    const cache = new LruCache<string, string>(2);
    cache.set("a", "1");
    expect(cache.get("a")).toBe("1");
  });

  it("evicts the least recently used entry when over capacity", () => {
    const cache = new LruCache<string, string>(2);
    cache.set("a", "1");
    cache.set("b", "2");
    cache.set("c", "3");

    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("b")).toBe("2");
    expect(cache.get("c")).toBe("3");
  });

  it("refreshes recency on get", () => {
    const cache = new LruCache<string, string>(2);
    cache.set("a", "1");
    cache.set("b", "2");
    cache.get("a");
    cache.set("c", "3");

    expect(cache.get("a")).toBe("1");
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("c")).toBe("3");
  });
});
