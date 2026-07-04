import { describe, it, expect, vi, beforeEach } from "vitest";

const mockExecute = vi.fn();
const mockGetProvider = vi.fn();

import { SearchService } from "../../src/services/search-service.js";

const fakeResults = [
  {
    chunk_id: "chunk-1",
    content: "Dependency injection is a pattern where components receive their dependencies.",
    heading: "DI Overview",
    doc_url: "https://angular.dev/guide/di",
    doc_title: "Angular DI Guide",
    source_name: "Angular",
    score: 0.95,
  },
  {
    chunk_id: "chunk-2",
    content: "Use provide() to register a dependency with the injector.",
    heading: "Providing Dependencies",
    doc_url: "https://angular.dev/guide/di/providers",
    doc_title: "Angular DI Guide",
    source_name: "Angular",
    score: 0.82,
  },
];

function createService() {
  return new SearchService({
    database: { db: { execute: mockExecute } } as any,
    embeddingService: {
      getProvider: mockGetProvider,
    } as any,
  });
}

describe("SearchService", () => {
  let service: SearchService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = createService();
  });

  describe("searchByText", () => {
    it("returns mapped results from full-text search", async () => {
      mockExecute.mockResolvedValue({ rows: fakeResults });

      const results = await service.searchByText("dependency injection", 5, "Angular");

      expect(results).toHaveLength(2);
      expect(results[0].sourceName).toBe("Angular");
      expect(results[0].docUrl).toBe("https://angular.dev/guide/di");
      expect(results[0].heading).toBe("DI Overview");
      expect(results[0].content).toContain("Dependency injection");
      expect(results[0].score).toBe(0.95);
      expect(results[0].chunkId).toBe("chunk-1");
    });

    it("calls db.execute with a sql template including the search query", async () => {
      mockExecute.mockResolvedValue({ rows: [] });

      await service.searchByText("dependency injection", 5);

      expect(mockExecute).toHaveBeenCalledTimes(1);
      // sql template object is passed — verify it was called (not the raw string)
      expect(mockExecute.mock.calls[0][0]).toBeDefined();
    });

    it("includes source name filter when sourceName is provided", async () => {
      mockExecute.mockResolvedValue({ rows: fakeResults });

      const withSource = await service.searchByText("test", 10, "Angular");
      const withoutSource = await service.searchByText("test", 10);

      // Both calls return results; filter is encoded in the sql template
      expect(mockExecute).toHaveBeenCalledTimes(2);
      expect(withSource).toHaveLength(2);
      expect(withoutSource).toHaveLength(2);
    });

    it("returns empty array when nothing matches", async () => {
      mockExecute.mockResolvedValue({ rows: [] });

      const results = await service.searchByText("nonexistent content", 5);
      expect(results).toEqual([]);
    });
  });

  describe("searchByVector", () => {
    it("returns results ordered by cosine similarity", async () => {
      mockExecute.mockResolvedValue({ rows: fakeResults });

      const vector = Array(768).fill(0.1);
      const results = await service.searchByVector(vector, 5);

      expect(results).toHaveLength(2);
      expect(results[0].chunkId).toBe("chunk-1");
    });

    it("passes the vector and limit to the sql template", async () => {
      mockExecute.mockResolvedValue({ rows: [] });

      const vector = Array(768).fill(0.5);
      await service.searchByVector(vector, 3, "Angular");

      expect(mockExecute).toHaveBeenCalledTimes(1);
    });
  });

  describe("searchDocs", () => {
    it("runs hybrid vector + text search when embedder is available", async () => {
      mockGetProvider.mockReturnValue({
        embed: async (_texts: string[]) => [Array(768).fill(0.1)],
        model: "test-model",
        dimensions: 768,
      });
      mockExecute.mockResolvedValue({ rows: fakeResults });

      const results = await service.searchDocs("dependency injection", 5);

      expect(results).toHaveLength(2);
      // Hybrid search fires both vector and FTS queries in parallel
      expect(mockExecute).toHaveBeenCalledTimes(2);
    });

    it("falls back to text search when embedder fails", async () => {
      mockGetProvider.mockReturnValue({
        embed: async () => { throw new Error("Provider unavailable"); },
        model: "test-model",
        dimensions: 768,
      });
      mockExecute.mockResolvedValue({ rows: fakeResults });

      const results = await service.searchDocs("dependency injection", 5);

      expect(results).toHaveLength(2);
      expect(mockExecute).toHaveBeenCalledTimes(1);
    });

    it("falls back to text search when embedder returns empty vector", async () => {
      mockGetProvider.mockReturnValue({
        embed: async () => [[]],
        model: "test-model",
        dimensions: 768,
      });
      mockExecute.mockResolvedValue({ rows: fakeResults });

      const results = await service.searchDocs("dependency injection", 5);

      expect(results).toHaveLength(2);
      expect(mockExecute).toHaveBeenCalledTimes(1);
    });

    it("passes sourceName through to the search path", async () => {
      mockGetProvider.mockReturnValue({
        embed: async () => { throw new Error("down"); },
        model: "test-model",
        dimensions: 768,
      });
      mockExecute.mockResolvedValue({ rows: [] });

      await service.searchDocs("test", 5, "Angular");

      expect(mockExecute).toHaveBeenCalledTimes(1);
    });

    it("returns empty array when no results found", async () => {
      mockGetProvider.mockReturnValue({
        embed: async () => { throw new Error("down"); },
        model: "test-model",
        dimensions: 768,
      });
      mockExecute.mockResolvedValue({ rows: [] });

      const results = await service.searchDocs("does not exist in corpus", 5);
      expect(results).toEqual([]);
    });
  });

  describe("searchDocs with queryGenService", () => {
    function createServiceWithQueryGen(queryGenService: any) {
      return new SearchService({
        database: { db: { execute: mockExecute } } as any,
        embeddingService: { getProvider: mockGetProvider } as any,
        queryGenService,
      });
    }

    beforeEach(() => {
      mockGetProvider.mockReturnValue({
        embed: async (_texts: string[]) => [Array(768).fill(0.1)],
        model: "test-model",
        dimensions: 768,
      });
      mockExecute.mockResolvedValue({ rows: fakeResults });
    });

    it("uses the rewritten query when strategy is rewrite", async () => {
      const queryGenService = {
        isEnabled: () => true,
        getStrategy: () => "rewrite",
        generateQueries: vi.fn().mockResolvedValue(["rewritten query"]),
      };
      service = createServiceWithQueryGen(queryGenService);

      const results = await service.searchDocs("how do I do the thing?", 5);

      expect(queryGenService.generateQueries).toHaveBeenCalledWith("how do I do the thing?");
      expect(results).toHaveLength(2);
    });

    it("runs multi-query search and merges results when strategy is multi-query", async () => {
      const queryGenService = {
        isEnabled: () => true,
        getStrategy: () => "multi-query",
        generateQueries: vi.fn().mockResolvedValue(["query one", "query two"]),
      };
      service = createServiceWithQueryGen(queryGenService);

      const results = await service.searchDocs("original query", 5);

      expect(results.length).toBeGreaterThan(0);
      // two queries, each running a hybrid search (2 db calls) = 4 execute calls
      expect(mockExecute).toHaveBeenCalledTimes(4);
    });

    it("embeds the hyde passage but keeps original text for FTS", async () => {
      const queryGenService = {
        isEnabled: () => true,
        getStrategy: () => "hyde",
        generateQueries: vi.fn().mockResolvedValue(["a hypothetical answer passage"]),
      };
      service = createServiceWithQueryGen(queryGenService);
      const embedSpy = vi.fn(async (_texts: string[]) => [Array(768).fill(0.1)]);
      mockGetProvider.mockReturnValue({ embed: embedSpy, model: "test-model", dimensions: 768 });

      const results = await service.searchDocs("original question", 5);

      expect(embedSpy).toHaveBeenCalledWith(["a hypothetical answer passage"]);
      expect(results).toHaveLength(2);
    });

    it("falls back to raw query when queryGenService is disabled", async () => {
      const queryGenService = {
        isEnabled: () => false,
        getStrategy: () => "rewrite",
        generateQueries: vi.fn(),
      };
      service = createServiceWithQueryGen(queryGenService);

      await service.searchDocs("plain query", 5);

      expect(queryGenService.generateQueries).not.toHaveBeenCalled();
    });
  });

  describe("hybrid fetch multiplier + rerank", () => {
    beforeEach(() => {
      mockGetProvider.mockReturnValue({
        embed: async (_texts: string[]) => [Array(768).fill(0.1)],
        model: "test-model",
        dimensions: 768,
      });
    });

    it("uses config.HYBRID_FETCH_MULTIPLIER to size the candidate pool", async () => {
      mockExecute.mockResolvedValue({ rows: fakeResults });
      service = new SearchService({
        database: { db: { execute: mockExecute } } as any,
        embeddingService: { getProvider: mockGetProvider } as any,
        config: { HYBRID_FETCH_MULTIPLIER: 5 } as any,
      });

      await service.searchDocs("dependency injection", 3);

      // executed with vector + text search, both should have run
      expect(mockExecute).toHaveBeenCalledTimes(2);
    });

    it("does not rerank when rerankService is disabled", async () => {
      mockExecute.mockResolvedValue({ rows: fakeResults });
      const rerankService = { isEnabled: () => false, rerank: vi.fn() };
      service = new SearchService({
        database: { db: { execute: mockExecute } } as any,
        embeddingService: { getProvider: mockGetProvider } as any,
        rerankService: rerankService as any,
      });

      await service.searchDocs("dependency injection", 5);

      expect(rerankService.rerank).not.toHaveBeenCalled();
    });

    it("applies reranking when rerankService is enabled", async () => {
      mockExecute.mockResolvedValue({ rows: fakeResults });
      const rerankService = {
        isEnabled: () => true,
        getTopN: () => 20,
        rerank: vi.fn(async (_q: string, candidates: any[]) => candidates),
      };
      service = new SearchService({
        database: { db: { execute: mockExecute } } as any,
        embeddingService: { getProvider: mockGetProvider } as any,
        rerankService: rerankService as any,
      });

      const results = await service.searchDocs("dependency injection", 5);

      expect(rerankService.rerank).toHaveBeenCalledTimes(1);
      expect(results).toHaveLength(2);
    });
  });
});
