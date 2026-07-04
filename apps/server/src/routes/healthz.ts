import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import type { Queue } from "bullmq";
import type { Config } from "../config/index.js";
import type { Database } from "../db/database.js";
import type { Scheduler } from "../pipeline/scheduler.js";
import type { EmbeddingService } from "../services/embedding-service.js";
import type { JobService } from "../services/job-service.js";
import type { SourceService } from "../services/source-service.js";
import type { ImportJobData } from "../queue/import-queue.js";

export interface QueueHealth {
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  workers: number;
}

/**
 * Reads queue depth + connected-worker count from BullMQ/Redis.
 * Returns null when Redis is unreachable.
 */
async function getQueueHealth(importQueue: Queue<ImportJobData>): Promise<QueueHealth | null> {
  try {
    const [counts, workers] = await Promise.all([
      importQueue.getJobCounts("waiting", "active", "delayed", "failed"),
      importQueue.getWorkers(),
    ]);
    return {
      waiting: counts.waiting ?? 0,
      active: counts.active ?? 0,
      delayed: counts.delayed ?? 0,
      failed: counts.failed ?? 0,
      workers: workers.length,
    };
  } catch {
    return null;
  }
}

export function registerHealthzRoutes(
  app: FastifyInstance,
  {
    config,
    database,
    scheduler,
    embeddingService,
    jobService,
    sourceService,
    importQueue,
  }: {
    config: Config;
    database: Database;
    scheduler: Scheduler;
    embeddingService: EmbeddingService;
    jobService: JobService;
    sourceService: SourceService;
    importQueue: Queue<ImportJobData>;
  },
) {
  app.get("/healthz/live", async () => ({ status: "alive" }));

  app.get("/healthz/ready", async (req, reply) => {
    const checks: Record<string, string> = {};

    try {
      await database.db.execute(sql`SELECT 1`);
    } catch {
      checks.db = "unreachable";
    }

    try {
      const healthy = await embeddingService.getProvider().health();
      if (!healthy) checks.embedding = "unreachable";
    } catch {
      checks.embedding = "unreachable";
    }

    const queue = await getQueueHealth(importQueue);
    if (!queue) {
      checks.redis = "unreachable";
    }

    const degraded = Object.keys(checks).length > 0;

    const body = {
      status: degraded ? "degraded" : "ok",
      ...checks,
      provider: config.EMBEDDING_PROVIDER,
      model: config.EMBEDDING_MODEL,
      dimensions: config.EMBEDDING_DIMENSIONS,
      schedulerRunning: scheduler.isSchedulerRunning(),
      schedulerLeader: scheduler.isLeader(),
      pendingJobs: await jobService.getPendingJobCount(),
      totalSources: await sourceService.getTotalSourceCount(),
      queue,
    };

    if (degraded) {
      return reply.code(503).send(body);
    }

    return body;
  });
}
