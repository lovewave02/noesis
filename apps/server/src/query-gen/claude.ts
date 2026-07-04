import type { QueryGenProvider, QueryGenStrategy } from "./provider.js";
import { buildPrompt, parseResponse } from "./prompts.js";

const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";

export interface ClaudeQueryGenConfig {
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
}

export class ClaudeQueryGenProvider implements QueryGenProvider {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly timeoutMs: number;

  constructor(config?: ClaudeQueryGenConfig) {
    this.apiKey = config?.apiKey ?? "";
    this.model = config?.model ?? "claude-haiku-4-5-20251001";
    this.timeoutMs = config?.timeoutMs ?? 2000;
  }

  async generate(text: string, strategy: QueryGenStrategy): Promise<string[]> {
    if (!this.apiKey) throw new Error("ANTHROPIC_API_KEY is not configured");

    const res = await fetch(ANTHROPIC_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 256,
        messages: [{ role: "user", content: buildPrompt(text, strategy) }],
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`Anthropic API error: ${res.status} ${res.statusText}`);
    const data = (await res.json()) as {
      content?: { type: string; text?: string }[];
    };
    const textBlock = data.content?.find((b) => b.type === "text");
    if (!textBlock?.text) return [];
    return parseResponse(textBlock.text, strategy);
  }
}
