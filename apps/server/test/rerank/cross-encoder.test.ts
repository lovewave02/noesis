import { describe, it, expect, vi, beforeEach } from "vitest";

const mockPipeline = vi.fn();

vi.mock("@xenova/transformers", () => ({
  pipeline: mockPipeline,
}));

import { CrossEncoderReranker } from "../../src/rerank/cross-encoder.js";

describe("CrossEncoderReranker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("scores each candidate against the query", async () => {
    const classify = vi.fn(async (text: string) => ({
      label: "LABEL_1",
      score: text.endsWith("\nrelevant passage") ? 0.9 : 0.2,
    }));
    mockPipeline.mockResolvedValue(classify);

    const reranker = new CrossEncoderReranker();
    const scores = await reranker.rerank("query", [
      { chunkId: "a", content: "relevant passage" },
      { chunkId: "b", content: "irrelevant passage" },
    ]);

    expect(scores.get("a")).toBe(0.9);
    expect(scores.get("b")).toBe(0.2);
  });

  it("handles pipelines that return an array output", async () => {
    const classify = vi.fn(async () => [{ label: "LABEL_1", score: 0.5 }]);
    mockPipeline.mockResolvedValue(classify);

    const reranker = new CrossEncoderReranker();
    const scores = await reranker.rerank("query", [{ chunkId: "a", content: "text" }]);

    expect(scores.get("a")).toBe(0.5);
  });

  it("loads the pipeline only once across multiple rerank calls", async () => {
    const classify = vi.fn(async () => ({ label: "LABEL_1", score: 0.5 }));
    mockPipeline.mockResolvedValue(classify);

    const reranker = new CrossEncoderReranker("custom-model");
    await reranker.rerank("q1", [{ chunkId: "a", content: "text" }]);
    await reranker.rerank("q2", [{ chunkId: "b", content: "text" }]);

    expect(mockPipeline).toHaveBeenCalledTimes(1);
    expect(mockPipeline).toHaveBeenCalledWith("text-classification", "custom-model");
  });
});
