/**
 * RerankService — optional cross-encoder rerank stage between RRF fusion and MMR.
 *
 * Disabled by default (RERANK_ENABLED=false). When enabled, scores (query, chunk)
 * pairs with a local cross-encoder (transformers.js) and keeps the top-N candidates.
 * Any load/inference failure degrades gracefully to the RRF-fused order.
 */
import type { Config } from "../config/index.js";
import { CrossEncoderReranker, type Reranker } from "../rerank/index.js";
import type { SearchResult } from "./search-service.js";

export class RerankService {
  private readonly reranker: Reranker | null;
  private readonly topN: number;

  constructor({ config }: { config: Config }) {
    this.reranker = config.RERANK_ENABLED
      ? new CrossEncoderReranker(config.RERANK_MODEL || undefined)
      : null;
    this.topN = config.RERANK_TOP_N;
  }

  isEnabled(): boolean {
    return this.reranker !== null;
  }

  getTopN(): number {
    return this.topN;
  }

  async rerank(query: string, candidates: SearchResult[]): Promise<SearchResult[]> {
    if (!this.reranker || candidates.length === 0) return candidates;

    try {
      const scores = await this.reranker.rerank(
        query,
        candidates.map((c) => ({ chunkId: c.chunkId, content: c.content })),
      );
      const rescored = candidates.map((c) => ({
        ...c,
        score: scores.get(c.chunkId) ?? c.score,
      }));
      rescored.sort((a, b) => b.score - a.score);
      return rescored;
    } catch {
      return candidates;
    }
  }
}
