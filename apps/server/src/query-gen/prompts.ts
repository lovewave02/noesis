import type { QueryGenStrategy } from "./provider.js";

export function buildPrompt(text: string, strategy: QueryGenStrategy): string {
  switch (strategy) {
    case "rewrite":
      return [
        "Rewrite the following user question into a concise, keyword-rich search query",
        "suitable for a documentation search engine. Respond with ONLY the rewritten",
        "query on a single line, no quotes, no explanation.",
        "",
        `Question: ${text}`,
      ].join("\n");
    case "multi-query":
      return [
        "Generate 3 different paraphrases of the following user question, each phrased",
        "as a distinct search query that captures a different angle of the same intent.",
        "Respond with ONLY the 3 queries, one per line, no numbering, no explanation.",
        "",
        `Question: ${text}`,
      ].join("\n");
    case "hyde":
      return [
        "Write a short, plausible passage (2-4 sentences) that would answer the following",
        "question, as if it were an excerpt from technical documentation. Respond with ONLY",
        "the passage, no preamble, no explanation.",
        "",
        `Question: ${text}`,
      ].join("\n");
  }
}

export function parseResponse(raw: string, strategy: QueryGenStrategy): string[] {
  const lines = raw
    .split("\n")
    .map((l) => l.replace(/^[-*\d.)\s]+/, "").trim())
    .filter((l) => l.length > 0);

  if (strategy === "multi-query") {
    return lines.slice(0, 3);
  }

  if (strategy === "hyde") {
    return raw.trim().length > 0 ? [raw.trim()] : [];
  }

  return lines.length > 0 ? [lines[0]] : [];
}
