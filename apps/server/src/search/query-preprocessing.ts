/**
 * Query preprocessing for the FTS leg of hybrid search — LLM-free.
 *
 * The vector leg always embeds the raw, full natural-language text (embeddings
 * benefit from full context). Only the FTS leg goes through this preprocessing.
 */

const BOILERPLATE_PATTERNS: RegExp[] = [
  /^how (?:do|can|would|should) (?:i|we|you)\b/i,
  /^how to\b/i,
  /^what(?:'s| is| are| was| were)\b/i,
  /^where (?:can|do|does|is|are) (?:i|we|you)?\b/i,
  /^why (?:is|are|does|do)\b/i,
  /^when (?:is|are|does|do)\b/i,
  /^which\b/i,
  /^who\b/i,
  /^can (?:i|you|we)\b/i,
  /^could (?:i|you|we)\b/i,
  /^is there\b/i,
  /^are there\b/i,
  /^please\b/i,
  /^tell me\b/i,
  /^i want to know\b/i,
  /^i need to know\b/i,
];

const STOPWORDS = new Set([
  "a", "an", "the", "is", "are", "was", "were", "of", "to", "in", "on", "for",
  "and", "or", "i", "we", "you", "do", "does", "did", "how", "what", "where",
  "why", "when", "which", "who", "can", "could", "would", "should", "that",
  "this", "with", "about", "me", "my", "your", "it", "be",
]);

/**
 * Strips question boilerplate/stopword lead-ins so the FTS leg isn't poisoned
 * by strict-AND semantics matching against filler words. Falls back to the
 * original (trimmed) text if stripping would leave nothing.
 */
export function cleanFtsQuery(text: string): string {
  let cleaned = text.trim();
  let changed = true;
  while (changed) {
    changed = false;
    for (const pattern of BOILERPLATE_PATTERNS) {
      const next = cleaned.replace(pattern, "").trim();
      if (next !== cleaned) {
        cleaned = next;
        changed = true;
      }
    }
  }
  cleaned = cleaned.replace(/\?+$/, "").trim();
  return cleaned.length > 0 ? cleaned : text.trim();
}

/**
 * Extracts a sanitized last token suitable for `to_tsquery('english', token || ':*')`
 * prefix matching, or null if the last token isn't a good prefix-match candidate
 * (too short, a stopword, or made only of punctuation).
 */
export function lastTokenPrefix(cleanedText: string): string | null {
  const tokens = cleanedText
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/[^a-zA-Z0-9]/g, ""))
    .filter((t) => t.length > 0);

  if (tokens.length === 0) return null;

  const last = tokens[tokens.length - 1].toLowerCase();
  if (last.length < 2) return null;
  if (STOPWORDS.has(last)) return null;

  return `${last}:*`;
}
