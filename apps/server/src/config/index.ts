import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  PORT: z.coerce.number().default(5000),

  DATABASE_URL: z
    .string()
    .default("postgres://noesis:noesis_dev@localhost:5442/noesis"),

  EMBEDDING_PROVIDER: z
    .enum(["local", "ollama", "openai"])
    .default("local"),

  EMBEDDING_MODEL: z
    .string()
    .default("Xenova/bge-base-en-v1.5"),

  EMBEDDING_DIMENSIONS: z.coerce.number().default(768),

  OPENAI_API_KEY: z.string().default(""),

  OLLAMA_URL: z.string().default("http://localhost:11434"),

  QUERY_GEN_PROVIDER: z.enum(["none", "ollama", "claude"]).default("none"),

  QUERY_GEN_STRATEGY: z
    .enum(["rewrite", "multi-query", "hyde"])
    .default("rewrite"),

  QUERY_GEN_MODEL: z.string().default(""),

  QUERY_GEN_TIMEOUT_MS: z.coerce.number().default(2000),

  ANTHROPIC_API_KEY: z.string().default(""),

  HYBRID_FETCH_MULTIPLIER: z.coerce.number().default(4),

  RERANK_ENABLED: z
    .string()
    .transform((v) => v === "true" || v === "1")
    .default("false"),

  RERANK_MODEL: z.string().default("Xenova/ms-marco-MiniLM-L-6-v2"),

  RERANK_TOP_N: z.coerce.number().default(20),

  GITHUB_TOKEN: z.string().default(""),

  AZURE_DEVOPS_TOKEN: z.string().default(""),
  AZURE_DEVOPS_ORG: z.string().default(""),

  API_KEY: z.string().default(""),

  SERVER_URL: z.string().default("http://localhost:5000"),

  LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error", "fatal"]).default("info"),
  LOG_SINK: z.enum(["stdout", "seq", "ecs"]).optional(),
  SEQ_URL: z.string().optional(),

  MAX_IMPORT_RETRIES: z.coerce.number().default(3),

  REDIS_URL: z.string().default("redis://localhost:6379"),

  // Maximum number of import jobs the worker will process concurrently.
  // Each crawler job spawns a Chromium instance, so keep this low to avoid OOM.
  WORKER_CONCURRENCY: z.coerce.number().default(2),

  SERVE_UI: z
    .string()
    .transform((v) => v !== "false" && v !== "0")
    .default("true"),

  UI_DIST_PATH: z.string().optional(),
});

function loadConfig() {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error("Invalid environment configuration:");
    for (const issue of parsed.error.issues) {
      console.error("  %s: %s", issue.path.join("."), issue.message);
    }
    process.exit(1);
  }
  return parsed.data;
}

export const config = loadConfig();

export type Config = ReturnType<typeof loadConfig>;
