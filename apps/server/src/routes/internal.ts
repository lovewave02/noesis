import type { FastifyInstance } from "fastify";
import { createRequireApiKey } from "../middleware/auth.js";
import type { ChunkService } from "../services/chunk-service.js";
import type { JobService } from "../services/job-service.js";
import type { SourceService } from "../services/source-service.js";
import type { Config } from "../config/index.js";

export function registerInternalRoutes(
  app: FastifyInstance,
  deps: { jobService: JobService; sourceService: SourceService; chunkService: ChunkService; config: Config },
) {
  app.post<{
    Body: { jobId: string; sourceId: string; chunkCount?: number };
  }>("/api/internal/embed-completed", {
    preHandler: createRequireApiKey({ config: deps.config }),
  }, async (req, reply) => {
    const { jobId, sourceId } = req.body;
    await deps.jobService.updateJobStatus(jobId, "done");
    await deps.sourceService.updateLastImported(sourceId);
    return reply.code(200).send({ status: "ok" });
  });

  app.delete<{
    Querystring: { url: string; sourceId?: string };
  }>("/api/internal/purge-doc", {
    preHandler: createRequireApiKey({ config: deps.config }),
  }, async (req, reply) => {
    const { url, sourceId } = req.query;
    if (!url) return reply.code(400).send({ error: "url query parameter is required" });
    const result = await deps.chunkService.purgeDocByUrl(url, sourceId);
    return reply.code(200).send(result);
  });
}
