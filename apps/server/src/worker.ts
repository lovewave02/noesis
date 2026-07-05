/**
 * Worker process — separate from the Fastify server.
 *
 * Responsibilities:
 *  - Picks up import jobs from the BullMQ queue
 *  - Runs the actual importer (including Playwright/Chromium) off the server event loop
 *  - Updates Postgres job state
 *  - Emits structured progress events via job.updateProgress() so the server
 *    process can forward them to SSE clients via QueueEvents
 *
 * Start with:
 *   pnpm worker          (dev, with tsx watch)
 *   node dist/worker.js  (production)
 */
import os from "node:os";
import { Worker } from "bullmq";
import { buildContainer } from "./container.js";
import { logger as _logger } from "./logger.js";
import { IMPORT_QUEUE_NAME } from "./queue/import-queue.js";
import type { ImportJobData } from "./queue/import-queue.js";
import { createRedisConnection } from "./queue/connection.js";
import type { Job as BullJob } from "bullmq";

const logger = _logger.child({ module: "worker" });

const container = buildContainer();
const cradle = container.cradle as any;

const {
  config,
  database,
  sourceService,
  jobService,
  importerRegistry,
  embeddingService,
} = cradle;

// ---- Verify DB + run migrations ----
async function boot() {
  const { sql } = await import("drizzle-orm");
  try {
    await database.db.execute(sql`SELECT 1`);
    logger.info("Worker: database connection verified");
  } catch (err) {
    logger.fatal({ err }, "Worker: database connection failed");
    process.exit(1);
  }

  try {
    await database.migrate();
    logger.info("Worker: migrations complete");
  } catch (err) {
    logger.fatal({ err }, "Worker: migration failed");
    process.exit(1);
  }
}

