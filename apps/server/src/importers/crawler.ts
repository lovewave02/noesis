import { crawlUrl, normalizeCrawlConfig } from "../crawler/crawler.js";
import { ChunkService } from "../services/chunk-service.js";
import type { Importer, ImportResult } from "./registry.js";
import type { Source } from "../models/source.js";

export class CrawlerImporter implements Importer {
  readonly type = "crawler";
  private chunkService: ChunkService;

  constructor({ chunkService }: { chunkService: ChunkService }) {
    this.chunkService = chunkService;
  }

  async import(
    source: Source,
    signal?: AbortSignal,
    onLog?: (message: string, level?: string) => Promise<void> | void,
  ): Promise<ImportResult> {
    const sourceConfig = source.config ? JSON.parse(source.config) : {};
    const crawlConfig = normalizeCrawlConfig(sourceConfig);

    if (crawlConfig.incremental) {
      crawlConfig.knownHashes = await this.chunkService.getDocHashes(source.id);
    }

    await onLog?.(`Starting crawl of ${source.url}`);
    if (signal?.aborted) return { docCount: 0, chunkCount: 0 };

    const result = await crawlUrl(source.url, { ...crawlConfig, signal, onLog });
    if (result.chunks.length === 0) {
      await onLog?.("Crawl complete: no content found");
      return { docCount: 0, chunkCount: 0 };
    }

    if (result.stoppedReason) {
      await onLog?.(`Crawl stopped: ${result.stoppedReason}`, "warn");
    }
    if (result.failedCount > 0) {
      await onLog?.(`${result.failedCount} pages failed`, "warn");
    }
    if (result.skippedCount > 0) {
      await onLog?.(`Skipped ${result.skippedCount} unchanged pages`);
    }

    await onLog?.(`Saving ${result.chunks.length} chunks from ${result.docCount} docs...`);
    const saved = await this.chunkService.saveChunks(result.chunks, source.id);
    const chunksDropped: { reason: string; count: number }[] = [];

    if (result.droppedCount > 0) {
      chunksDropped.push({ reason: "link_list_and_dedup", count: result.droppedCount });
    }
    if (result.stoppedReason) {
      chunksDropped.push({ reason: result.stoppedReason, count: 1 });
    }

    await onLog?.(`Import complete: ${result.docCount} docs, ${saved.chunkCount} chunks`);

    return {
      ...saved,
      ...(chunksDropped.length > 0 ? { chunksDropped } : {}),
      ...(result.skippedCount > 0 ? { skippedCount: result.skippedCount } : {}),
    };
  }
}
