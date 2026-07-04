export interface SourceDoc {
  id: string;
  url: string;
  title: string | null;
  chunkCount: number;
}

export interface DocChunk {
  id: string;
  content: string;
  heading: string | null;
  headingPath: string[];
  chunkIndex: number;
}

export interface DocChunksPage {
  chunks: DocChunk[];
  offset: number;
  limit: number;
  hasMore: boolean;
}
