import { describe, it, expect } from "vitest";
import { parseResponse } from "../../src/query-gen/prompts.js";

describe("parseResponse", () => {
  it("returns a single-element array for rewrite", () => {
    expect(parseResponse("configure crawler schedule\n", "rewrite")).toEqual([
      "configure crawler schedule",
    ]);
  });

  it("strips numbering and bullets for multi-query", () => {
    const raw = "1. crawler schedule config\n2) how to set crawl interval\n- schedule crawl jobs";
    expect(parseResponse(raw, "multi-query")).toEqual([
      "crawler schedule config",
      "how to set crawl interval",
      "schedule crawl jobs",
    ]);
  });

  it("caps multi-query results at 3", () => {
    const raw = "one\ntwo\nthree\nfour";
    expect(parseResponse(raw, "multi-query")).toEqual(["one", "two", "three"]);
  });

  it("returns the full trimmed passage for hyde", () => {
    const raw = "  The crawler schedule is configured via cron syntax.  ";
    expect(parseResponse(raw, "hyde")).toEqual([
      "The crawler schedule is configured via cron syntax.",
    ]);
  });

  it("returns an empty array for blank input", () => {
    expect(parseResponse("   \n  ", "rewrite")).toEqual([]);
    expect(parseResponse("", "hyde")).toEqual([]);
  });
});
