import { Queue } from "bullmq";
import { createRedisConnection } from "./connection.js";

export const IMPORT_QUEUE_NAME = "import";

/**
 * Payload stored in Redis for each queued import job.
 *
 * `jobId` is the pre-created Postgres job record ID so the worker can update
 * the correct row without creating a second record.
 */
export interface ImportJobData {
  sourceId: string;
  jobId: string;
}

/**
 * Structured progress event sent from the worker back to the server process
 * via BullMQ's job.updateProgress(). The server's QueueEvents listener
 * translates these into jobEvents emissions for SSE fan-out.
 */
export type ImportJobProgress =
  | { type: "status"; status: "running" | "done" | "failed" | "cancelled"; durationMs?: number; error?: string; startedAt?: string }
  | { type: "log"; id: string; jobId: string; message: string; level: string; createdAt: string };

export const importQueue = new Queue<ImportJobData>(IMPORT_QUEUE_NAME, {
  connection: createRedisConnection(),
  defaultJobOptions: {
    // Let BullMQ keep a rolling window of completed/failed jobs for observability
    removeOnComplete: { count: 200 },
    removeOnFail: { count: 200 },
    // Disable BullMQ's own retry — JobRunner manages retries via Postgres backoff
    attempts: 1,
  },
});
