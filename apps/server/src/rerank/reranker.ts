export interface RerankCandidate {
  chunkId: string;
  content: string;
}

export interface Reranker {
  /** Returns a chunkId -> relevance score map for (query, candidate) pairs. */
  rerank(query: string, candidates: RerankCandidate[]): Promise<Map<string, number>>;
}
