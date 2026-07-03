import { config } from "../config/index.js";

/**
 * Returns ioredis connection options for BullMQ.
 *
 * We intentionally pass options rather than a pre-constructed Redis instance
 * to avoid type conflicts when multiple versions of ioredis are present in the
 * pnpm tree (BullMQ vendors its own copy).
 *
 * `maxRetriesPerRequest: null` is required by BullMQ.
 */
export function createRedisConnection() {
  const url = new URL(config.REDIS_URL);
  return {
    host: url.hostname || "localhost",
    port: url.port ? Number(url.port) : 6379,
    password: url.password || undefined,
    db: url.pathname && url.pathname !== "/" ? Number(url.pathname.slice(1)) : undefined,
    maxRetriesPerRequest: null as unknown as undefined,
    enableReadyCheck: false,
  };
}
