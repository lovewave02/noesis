import { describe, it, expect, vi, beforeEach } from "vitest";

const mockGetSource = vi.fn();
const mockCreateJob = vi.fn();
const mockGetJob = vi.fn();
const mockGetRunningJob = vi.fn();
const mockCancelJob = vi.fn();
const mockUpdateBullmqJobId = vi.fn();
const mockQueueAdd = vi.fn();
const mockQueueGetJob = vi.fn();

import { JobRunner } from "../../src/pipeline/job-runner.js";

const sourceFixture = {
  id: "src-1",
  name: "Test",
  url: "https://example.com/llms-full.txt",
  importerType: "llmstxt",
  enabled: true,
  config: null,
  schedule: null,
  lastImportedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

function makeRunner(opts?: { jobService?: Record<string, any> }) {
  return new JobRunner({
    sourceService: {
      getSource: mockGetSource,
    } as any,
    jobService: {
      createJob: mockCreateJob,
      getJob: mockGetJob,
      getRunningJob: mockGetRunningJob,
      cancelJob: mockCancelJob,
      updateBullmqJobId: mockUpdateBullmqJobId,
      ...opts?.jobService,
    } as any,
    importQueue: {
      add: mockQueueAdd,
      getJob: mockQueueGetJob,
    } as any,
    config: {
      MAX_IMPORT_RETRIES: 3,
    } as any,
    logger: {
      child: () => ({
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
      }),
    } as any,
  });
}

describe("runImport", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetRunningJob.mockResolvedValue(null);
    mockQueueAdd.mockResolvedValue({ id: "bull-1" });
  });

  it("creates job record and enqueues to BullMQ", async () => {
    mockGetSource.mockResolvedValue(sourceFixture);
    mockCreateJob.mockResolvedValue({ id: "job-1" });

    const job = await makeRunner().runImport("src-1");

    expect(job.id).toBe("job-1");
    expect(mockGetSource).toHaveBeenCalledWith("src-1");
    expect(mockCreateJob).toHaveBeenCalledWith({
      type: "import",
      sourceId: "src-1",
      status: "pending",
      maxRetries: 3,
    });
    expect(mockQueueAdd).toHaveBeenCalledWith("import:src-1", {
      sourceId: "src-1",
      jobId: "job-1",
    });
    expect(mockUpdateBullmqJobId).toHaveBeenCalledWith("job-1", "bull-1");
  });

  it("throws if source not found", async () => {
    mockGetSource.mockResolvedValue(null);
    await expect(makeRunner().runImport("missing")).rejects.toThrow("not found");
  });

  it("returns existing job if already running for same source", async () => {
    mockGetRunningJob.mockResolvedValue({ id: "existing-job", sourceId: "src-1", status: "running" });

    const job = await makeRunner().runImport("src-1");

    expect(job.id).toBe("existing-job");
    expect(mockGetSource).not.toHaveBeenCalled();
    expect(mockCreateJob).not.toHaveBeenCalled();
  });
});

describe("cancelJob", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetJob.mockImplementation((id: string) =>
      Promise.resolve({ id, status: "running", bullmqJobId: "bull-1" }),
    );
  });

  it("removes pending BullMQ job and cancels in Postgres", async () => {
    const remove = vi.fn();
    mockQueueGetJob.mockResolvedValue({ remove });

    await makeRunner().cancelJob("job-1");

    expect(mockGetJob).toHaveBeenCalledWith("job-1");
    expect(mockQueueGetJob).toHaveBeenCalledWith("bull-1");
    expect(remove).toHaveBeenCalled();
    expect(mockCancelJob).toHaveBeenCalledWith("job-1");
  });

  it("cancels in Postgres even if BullMQ job already gone", async () => {
    mockQueueGetJob.mockResolvedValue(null);

    await makeRunner().cancelJob("job-1");

    expect(mockQueueGetJob).toHaveBeenCalledWith("bull-1");
    expect(mockCancelJob).toHaveBeenCalledWith("job-1");
  });

  it("does nothing if job not found", async () => {
    mockGetJob.mockResolvedValue(null);

    await makeRunner().cancelJob("missing");

    expect(mockQueueGetJob).not.toHaveBeenCalled();
    expect(mockCancelJob).not.toHaveBeenCalled();
  });
});
