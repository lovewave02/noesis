import type { Reranker, RerankCandidate } from "./reranker.js";

const DEFAULT_MODEL = "Xenova/ms-marco-MiniLM-L-6-v2";

interface ClassificationOutput {
  label: string;
  score: number;
}

interface CrossEncoderPipeline {
  (text: string): Promise<ClassificationOutput[] | ClassificationOutput>;
}

export class CrossEncoderReranker implements Reranker {
  private readonly model: string;
  private pipe: CrossEncoderPipeline | null = null;

  constructor(model?: string) {
    this.model = model ?? DEFAULT_MODEL;
  }

  async rerank(query: string, candidates: RerankCandidate[]): Promise<Map<string, number>> {
    const pipe = await this.getPipeline();
    const scores = new Map<string, number>();
    for (const candidate of candidates) {
      const output = await pipe(`${query}\n${candidate.content}`);
      const result = Array.isArray(output) ? output[0] : output;
      scores.set(candidate.chunkId, result?.score ?? 0);
    }
    return scores;
  }

  private async getPipeline(): Promise<CrossEncoderPipeline> {
    if (this.pipe) return this.pipe;
    const { pipeline } = await import("@xenova/transformers");
    const pipe = await pipeline("text-classification", this.model);
    this.pipe = async (text: string) =>
      (await pipe(text)) as unknown as ClassificationOutput[] | ClassificationOutput;
    return this.pipe;
  }
}
