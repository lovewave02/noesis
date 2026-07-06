# AGENTS.md — Noesis Agent Architecture

Two TypeScript processes: a Fastify API server and a BullMQ worker that runs imports (including Playwright) off the server event loop.

---

## Architecture

```mermaid
graph TD
    Client(["MCP Client / IDE"])
    Server["API Server process\n(Fastify + MCP + REST API)\nBullMQ Queue producer\nSSE fan-out via QueueEvents"]
    Worker["Worker process\n(BullMQ Worker)\nPlaywright Crawler\nEmbedding (local/ollama/openai)"]
    DB[("Postgres + pgvector")]
    Redis[("Redis\n(BullMQ queue)")]

    Client -- "MCP tools" --> Server
    Client -- "REST API" --> Server
    Server -- "enqueue job" --> Redis
    Redis -- "dequeue job" --> Worker
    Worker -- "progress events" --> Redis
    Redis -- "QueueEvents" --> Server
    Server -- "read/write" --> DB
    Worker -- "read/write" --> DB
```

## Quick Start

```bash
docker compose -f infra/docker-compose.yml up -d
```

Or run the app processes locally against Dockerized Postgres/Redis:

```bash
docker compose -f infra/docker-compose.yml up -d postgres redis
pnpm install && pnpm dev:all    # API server (port 5000) + BullMQ worker + UI
```

Without the worker process, import jobs sit in `pending` forever. Individual
processes: `pnpm dev` (server), `pnpm dev:worker` (worker), `pnpm dev:ui` (UI).
A deployment needs server + worker + Redis + Postgres.

See [`infra/README.md`](infra/README.md) for port reference.

---

## Components

### API Server (`apps/server/src/index.ts`)

**Role:** MCP server, REST API, BullMQ queue producer, SSE.

| Module | Responsibility |
|---|---|
| `apps/server/src/routes/` | REST API — sources, jobs, health, internal callbacks |
| `apps/server/src/mcp/` | MCP tools: `search_docs`, `get_chunk`, `list_sources` |
| `apps/server/src/pipeline/job-runner.ts` | Enqueues jobs to BullMQ; handles cancel |
| `apps/server/src/pipeline/job-events.ts` | SSE emitter + BullMQ QueueEvents bridge |
| `apps/server/src/pipeline/scheduler.ts` | node-cron + Postgres advisory lock leader election |
| `apps/server/src/queue/` | BullMQ queue definition + Redis connection options |
| `apps/server/src/search/` | Text + vector search orchestrator |

### Worker (`apps/server/src/worker.ts`)

**Role:** Runs import jobs off the server event loop. Started as a separate process.

| Module | Responsibility |
|---|---|
| `apps/server/src/importers/` | 10 importer types (llmstxt, llmstxt-crawl, llmstxt-meta, npm-readme, openapi, github, azure-devops, crawler, url-list, local-filesystem) |
| `apps/server/src/crawler/` | Playwright-based web crawler (runs inside worker) |
| `apps/server/src/embedding/` | Embedding providers (local ONNX, Ollama, OpenAI) |

Concurrency is controlled by `WORKER_CONCURRENCY` (default: 2). Each Chromium crawl job spawns a browser instance, so keep this low to avoid OOM.

---

### Angular UI (`apps/ui/src/app/`)

**Role:** Browser UI for source management, job monitoring, search, and settings.

Data grids use ag-grid Community via `ag-grid-angular`. Shared grid setup and
cell renderers live in `apps/ui/src/app/shared/grid/`; page-specific grid
renderers live with their feature pages under `apps/ui/src/app/pages/`.

---

## Import Pipeline

```
1. Register source  →  POST /api/sources
2. Trigger import   →  POST /api/sources/{id}/import
3. JobRunner.runImport()  →  creates Postgres job record (pending)
                          →  enqueues to BullMQ (Redis)
4. Worker picks up job   →  selects importer by type
5. Fetches + chunks + stores in Postgres
6. embedUnembeddedChunks() → local/ollama/openai → pgvector
7. Worker emits progress via job.updateProgress()
8. QueueEvents in server → jobEvents → SSE to UI
9. Job marked done, source.lastImportedAt updated
```

---

## MCP Tools

| Tool | Description | Parameters | Notes |
|---|---|---|---|
| `search_docs` | Semantic + text search with fallback | `query: string`, `limit?: int`, `source?: string` | Exposed via REST at `GET /api/search` |
| `get_chunk` | Retrieve a chunk by UUID | `chunkId: string` | **MCP-only** — not exposed via REST API or web UI |
| `list_sources` | List all registered sources | — | Exposed via REST at `GET /api/sources` |

All tools are **read-only** and **idempotent**.

---

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `DATABASE_URL` | `postgres://noesis:noesis_dev@localhost:5442/noesis` | Postgres connection string |
| `REDIS_URL` | `redis://localhost:6379` | Redis connection string (BullMQ) |
| `WORKER_CONCURRENCY` | `2` | Max concurrent import jobs in the worker |
| `EMBEDDING_PROVIDER` | `local` | `local`, `ollama`, or `openai` |
| `EMBEDDING_MODEL` | `Xenova/bge-base-en-v1.5` | Embedding model name |
| `OPENAI_API_KEY` | — | Required when provider is `openai` |
| `OLLAMA_URL` | `http://localhost:11434` | Required when provider is `ollama` |

---

## Copilot CLI MCP Configuration

Add to `~/.copilot/mcp-config.json`:

```json
{
  "mcpServers": {
    "noesis": {
      "type": "http",
      "url": "http://localhost:5000/mcp",
      "tools": ["search_docs", "get_chunk", "list_sources"]
    }
  }
}
```

Restart Copilot CLI or run `/mcp` to reload.
