import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockGenerate } = vi.hoisted(() => ({
  mockGenerate: vi.fn(),
}));

vi.mock("../../src/query-gen/ollama.js", () => ({
  OllamaQueryGenProvider: vi.fn().mockImplementation(() => ({ generate: mockGenerate })),
}));

vi.mock("../../src/query-gen/claude.js", () => ({
  ClaudeQueryGenProvider: vi.fn().mockImplementation(() => ({ generate: mockGenerate })),
}));

import { QueryGenService } from "../../src/services/query-gen-service.js";
import type { Config } from "../../src/config/index.js";

function buildConfig(overrides: Partial<Config> = {}): Config {
  return {
    QUERY_GEN_PROVIDER: "none",
    QUERY_GEN_STRATEGY: "rewrite",
    QUERY_GEN_MODEL: "",
    QUERY_GEN_TIMEOUT_MS: 2000,
    ANTHROPIC_API_KEY: "",
    OLLAMA_URL: "http://localhost:11434",
    ...overrides,
  } as Config;
}

describe("QueryGenService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("is disabled by default (provider 'none')", () => {
    const service = new QueryGenService({ config: buildConfig() });
    expect(service.isEnabled()).toBe(false);
  });

  it("returns the raw query verbatim when disabled", async () => {
    const service = new QueryGenService({ config: buildConfig() });
    const result = await service.generateQueries("how do I configure the crawler?");
    expect(result).toEqual(["how do I configure the crawler?"]);
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it("is enabled when provider is ollama", () => {
    const service = new QueryGenService({ config: buildConfig({ QUERY_GEN_PROVIDER: "ollama" }) });
    expect(service.isEnabled()).toBe(true);
  });

  it("returns the provider's generated queries on success", async () => {
    mockGenerate.mockResolvedValue(["configure crawler schedule"]);
    const service = new QueryGenService({ config: buildConfig({ QUERY_GEN_PROVIDER: "ollama" }) });

    const result = await service.generateQueries("how do I configure the crawler schedule?");

    expect(result).toEqual(["configure crawler schedule"]);
  });

  it("falls back to the raw query when the provider throws", async () => {
    mockGenerate.mockRejectedValue(new Error("boom"));
    const service = new QueryGenService({ config: buildConfig({ QUERY_GEN_PROVIDER: "ollama" }) });

    const result = await service.generateQueries("test query");

    expect(result).toEqual(["test query"]);
  });

  it("falls back to the raw query when the provider returns nothing", async () => {
    mockGenerate.mockResolvedValue([]);
    const service = new QueryGenService({ config: buildConfig({ QUERY_GEN_PROVIDER: "ollama" }) });

    const result = await service.generateQueries("test query");

    expect(result).toEqual(["test query"]);
  });

  it("falls back to the raw query when the provider times out", async () => {
    mockGenerate.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve(["late"]), 50)),
    );
    const service = new QueryGenService({
      config: buildConfig({ QUERY_GEN_PROVIDER: "ollama", QUERY_GEN_TIMEOUT_MS: 5 }),
    });

    const result = await service.generateQueries("test query");

    expect(result).toEqual(["test query"]);
  });

  it("caches generated queries for repeated identical input", async () => {
    mockGenerate.mockResolvedValue(["rewritten"]);
    const service = new QueryGenService({ config: buildConfig({ QUERY_GEN_PROVIDER: "ollama" }) });

    await service.generateQueries("repeat me");
    await service.generateQueries("repeat me");

    expect(mockGenerate).toHaveBeenCalledTimes(1);
  });
});