// ---- Job processor ----
async function processImport(bullJob: BullJob<ImportJobData>) {
  const { sourceId, jobId } = bullJob.data;
  const startedAt = Date.now();

  // Helper: emit a structured progress event that the server's QueueEvents
  // bridge will forward to SSE clients. Status events include the Postgres
  // jobId + sourceId because QueueEvents only exposes the BullMQ job ID.
  const emitStatus = (
    status: "running" | "done" | "failed" | "cancelled",
    extra: { durationMs?: number; error?: string; startedAt?: string } = {},
  ) => bullJob.updateProgress({ type: "status", jobId, sourceId, status, ...extra } as any);

  const source = await sourceService.getSource(sourceId);
  if (!source) {
    throw new Error(`Source ${sourceId} not found`);
  }

  // Check that the job wasn't cancelled before the worker picked it up
  const pgJob = await jobService.getJob(jobId);
  if (!pgJob || pgJob.status === "cancelled") {
    logger.info({ jobId, sourceId }, "Job was cancelled before worker picked it up, skipping");
    return;
  }

  await jobService.claimJob(jobId, os.hostname());
  await emitStatus("running", { startedAt: new Date(startedAt).toISOString() });

  logger.info({ jobId, sourceId, importerType: source.importerType }, "Worker: starting import");

  const abortController = new AbortController();

  const onLog = async (message: string, level = "info") => {
    try {
      const entry = await jobService.appendLog(jobId, message, level);
      if (entry) {
        await bullJob.updateProgress({
          type: "log",
          id: entry.id,
          jobId,
          message,
          level,
          createdAt: entry.createdAt.toISOString(),
        } as any);
      }
    } catch (err) {
      logger.warn({ jobId, message, err }, "Failed to persist job log entry");
    }
  };

  // Poll for cancellation at natural checkpoints. The server marks the DB row
  // as "cancelled" when the user cancels; we check here to honour it.
  const cancellationPollInterval = setInterval(async () => {
    try {
      const current = await jobService.getJob(jobId);
      if (current?.status === "cancelled") {
        abortController.abort();
      }
    } catch {
      // Non-fatal — next poll will retry
    }
  }, 3_000);

  try {
    const importer = importerRegistry.getImporter(source.importerType);
    if (!importer) throw new Error(`Unknown importer type: ${source.importerType}`);

    await onLog(`Starting import with type: ${source.importerType}`);
    const result = await importer.import(source, abortController.signal, onLog);

    clearInterval(cancellationPollInterval);

    if (abortController.signal.aborted) {
      throw new Error("Job cancelled during execution");
    }

    logger.info(
      { jobId, sourceId, chunkCount: result.chunkCount, chunksDropped: result.chunksDropped ?? [] },
      "Worker: import finished, starting embedding",
    );

    if (result.chunkCount > 0) {
      await embeddingService.embedUnembeddedChunks(sourceId);
      logger.debug({ jobId, sourceId }, "Worker: embedding pass complete");
    }

    const durationMs = Date.now() - startedAt;
    const resultJson = result.chunksDropped?.length
      ? JSON.stringify({ chunksDropped: result.chunksDropped })
      : undefined;

    await jobService.completeJob(jobId, durationMs, resultJson);
    await sourceService.updateLastImported(sourceId);
    await emitStatus("done", { durationMs });

    logger.info({ jobId, sourceId, durationMs }, "Worker: import job completed successfully");
  } catch (err) {
    clearInterval(cancellationPollInterval);

    const message = err instanceof Error ? err.message : String(err);
    const durationMs = Date.now() - startedAt;

    if (abortController.signal.aborted) {
      // The DB row was already written to "cancelled" by the HTTP process
      // when the user requested cancellation (that's what the poll above
      // detected). Use the guarded cancelJob() here too, so this becomes a
      // no-op rather than clobbering the original cancellation reason with
      // this generic "aborted during execution" message.
      await jobService.cancelJob(jobId);
      await emitStatus("cancelled");
      logger.info({ jobId, sourceId, durationMs }, "Worker: import job cancelled");
      return;
    }

    const pgJob2 = await jobService.getJob(jobId);
    const retryCount = (pgJob2?.retryCount ?? 0) + 1;
    const maxRetries = pgJob2?.maxRetries ?? config.MAX_IMPORT_RETRIES;

    logger.error({ jobId, sourceId, err: message, retryCount, maxRetries }, "Worker: import job failed");

    if (retryCount <= maxRetries) {
      const backoffMs = Math.min(Math.pow(2, retryCount - 1) * 10_000, 120_000);
      logger.info({ jobId, sourceId, backoffMs, retryAttempt: retryCount }, "Worker: scheduling retry via BullMQ delay");

      await jobService.failJob(jobId, message, durationMs, retryCount - 1);
      await emitStatus("failed", { error: message });

      // Re-enqueue with a delay — reuses the same Postgres job record so the
      // UI continues to track it under the same ID.
      const { importQueue } = await import("./queue/import-queue.js");
      const newBullJob = await importQueue.add(
        `import:${sourceId}:retry${retryCount}`,
        { sourceId, jobId },
        { delay: backoffMs },
      );
      await jobService.updateBullmqJobId(jobId, newBullJob.id!);
      await jobService.updateJobStatus(jobId, "pending");
    } else {
      await jobService.failJob(jobId, message, durationMs, retryCount - 1);
      await emitStatus("failed", { error: message });
    }
  }
}

// ---- Start worker ----
async function main() {
  await boot();

  const worker = new Worker<ImportJobData>(
    IMPORT_QUEUE_NAME,
    processImport,
    {
      connection: createRedisConnection(),
      concurrency: config.WORKER_CONCURRENCY,
      stalledInterval: 30_000,
      lockDuration: 60_000,
    },
  );

  worker.on("active", (job) => {
    logger.info({ bullmqJobId: job.id, sourceId: job.data.sourceId, jobId: job.data.jobId }, "Worker: job active");
  });

  worker.on("completed", (job) => {
    logger.info({ bullmqJobId: job.id, sourceId: job.data.sourceId, jobId: job.data.jobId }, "Worker: job completed");
  });

  worker.on("failed", (job, err) => {
    logger.error({ bullmqJobId: job?.id, err: err.message }, "Worker: job failed at BullMQ level");
  });

  worker.on("error", (err) => {
    logger.error({ err }, "Worker: BullMQ worker error");
  });

  logger.info(
    { concurrency: config.WORKER_CONCURRENCY, queue: IMPORT_QUEUE_NAME },
    "Worker started",
  );

  // ---- Graceful shutdown ----
  const shutdown = async (signal: string) => {
    logger.info({ signal }, "Worker: shutdown signal received");
    await worker.close();
    await database.end();
    logger.info("Worker: shut down cleanly");
    process.exit(0);
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

main().catch((err) => {
  logger.fatal({ err }, "Worker: fatal startup error");
  process.exit(1);
});
