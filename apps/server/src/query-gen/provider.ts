export type QueryGenStrategy = "rewrite" | "multi-query" | "hyde";

export interface QueryGenProvider {
  /**
   * Generates one or more search queries from free-form user input.
   *
   * - "rewrite": returns a single condensed, keyword-rich query.
   * - "multi-query": returns 2-3 paraphrases to be searched in parallel and RRF-merged.
   * - "hyde": returns a single hypothetical answer passage to embed for the vector leg.
   *
   * Returns an empty array if generation is not possible (caller should fall back to the raw query).
   */
  generate(text: string, strategy: QueryGenStrategy): Promise<string[]>;
}
