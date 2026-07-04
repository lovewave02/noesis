import { EventEmitter } from "node:events";
import { QueueEvents } from "bullmq";
import { IMPORT_QUEUE_NAME, type ImportJobProgress } from "../queue/import-queue.js";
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

/**
 * Start listening to BullMQ progress events and forwarding them onto the
 * local jobEvents emitter for SSE fan-out.
 *
 * Must be called once from the server process (index.ts). The worker process
 * emits structured ImportJobProgress objects via job.updateProgress().
 */
export function startJobEventsBridge(): void {
  if (queueEvents) return; // idempotent

  queueEvents = new QueueEvents(IMPORT_QUEUE_NAME, {
    connection: createRedisConnection(),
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
