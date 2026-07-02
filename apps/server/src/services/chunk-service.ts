/**
 * ChunkService — chunk and doc lifecycle management.
 *
 * Tables (owned): chunks, docs (upserted together in saveChunks)
 * Tables (read):  sources (via getChunkWithSource JOIN)
 * Tables (cascade): embeddings auto-deleted by FK on chunks.id ON DELETE CASCADE
 *
 * DB access: Drizzle ORM for all queries; db.transaction() for saveChunks upserts.
 * Key methods:
 *   saveChunks()         — upsert docs + chunks in a single transaction
 *   getChunkWithSource() — JOIN across chunks/docs/sources by chunk UUID
 *   purgeNoisyChunks()   — predicate-based bulk delete (see isLinkListChunk in chunk-utils.ts)
 */
import { createHash } from "node:crypto";
import { and, eq, desc, inArray, sql } from "drizzle-orm";
import { chunks, docs, sources } from "../db/schema.js";
import type { Database } from "../db/database.js";
import { isLinkListChunk } from "../importers/chunk-utils.js";

export interface CrawlChunkData {
  docUrl: string;
  docTitle: string | undefined;
  content: string;
  heading: string | undefined;
  headingPath: string[];
  chunkIndex: number;
  docContentHash?: string;
}

export interface ChunkWithSource {
  chunkId: string;
  content: string;
  heading: string | null;
  headingPath: string[];
  chunkIndex: number;
  docUrl: string;
  docTitle: string | null;
  sourceId: string;
  sourceName: string;
  sourceType: string;
}

export class ChunkService {
  private database: Database;

  constructor({ database }: { database: Database }) {
    this.database = database;
  }

  async getChunkWithSource(chunkId: string): Promise<ChunkWithSource | null> {
    const rows = await this.database.db
      .select({
        chunkId: chunks.id,
        content: chunks.content,
        heading: chunks.heading,
        headingPath: chunks.headingPath,
        chunkIndex: chunks.chunkIndex,
        docUrl: docs.url,
        docTitle: docs.title,
        sourceId: chunks.sourceId,
        sourceName: sources.name,
        sourceType: sources.importerType,
      })
      .from(chunks)
      .innerJoin(docs, eq(docs.id, chunks.docId))
      .innerJoin(sources, eq(sources.id, chunks.sourceId))
      .where(eq(chunks.id, chunkId))
      .limit(1);

    if (!rows[0]) return null;

    const r = rows[0];
    return {
      chunkId: r.chunkId,
      content: r.content,
      heading: r.heading ?? null,
      headingPath: r.headingPath ?? [],
      chunkIndex: r.chunkIndex,
      docUrl: r.docUrl,
      docTitle: r.docTitle ?? null,
      sourceId: r.sourceId!,
      sourceName: r.sourceName,
      sourceType: r.sourceType,
    };
  }

  async getChunksByDocId(docId: string, offset = 0, limit = 50) {
    return this.database.db
      .select({
        id: chunks.id,
        content: chunks.content,
        heading: chunks.heading,
        headingPath: chunks.headingPath,
        chunkIndex: chunks.chunkIndex,
      })
      .from(chunks)
      .where(eq(chunks.docId, docId))
      .orderBy(chunks.chunkIndex)
      .limit(limit)
      .offset(offset);
  }

  async listDocsBySourceId(sourceId: string) {
    const r = await this.database.db.execute<{
      id: string;
      url: string;
      title: string | null;
      chunkCount: number;
    }>(sql`
      SELECT
        d.id,
        d.url,
        d.title,
        COUNT(c.id)::int AS "chunkCount"
      FROM ${docs} d
      LEFT JOIN ${chunks} c ON c.doc_id = d.id
      WHERE d.source_id = ${sourceId}
      GROUP BY d.id, d.url, d.title
      ORDER BY d.url
    `);
    return r.rows as {
      id: string;
      url: string;
      title: string | null;
      chunkCount: number;
    }[];
  }

  async getDocHashes(sourceId: string): Promise<Map<string, string>> {
    const rows = await this.database.db
      .select({ url: docs.url, contentHash: docs.contentHash })
      .from(docs)
      .where(eq(docs.sourceId, sourceId));

    const map = new Map<string, string>();
    for (const row of rows) {
      if (row.contentHash) map.set(row.url, row.contentHash);
    }
    return map;
  }

  async getChunksBySourceId(sourceId: string) {
    return this.database.db
      .select()
      .from(chunks)
      .where(eq(chunks.sourceId, sourceId))
      .orderBy(desc(chunks.createdAt));
  }

