import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockRerank } = vi.hoisted(() => ({ mockRerank: vi.fn() }));

vi.mock("../../src/rerank/cross-encoder.js", () => ({
  CrossEncoderReranker: vi.fn().mockImplementation(() => ({ rerank: mockRerank })),
}));

import { RerankService } from "../../src/services/rerank-service.js";
import type { Config } from "../../src/config/index.js";
import type { SearchResult } from "../../src/services/search-service.js";

function buildConfig(overrides: Partial<Config> = {}): Config {
  return {
    RERANK_ENABLED: false,
    RERANK_MODEL: "Xenova/ms-marco-MiniLM-L-6-v2",
    RERANK_TOP_N: 20,
    ...overrides,
  } as Config;
}

function result(chunkId: string, score: number): SearchResult {
  return {
    chunkId,
    content: `content-${chunkId}`,
    score,
    sourceName: "Test",
    docUrl: "https://example.com",
    docTitle: null,
    heading: null,
  };
}

describe("RerankService", () => {
  beforeEach(() => vi.clearAllMocks());

  it("is disabled by default", () => {
    const service = new RerankService({ config: buildConfig() });
    expect(service.isEnabled()).toBe(false);
  });

  it("is enabled when RERANK_ENABLED is true", () => {
    const service = new RerankService({ config: buildConfig({ RERANK_ENABLED: true }) });
    expect(service.isEnabled()).toBe(true);
  });

  it("returns candidates unchanged when disabled", async () => {
    const service = new RerankService({ config: buildConfig() });
    const candidates = [result("a", 0.5), result("b", 0.9)];

    const reranked = await service.rerank("query", candidates);

    expect(reranked).toBe(candidates);
    expect(mockRerank).not.toHaveBeenCalled();
  });

  it("reorders candidates by rerank score when enabled", async () => {
    mockRerank.mockResolvedValue(new Map([["a", 0.9], ["b", 0.1]]));
    const service = new RerankService({ config: buildConfig({ RERANK_ENABLED: true }) });
    const candidates = [result("a", 0.1), result("b", 0.9)];

    const reranked = await service.rerank("query", candidates);

    expect(reranked.map((r) => r.chunkId)).toEqual(["a", "b"]);
    expect(reranked[0].score).toBe(0.9);
  });

  it("falls back to original order when the reranker throws", async () => {
    mockRerank.mockRejectedValue(new Error("model load failed"));
    const service = new RerankService({ config: buildConfig({ RERANK_ENABLED: true }) });
    const candidates = [result("a", 0.5), result("b", 0.9)];

    const reranked = await service.rerank("query", candidates);

    expect(reranked).toEqual(candidates);
  });

  it("returns an empty array unchanged", async () => {
    const service = new RerankService({ config: buildConfig({ RERANK_ENABLED: true }) });
    const reranked = await service.rerank("query", []);
    expect(reranked).toEqual([]);
    expect(mockRerank).not.toHaveBeenCalled();
  });
});
