import { describe, it, expect } from "vitest";
import { cleanFtsQuery, lastTokenPrefix } from "../../src/search/query-preprocessing.js";

describe("cleanFtsQuery", () => {
  it("strips leading question boilerplate", () => {
    expect(cleanFtsQuery("how do I configure the crawler schedule?")).toBe(
      "configure the crawler schedule",
    );
  });

  it("strips 'what is' boilerplate", () => {
    expect(cleanFtsQuery("what is the content hash used for?")).toBe(
      "the content hash used for",
    );
  });

  it("strips 'how to' boilerplate", () => {
    expect(cleanFtsQuery("how to configure retries")).toBe("configure retries");
  });

  it("preserves quoted phrases", () => {
    expect(cleanFtsQuery('"content hash" dedup')).toBe('"content hash" dedup');
  });

  it("preserves OR / negation syntax", () => {
    expect(cleanFtsQuery("crawler OR importer -deprecated")).toBe(
      "crawler OR importer -deprecated",
    );
  });

  it("falls back to the trimmed original when stripping empties the text", () => {
    expect(cleanFtsQuery("how do I")).toBe("how do I");
  });

  it("trims whitespace and trailing question marks", () => {
    expect(cleanFtsQuery("  configure the schedule?  ")).toBe("configure the schedule");
  });
});

describe("lastTokenPrefix", () => {
  it("returns a prefix tsquery term for the last token", () => {
    expect(lastTokenPrefix("configure the craw")).toBe("craw:*");
  });

  it("returns null for stopword last tokens", () => {
    expect(lastTokenPrefix("configure the")).toBeNull();
  });

  it("returns null for single-character last tokens", () => {
    expect(lastTokenPrefix("a b c")).toBeNull();
  });

  it("returns null for empty input", () => {
    expect(lastTokenPrefix("")).toBeNull();
  });

  it("strips punctuation from the last token", () => {
    expect(lastTokenPrefix("content hash!!!")).toBe("hash:*");
  });
});
