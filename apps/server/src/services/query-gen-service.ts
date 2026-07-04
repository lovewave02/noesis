/**
 * QueryGenService — LLM-based query generation ahead of hybrid search.
 *
 * Provider selection (QUERY_GEN_PROVIDER env var):
 *   "none"   → disabled, generateQueries always returns the raw query verbatim (default)
 *   "ollama" → Ollama local inference (requires OLLAMA_URL)
 *   "claude" → Claude API (requires ANTHROPIC_API_KEY)
 *
 * Graceful degradation is mandatory: any failure or timeout falls back to the raw query.
 */
import type { Config } from "../config/index.js";
import {
  OllamaQueryGenProvider,
  ClaudeQueryGenProvider,
  LruCache,
  type QueryGenProvider,
  type QueryGenStrategy,
} from "../query-gen/index.js";

const CACHE_SIZE = 200;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("query generation timed out")), timeoutMs);
    promise
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

export class QueryGenService {
  private readonly provider: QueryGenProvider | null;
  private readonly strategy: QueryGenStrategy;
  private readonly timeoutMs: number;
  private readonly cache = new LruCache<string, string[]>(CACHE_SIZE);

  constructor({ config }: { config: Config }) {
    this.strategy = config.QUERY_GEN_STRATEGY;
    this.timeoutMs = config.QUERY_GEN_TIMEOUT_MS;

    switch (config.QUERY_GEN_PROVIDER) {
      case "ollama":
        this.provider = new OllamaQueryGenProvider({
          baseUrl: config.OLLAMA_URL,
          model: config.QUERY_GEN_MODEL || undefined,
          timeoutMs: config.QUERY_GEN_TIMEOUT_MS,
        });
        break;
      case "claude":
        this.provider = new ClaudeQueryGenProvider({
          apiKey: config.ANTHROPIC_API_KEY || undefined,
          model: config.QUERY_GEN_MODEL || undefined,
          timeoutMs: config.QUERY_GEN_TIMEOUT_MS,
        });
        break;
      default:
        this.provider = null;
        break;
    }
  }

  isEnabled(): boolean {
    return this.provider !== null;
  }

  getStrategy(): QueryGenStrategy {
    return this.strategy;
  }

  /**
   * Returns one or more queries to run against the hybrid search pipeline.
   * Always returns at least `[text]` — degrades silently on any failure.
   */
  async generateQueries(text: string): Promise<string[]> {
    if (!this.provider) return [text];

    const cacheKey = `${this.strategy}:${text}`;
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;

    try {
      const result = await withTimeout(
        this.provider.generate(text, this.strategy),
        this.timeoutMs,
      );
      if (result.length === 0) return [text];
      this.cache.set(cacheKey, result);
      return result;
    } catch {
      return [text];
    }
  }
}
