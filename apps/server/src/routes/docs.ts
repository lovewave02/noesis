import type { FastifyInstance } from "fastify";
import { validate as isUuid } from "uuid";
import type { ChunkService } from "../services/chunk-service.js";
import type { SourceService } from "../services/source-service.js";

export function registerDocRoutes(
  app: FastifyInstance,
  deps: { chunkService: ChunkService; sourceService: SourceService },
) {
  app.get<{ Params: { id: string } }>(
    "/api/sources/:id/docs",
    async (req, reply) => {
      const { id } = req.params;
      if (!isUuid(id)) return reply.code(400).send({ error: "Invalid source ID" });
      const docs = await deps.chunkService.listDocsBySourceId(id);
      if (docs.length === 0) {
        const source = await deps.sourceService.getSource(id);
        if (!source) return reply.code(404).send({ error: "Source not found" });
      }
      return docs;
    },
  );

  app.get<{
    Params: { id: string };
    Querystring: { offset?: string; limit?: string };
  }>(
    "/api/docs/:id/chunks",
    async (req, reply) => {
      const { id } = req.params;
      if (!isUuid(id)) return reply.code(400).send({ error: "Invalid doc ID" });

      const offset = Math.max(0, parseInt(req.query.offset ?? "0", 10) || 0);
      const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit ?? "50", 10) || 50));

      const items = await deps.chunkService.getChunksByDocId(id, offset, limit);
      if (offset === 0 && items.length === 0) {
        return reply.code(404).send({ error: "Doc not found or has no chunks" });
      }

      return { chunks: items, offset, limit, hasMore: items.length === limit };
    },
  );
}
