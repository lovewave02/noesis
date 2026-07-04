import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { mockQueueEventsOn, mockQueueEventsClose } = vi.hoisted(() => ({
  mockQueueEventsOn: vi.fn(),
  mockQueueEventsClose: vi.fn(),
}));

vi.mock("bullmq", () => ({
  QueueEvents: vi.fn().mockImplementation(() => ({
    on: mockQueueEventsOn,
    close: mockQueueEventsClose,
  })),
  Queue: vi.fn().mockImplementation(() => ({
    getJob: vi.fn(),
  })),
}));

vi.mock("../../src/queue/connection.js", () => ({
  createRedisConnection: () => ({}),
}));

import {
  jobEvents,
  startJobEventsBridge,
  stopJobEventsBridge,
  type JobStatusEvent,
} from "../../src/pipeline/job-events.js";

function getHandler(event: string): (arg: any) => void | Promise<void> {
  const call = mockQueueEventsOn.mock.calls.find(([name]) => name === event);
  expect(call, `no handler registered for QueueEvents "${event}"`).toBeDefined();
  return call![1];
}

function collectJobEvents(): JobStatusEvent[] {
  const received: JobStatusEvent[] = [];
  jobEvents.on("job", (e: JobStatusEvent) => received.push(e));
  return received;
}

async function flush() {
  await new Promise((resolve) => setImmediate(resolve));
}

describe("startJobEventsBridge", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await stopJobEventsBridge();
  });

  afterEach(async () => {
    jobEvents.removeAllListeners("job");
    jobEvents.removeAllListeners("job_log");
    await stopJobEventsBridge();
  });

  it("registers progress, completed, failed and error handlers", () => {
    startJobEventsBridge({ getJobData: async () => null });

    const registered = mockQueueEventsOn.mock.calls.map(([name]) => name);
    expect(registered).toContain("progress");
    expect(registered).toContain("completed");
    expect(registered).toContain("failed");
    expect(registered).toContain("error");
  });

  it("forwards status progress frames to jobEvents", () => {
    startJobEventsBridge({ getJobData: async () => null });
    const received = collectJobEvents();

    getHandler("progress")({
      jobId: "bull-1",
      data: { type: "status", jobId: "pg-1", sourceId: "s1", status: "running", startedAt: "2026-07-04T10:00:00Z" },
    });

    expect(received).toEqual([
      {
        id: "pg-1",
        sourceId: "s1",
        status: "running",
        durationMs: undefined,
        error: undefined,
        startedAt: "2026-07-04T10:00:00Z",
      },
    ]);
  });

  describe("completed lifecycle event", () => {
    it("re-emits terminal 'done' state from the authoritative Postgres row", async () => {
      const startedAt = new Date("2026-07-04T10:00:00Z");
      startJobEventsBridge({
        getJobData: async () => ({ jobId: "pg-1", sourceId: "s1" }),
        getJobRow: async () => ({
          id: "pg-1",
          sourceId: "s1",
          status: "done",
          durationMs: 1234,
          error: null,
          startedAt,
        }),
      });
      const received = collectJobEvents();

      await getHandler("completed")({ jobId: "bull-1" });
      await flush();

      expect(received).toEqual([
        {
          id: "pg-1",
          sourceId: "s1",
          status: "done",
          durationMs: 1234,
          error: undefined,
          startedAt: startedAt.toISOString(),
        },
      ]);
    });

    it("emits the row's actual status when it differs (e.g. cancelled)", async () => {
      startJobEventsBridge({
        getJobData: async () => ({ jobId: "pg-1", sourceId: "s1" }),
        getJobRow: async () => ({ id: "pg-1", sourceId: "s1", status: "cancelled" }),
      });
      const received = collectJobEvents();

      await getHandler("completed")({ jobId: "bull-1" });
      await flush();

      expect(received).toHaveLength(1);
      expect(received[0].status).toBe("cancelled");
    });

    it("does not emit 'done' when the row was re-enqueued for retry (pending)", async () => {
      startJobEventsBridge({
        getJobData: async () => ({ jobId: "pg-1", sourceId: "s1" }),
        getJobRow: async () => ({ id: "pg-1", sourceId: "s1", status: "pending" }),
      });
      const received = collectJobEvents();

      await getHandler("completed")({ jobId: "bull-1" });
      await flush();

      expect(received).toEqual([]);
    });

    it("does nothing when the BullMQ job data can no longer be resolved", async () => {
      startJobEventsBridge({
        getJobData: async () => null,
        getJobRow: async () => ({ id: "pg-1", sourceId: "s1", status: "done" }),
      });
      const received = collectJobEvents();

      await getHandler("completed")({ jobId: "bull-gone" });
      await flush();

      expect(received).toEqual([]);
    });
  });

  describe("failed lifecycle event", () => {
    it("re-emits terminal 'failed' state from the Postgres row", async () => {
      startJobEventsBridge({
        getJobData: async () => ({ jobId: "pg-1", sourceId: "s1" }),
        getJobRow: async () => ({
          id: "pg-1",
          sourceId: "s1",
          status: "failed",
          durationMs: 500,
          error: "importer exploded",
        }),
      });
      const received = collectJobEvents();

      await getHandler("failed")({ jobId: "bull-1", failedReason: "importer exploded" });
      await flush();

      expect(received).toEqual([
        {
          id: "pg-1",
          sourceId: "s1",
          status: "failed",
          durationMs: 500,
          error: "importer exploded",
          startedAt: undefined,
        },
      ]);
    });

    it("emits 'failed' with the BullMQ reason when the row never reached a terminal state", async () => {
      startJobEventsBridge({
        getJobData: async () => ({ jobId: "pg-1", sourceId: "s1" }),
        getJobRow: async () => ({ id: "pg-1", sourceId: "s1", status: "running" }),
      });
      const received = collectJobEvents();

      await getHandler("failed")({ jobId: "bull-1", failedReason: "Source s1 not found" });
      await flush();

      expect(received).toEqual([
        { id: "pg-1", sourceId: "s1", status: "failed", error: "Source s1 not found" },
      ]);
    });

    it("survives a throwing row lookup without crashing", async () => {
      startJobEventsBridge({
        getJobData: async () => ({ jobId: "pg-1", sourceId: "s1" }),
        getJobRow: async () => {
          throw new Error("db down");
        },
      });
      const received = collectJobEvents();

      await getHandler("failed")({ jobId: "bull-1", failedReason: "boom" });
      await flush();

      expect(received).toEqual([]);
    });
  });
});
