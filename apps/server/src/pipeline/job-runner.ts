import type { SourceService } from "../services/source-service.js";
import type { JobService } from "../services/job-service.js";
import type { Queue } from "bullmq";
import type { Config } from "../config/index.js";
import { logger as _logger } from "../logger.js";
import { jobEvents } from "./job-events.js";
import type { ImportJobData } from "../queue/import-queue.js";

export class JobRunner {
  private sourceService: SourceService;
  private jobService: JobService;
  private importQueue: Queue<ImportJobData>;
  private config: Config;
  private log: ReturnType<typeof _logger.child>;

  constructor({
    sourceService,
    jobService,
    importQueue,
    config,
    logger,
  }: {
    sourceService: SourceService;
    jobService: JobService;
    importQueue: Queue<ImportJobData>;
    config: Config;
    logger: typeof _logger;
  }) {
    this.sourceService = sourceService;
    this.jobService = jobService;
    this.importQueue = importQueue;
    this.config = config;
    this.log = logger.child({ module: "job-runner" });
  }

  async cancelJob(jobId: string): Promise<void> {
    const job = await this.jobService.getJob(jobId);
    if (!job) return;

    // If the job is still pending in the BullMQ queue, remove it before it
    // gets picked up by a worker.
    if (job.bullmqJobId) {
      try {
        const bullJob = await this.importQueue.getJob(job.bullmqJobId);
        await bullJob?.remove();
      } catch (err) {
        this.log.warn({ jobId, err }, "Could not remove BullMQ job — it may have already started");
      }
    }

    // Mark as cancelled in Postgres. The worker checks this flag at key
    // checkpoints and will abort if it finds the job cancelled mid-flight.
    await this.jobService.cancelJob(jobId);
    jobEvents.emit("job", { id: jobId, sourceId: job.sourceId ?? null, status: "cancelled" });
  }

  async runImport(sourceId: string) {
    const existing = await this.jobService.getRunningJob(sourceId);
    if (existing) {
      this.log.warn({ sourceId, existingJobId: existing.id }, "Import already running for source, skipping");
      return existing;
    }

    const source = await this.sourceService.getSource(sourceId);
    if (!source) throw new Error(`Source ${sourceId} not found`);

    const maxRetries = this.config.MAX_IMPORT_RETRIES;

    // Pre-create the Postgres job record so the UI sees it immediately as
    // "pending" before the worker even picks it up.
    const job = await this.jobService.createJob({
      type: "import",
      sourceId,
      status: "pending",
      maxRetries,
    });

    // Enqueue to BullMQ — the worker process will execute the actual import.
    const bullJob = await this.importQueue.add(
      `import:${sourceId}`,
      { sourceId, jobId: job.id },
    );

    // Persist the BullMQ job ID so cancelJob() can remove a pending job from
    // the queue before it gets picked up.
    await this.jobService.updateBullmqJobId(job.id, bullJob.id!);

    this.log.info({ jobId: job.id, sourceId, bullmqJobId: bullJob.id }, "Import enqueued");
    return job;
  }
}
