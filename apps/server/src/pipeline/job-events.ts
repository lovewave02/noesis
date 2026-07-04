import { EventEmitter } from "node:events";
import { QueueEvents } from "bullmq";
import { IMPORT_QUEUE_NAME, type ImportJobData, type ImportJobProgress } from "../queue/import-queue.js";
import { createRedisConnection } from "../queue/connection.js";

export interface JobStatusEvent {
  id: string;
  sourceId: string | null;
  status: "running" | "done" | "failed" | "cancelled";
  durationMs?: number;
  error?: string;
  startedAt?: string;
}

export interface JobLogEvent {
  id: string;
  jobId: string;
  message: string;
  level: string;
  createdAt: string;
}

/**
 * Minimal shape of the Postgres jobs row the bridge needs to re-emit
 * authoritative terminal state.
 */
export interface JobRowLike {
  id: string;
  sourceId: string | null;
  status: string;
  durationMs?: number | null;
  error?: string | null;
  startedAt?: Date | string | null;
}

export interface JobEventsBridgeDeps {
  /**
   * Resolve a BullMQ job id to its data payload (Postgres jobId + sourceId).
   * Defaults to looking the job up on the import queue.
   */
  getJobData?: (bullmqJobId: string) => Promise<ImportJobData | null>;
  /**
   * Read the authoritative Postgres job row. Wire this to
   * jobService.getJob() from the server process so terminal events carry
   * the persisted status/duration/error rather than a possibly-dropped
   * progress frame.
   */
  getJobRow?: (jobId: string) => Promise<JobRowLike | null>;
  /**
   * Redis connection options override. Defaults to the configured
   * REDIS_URL; tests use this to isolate on a separate Redis database.
   */
  connection?: ReturnType<typeof createRedisConnection>;
}

/**
 * Singleton in-process event emitter for job status changes and log entries.
 *
 * In a multi-process deployment (Fastify server + BullMQ worker), events
 * originate in the worker and are forwarded here via BullMQ QueueEvents
 * (Redis pub/sub) by startJobEventsBridge().
 */
export const jobEvents = new EventEmitter();

// Suppress Node.js default MaxListenersExceededWarning when many browser
// tabs hold open SSE connections simultaneously.
jobEvents.setMaxListeners(100);

let queueEvents: QueueEvents | null = null;

const TERMINAL_STATUSES = new Set(["done", "failed", "cancelled"]);

function toIsoString(value: Date | string | null | undefined): string | undefined {
  if (!value) return undefined;
  return value instanceof Date ? value.toISOString() : value;
}

/**
 * Start listening to BullMQ events and forwarding them onto the local
 * jobEvents emitter for SSE fan-out.
 *
 * Two channels feed this bridge:
 *  - `progress` frames emitted by the worker via job.updateProgress()
 *    (intermediate running/log updates — droppable).
 *  - authoritative `completed`/`failed` lifecycle events from BullMQ.
 *    These re-emit terminal state read from the Postgres row, so a dropped
 *    progress frame can no longer leave the UI stuck on "running".
 *
 * Must be called once from the server process (index.ts).
 */
export function startJobEventsBridge(deps: JobEventsBridgeDeps = {}): void {
  if (queueEvents) return; // idempotent

  const getJobData =
    deps.getJobData ??
    (async (bullmqJobId: string) => {
      const { importQueue } = await import("../queue/import-queue.js");
      const job = await importQueue.getJob(bullmqJobId);
      return job?.data ?? null;
    });
  const getJobRow = deps.getJobRow;

  queueEvents = new QueueEvents(IMPORT_QUEUE_NAME, {
    connection: deps.connection ?? createRedisConnection(),
  });

  queueEvents.on("progress", ({ jobId: _bullmqId, data }: { jobId: string; data: unknown }) => {
    const event = data as ImportJobProgress;

    if (event.type === "status") {
      // The worker embeds the Postgres jobId inside the BullMQ job data, but
      // QueueEvents only gives us the BullMQ job ID. We store the Postgres
      // job ID in the progress payload so we can use it here directly.
      // (The worker always sends the Postgres jobId + sourceId as part of status events.)
      const statusEvent = event as ImportJobProgress & { jobId?: string; sourceId?: string };
      jobEvents.emit("job", {
        id: statusEvent.jobId ?? _bullmqId,
        sourceId: statusEvent.sourceId ?? null,
        status: event.status,
        durationMs: event.durationMs,
        error: event.error,
        startedAt: event.startedAt,
      } satisfies JobStatusEvent);
    } else if (event.type === "log") {
      jobEvents.emit("job_log", {
        id: event.id,
        jobId: event.jobId,
        message: event.message,
        level: event.level,
        createdAt: event.createdAt,
      } satisfies JobLogEvent);
    }
  });

  /**
   * Terminal lifecycle handler. Emits an idempotent JobStatusEvent built from
   * the authoritative Postgres row when available; the frontend merges by id,
   * so a duplicate of an already-delivered progress frame is harmless.
   */
  const emitTerminal = async (
    bullmqJobId: string,
    bullmqOutcome: "done" | "failed",
    failedReason?: string,
  ) => {
    try {
      const data = await getJobData(bullmqJobId);
      if (!data) return;

      const row = getJobRow ? await getJobRow(data.jobId) : null;

      if (row && TERMINAL_STATUSES.has(row.status)) {
        jobEvents.emit("job", {
          id: row.id,
          sourceId: row.sourceId ?? null,
          status: row.status as JobStatusEvent["status"],
          durationMs: row.durationMs ?? undefined,
          error: row.error ?? undefined,
          startedAt: toIsoString(row.startedAt),
        } satisfies JobStatusEvent);
        return;
      }

      if (bullmqOutcome === "failed") {
        // The processor threw before persisting a terminal state (e.g. source
        // lookup failed). BullMQ is authoritative that processing ended.
        jobEvents.emit("job", {
          id: data.jobId,
          sourceId: data.sourceId ?? null,
          status: "failed",
          error: failedReason,
        } satisfies JobStatusEvent);
        return;
      }

      // BullMQ "completed" with a non-terminal Postgres row: either the row
      // was re-enqueued for retry (back to pending) or no row lookup is wired.
      // Only emit "done" when we have no DB signal to contradict it.
      if (!row && !getJobRow) {
        jobEvents.emit("job", {
          id: data.jobId,
          sourceId: data.sourceId ?? null,
          status: "done",
        } satisfies JobStatusEvent);
      }
    } catch (err) {
      console.error("[job-events] failed to emit terminal event:", err);
    }
  };

  queueEvents.on("completed", ({ jobId }: { jobId: string }) => {
    void emitTerminal(jobId, "done");
  });

  queueEvents.on("failed", ({ jobId, failedReason }: { jobId: string; failedReason: string }) => {
    void emitTerminal(jobId, "failed", failedReason);
  });

  queueEvents.on("error", (err) => {
    // Log but don't crash — SSE will simply not receive live events until
    // the connection is restored.
    console.error("[job-events] QueueEvents error:", err);
  });
}

/**
 * Close the QueueEvents Redis connection during graceful shutdown.
 */
export async function stopJobEventsBridge(): Promise<void> {
  if (queueEvents) {
    await queueEvents.close();
    queueEvents = null;
  }
}
