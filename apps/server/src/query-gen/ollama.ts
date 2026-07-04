import type { QueryGenProvider, QueryGenStrategy } from "./provider.js";
import { buildPrompt, parseResponse } from "./prompts.js";

export interface OllamaQueryGenConfig {
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
}

export class OllamaQueryGenProvider implements QueryGenProvider {
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly timeoutMs: number;

  constructor(config?: OllamaQueryGenConfig) {
    this.baseUrl = config?.baseUrl ?? "http://localhost:11434";
    this.model = config?.model ?? "llama3.2";
    this.timeoutMs = config?.timeoutMs ?? 2000;
  }

  async generate(text: string, strategy: QueryGenStrategy): Promise<string[]> {
    const res = await fetch(`${this.baseUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: this.model,
        prompt: buildPrompt(text, strategy),
        stream: false,
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`Ollama API error: ${res.status} ${res.statusText}`);
    const data = (await res.json()) as { response?: string };
    if (!data.response) return [];
    return parseResponse(data.response, strategy);
  }
}
