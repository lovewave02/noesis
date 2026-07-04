export interface AggregateStats {
  totalSources: number;
  totalDocs: number;
  totalChunks: number;
  totalEmbeddings: number;
  totalJobs: number;
  avgImportDurationMs: number;
  storageBytes: number;
}

export interface QueueHealthInfo {
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  workers: number;
}

export interface HealthInfo {
  status: string;
  provider: string;
  model: string;
  dimensions: number;
  schedulerRunning: boolean;
  pendingJobs: number;
  totalSources: number;
  /** BullMQ queue metrics; null when Redis is unreachable. */
  queue: QueueHealthInfo | null;
}
