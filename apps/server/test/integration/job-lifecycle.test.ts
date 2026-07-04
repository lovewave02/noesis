/**
 * Cross-process integration test for the import job lifecycle:
 *
 *   enqueue (Queue) → Redis → worker (BullMQ Worker) → Postgres status
 *   transitions → QueueEvents bridge → jobEvents (the SSE fan-out source).
 *
 * Requires Postgres (localhost:5443, like the other integration tests) and
 * Redis (REDIS_URL, default localhost:6379).
 *
 * The stub processor deliberately NEVER emits the terminal "done"/"failed"
 * progress frame — simulating the dropped-frame scenario that shipped the
 * "completed jobs stuck as running" bug. Terminal events must therefore
 * arrive via BullMQ's authoritative completed/failed lifecycle events.
 */
import { describe, it, expect, beforeAll, afterEach, afterAll } from "vitest";
import { Queue, Worker } from "bullmq";
import { setupTestDb, truncateAll, teardownTestDb } from "./helpers/db.js";
import { JobService } from "../../src/services/job-service.js";
import { SourceService } from "../../src/services/source-service.js";
import {
  jobEvents,
  startJobEventsBridge,
  stopJobEventsBridge,
  type JobStatusEvent,
} from "../../src/pipeline/job-events.js";
import { IMPORT_QUEUE_NAME, type ImportJobData } from "../../src/queue/import-queue.js";
import { createRedisConnection } from "../../src/queue/connection.js";
import type { Database } from "../../src/db/database.js";

const TEST_TIMEOUT_MS = 30_000;

// Isolate the test on Redis database 15: a locally running dev worker listens
// on the same "import" queue in database 0 and would otherwise race the
// in-test worker for our jobs.
const testConnection = () => ({ ...createRedisConnection(), db: 15 });

function waitForStatus(status: string, timeoutMs = 15_000): Promise<JobStatusEvent> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      jobEvents.off("job", onEvent);
      reject(new Error(`Timed out waiting for jobEvents status "${status}"`));
    }, timeoutMs);
    const onEvent = (event: JobStatusEvent) => {
      if (event.status === status) {
        clearTimeout(timer);
        jobEvents.off("job", onEvent);
        resolve(event);
      }
    };
    jobEvents.on("job", onEvent);
  });
}

describe("import job lifecycle (integration)", () => {
  let database: Database;
  let jobService: JobService;
  let sourceService: SourceService;
  let queue: Queue<ImportJobData>;
  let worker: Worker<ImportJobData> | null = null;

  beforeAll(async () => {
    database = await setupTestDb();
    jobService = new JobService({ database });
    sourceService = new SourceService({ database });

    queue = new Queue<ImportJobData>(IMPORT_QUEUE_NAME, {
      connection: testConnection(),
    });
    await queue.obliterate({ force: true });

    startJobEventsBridge({
      getJobData: async (bullmqJobId) => {
        const job = await queue.getJob(bullmqJobId);
        return job?.data ?? null;
      },
      getJobRow: (jobId) => jobService.getJob(jobId),
      connection: testConnection(),
    });
  }, TEST_TIMEOUT_MS);

  afterEach(async () => {
    if (worker) {
      await worker.close();
      worker = null;
    }
    jobEvents.removeAllListeners("job");
    await queue.obliterate({ force: true });
    await truncateAll(database);
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    await stopJobEventsBridge();
    await queue.close();
    await teardownTestDb(database);
  }, TEST_TIMEOUT_MS);

  async function enqueueJob(): Promise<{ sourceId: string; jobId: string }> {
    const source = await sourceService.createSource({
      name: "Lifecycle Source",
      url: "https://example.com/docs",
    });
    if (!source) throw new Error("failed to create source");

    const job = await jobService.createJob({ sourceId: source.id });
    const bullJob = await queue.add("import", { sourceId: source.id, jobId: job.id });
    await jobService.updateBullmqJobId(job.id, bullJob.id!);
    return { sourceId: source.id, jobId: job.id };
  }

  function startWorker(processor: (data: ImportJobData, bullJob: any) => Promise<void>) {
    worker = new Worker<ImportJobData>(
      IMPORT_QUEUE_NAME,
      async (bullJob) => processor(bullJob.data, bullJob),
      { connection: testConnection() },
    );
    return worker;
  }

  it(
    "transitions pending → running → done in Postgres and delivers the terminal event without a done progress frame",
    async () => {
      const donePromise = waitForStatus("done");
      const runningPromise = waitForStatus("running");

      const { jobId } = await enqueueJob();
      expect((await jobService.getJob(jobId))?.status).toBe("pending");

      startWorker(async (data, bullJob) => {
        await jobService.updateJobStatus(data.jobId, "running");
        // Intermediate progress frame (this one is allowed to flow).
        await bullJob.updateProgress({
          type: "status",
          jobId: data.jobId,
          sourceId: data.sourceId,
          status: "running",
        });
        await jobService.completeJob(data.jobId, 42);
        // NOTE: no terminal "done" progress frame — simulates the dropped
        // frame. The bridge must deliver "done" via the completed event.
      });

      const runningEvent = await runningPromise;
      expect(runningEvent.id).toBe(jobId);

      const doneEvent = await donePromise;
      expect(doneEvent.id).toBe(jobId);
      expect(doneEvent.durationMs).toBe(42);

      const row = await jobService.getJob(jobId);
      expect(row?.status).toBe("done");
      expect(row?.durationMs).toBe(42);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "delivers a terminal failed event (with the error) when the importer throws",
    async () => {
      const failedPromise = waitForStatus("failed");

      const { jobId } = await enqueueJob();

      startWorker(async (data) => {
        await jobService.failJob(data.jobId, "importer exploded", 10, 0);
        // Again: no terminal progress frame; the throw surfaces via BullMQ's
        // failed lifecycle event.
        throw new Error("importer exploded");
      });

      const failedEvent = await failedPromise;
      expect(failedEvent.id).toBe(jobId);
      expect(failedEvent.error).toBe("importer exploded");

      const row = await jobService.getJob(jobId);
      expect(row?.status).toBe("failed");
      expect(row?.error).toBe("importer exploded");
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "emits failed via the lifecycle event even when the processor crashes before touching Postgres",
    async () => {
      const failedPromise = waitForStatus("failed");

      const { jobId } = await enqueueJob();

      startWorker(async () => {
        throw new Error("Source not found");
      });

      const failedEvent = await failedPromise;
      expect(failedEvent.id).toBe(jobId);
      expect(failedEvent.error).toBe("Source not found");
    },
    TEST_TIMEOUT_MS,
  );
});