  async saveChunks(
    chunkData: CrawlChunkData[],
    sourceId: string,
  ): Promise<{ docCount: number; chunkCount: number }> {
    if (chunkData.length === 0) return { docCount: 0, chunkCount: 0 };

    // Group by docUrl so we can upsert the doc once and delete stale
    // chunks in a single pass before inserting fresh ones.
    const byDoc = new Map<string, CrawlChunkData[]>();
    for (const chunk of chunkData) {
      const group = byDoc.get(chunk.docUrl) ?? [];
      group.push(chunk);
      byDoc.set(chunk.docUrl, group);
    }

    let chunkCount = 0;

    await this.database.db.transaction(async (tx) => {
      for (const [docUrl, docChunks] of byDoc) {
        const first = docChunks[0];
        const hasContentHash = first.docContentHash != null;

        const docValues: Record<string, unknown> = {
          sourceId,
          url: docUrl,
          title: first.docTitle ?? null,
          updatedAt: new Date(),
          indexedAt: sql`NOW()`,
        };
        const conflictSet: Record<string, unknown> = hasContentHash
          ? {
              title: sql`EXCLUDED.title`,
              contentHash: sql`EXCLUDED.content_hash`,
              indexedAt: sql`NOW()`,
              updatedAt: sql`NOW()`,
            }
          : {
              title: sql`EXCLUDED.title`,
              indexedAt: sql`NOW()`,
              updatedAt: sql`NOW()`,
            };
        if (hasContentHash) {
          docValues.contentHash = first.docContentHash;
        }

        const [doc] = await tx
          .insert(docs)
          .values(docValues as typeof docs.$inferInsert)
          .onConflictDoUpdate({
            target: [docs.sourceId, docs.url],
            set: conflictSet,
          })
          .returning({ id: docs.id });

        // Delete stale chunks before inserting fresh ones so re-imports
        // never accumulate duplicate rows. Embeddings cascade automatically.
        await tx.delete(chunks).where(eq(chunks.docId, doc.id));

        // Insert new chunks with intra-doc content-hash dedup.
        const seenHashes = new Set<string>();
        for (const chunk of docChunks) {
          const hash = createHash("md5").update(chunk.content).digest("hex");
          if (seenHashes.has(hash)) continue;
          seenHashes.add(hash);

          const tokenCount = chunk.content.split(/\s+/).filter(Boolean).length;
          await tx.insert(chunks).values({
            docId: doc.id,
            sourceId,
            content: chunk.content,
            heading: chunk.heading ?? null,
            headingPath: chunk.headingPath,
            chunkIndex: chunk.chunkIndex,
            tokenCount,
          });
          chunkCount++;
        }
      }
    });

    return { docCount: byDoc.size, chunkCount };
  }

  /**
   * Purges existing chunks that are classified as link-list noise by the
   * same predicate used at ingestion time (`isLinkListChunk` from
   * chunk-utils). This applies the filter retroactively to chunks already
   * stored in the DB — no logic is duplicated.
   *
   * Embeddings are cascade-deleted via the FK `embeddings.chunk_id →
   * chunks.id ON DELETE CASCADE`.
   *
   * @param sourceId - When provided, only chunks for that source are scanned.
   *                   When omitted, ALL sources are scanned (full backfill).
   * @returns `{ purged }` — the number of chunks deleted.
   */
  async purgeNoisyChunks(sourceId?: string): Promise<{ purged: number }> {
    const rows = await this.database.db
      .select({ id: chunks.id, content: chunks.content })
      .from(chunks)
      .where(sourceId ? eq(chunks.sourceId, sourceId) : undefined);

    const toDelete: string[] = [];
    for (const row of rows) {
      if (isLinkListChunk(row.content)) {
        toDelete.push(row.id);
      }
    }

    if (toDelete.length === 0) return { purged: 0 };

    await this.database.db
      .delete(chunks)
      .where(inArray(chunks.id, toDelete));

    return { purged: toDelete.length };
  }

  async purgeDocByUrl(docUrl: string, sourceId?: string): Promise<{ purged: number }> {
    const where = sourceId
      ? and(eq(docs.url, docUrl), eq(docs.sourceId, sourceId))
      : eq(docs.url, docUrl);

    const matching = await this.database.db
      .select({ id: docs.id })
      .from(docs)
      .where(where)
      .limit(1);

    if (!matching[0]) return { purged: 0 };

    await this.database.db.delete(docs).where(eq(docs.id, matching[0].id));
    return { purged: 1 };
  }
}
