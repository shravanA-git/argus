// IngestionAgent — parse → chunk (512 tok / 64 overlap) → detect tables →
// embed via bge-large (content-hash cached) → store in pgvector.

import pdfParse from "pdf-parse/lib/pdf-parse.js";
import { chunkDocument, type PageText, type RawChunk } from "@/lib/chunker";
import { q, toVectorLiteral } from "@/lib/db";
import { embedTexts } from "@/lib/hf";
import { newId, sha256 } from "@/lib/hash";
import type { ChunkMetadata, DocumentRecord } from "@/lib/types";

export interface IngestProgress {
  filename: string;
  stage: "parsing" | "chunking" | "embedding" | "storing" | "done" | "skipped";
  detail?: string;
  chunksDone?: number;
  chunksTotal?: number;
}

export type ProgressCallback = (progress: IngestProgress) => void;

async function parseFile(filename: string, buffer: Buffer): Promise<PageText[]> {
  if (filename.toLowerCase().endsWith(".pdf")) {
    const parsed = await pdfParse(buffer);
    // pdf-parse concatenates page text with \f-style breaks in `text`; we
    // split on form feeds when present, else treat the whole doc as one page.
    const pages = parsed.text.split("\f");
    if (pages.length > 1) {
      return pages.map((text, i) => ({ page_num: i + 1, text }));
    }
    return [{ page_num: 1, text: parsed.text }];
  }
  return [{ page_num: null, text: buffer.toString("utf-8") }];
}

export interface IngestFileResult {
  documentId: string;
  filename: string;
  numChunks: number;
  skipped: boolean;
}

export async function ingestFile(
  filename: string,
  buffer: Buffer,
  corpusId: string,
  onProgress: ProgressCallback,
): Promise<IngestFileResult> {
  const fileHash = sha256(buffer);

  // Embedding cache by file hash: identical re-uploads skip the pipeline.
  const existing = await q<DocumentRecord>(
    "SELECT * FROM documents WHERE file_hash = $1 AND corpus_id = $2 AND status = 'ready' LIMIT 1",
    [fileHash, corpusId],
  );
  const prior = existing[0];
  if (prior) {
    onProgress({ filename, stage: "skipped", detail: "identical file already ingested" });
    return { documentId: prior.id, filename, numChunks: prior.num_chunks, skipped: true };
  }

  onProgress({ filename, stage: "parsing" });
  const pages = await parseFile(filename, buffer);

  onProgress({ filename, stage: "chunking" });
  const rawChunks: RawChunk[] = chunkDocument(pages);

  const documentId = newId("doc");
  await q(
    "INSERT INTO documents (id, corpus_id, filename, file_hash, size_bytes, num_chunks, status) VALUES ($1, $2, $3, $4, $5, $6, 'processing')",
    [documentId, corpusId, filename, fileHash, buffer.length, rawChunks.length],
  );

  onProgress({ filename, stage: "embedding", chunksDone: 0, chunksTotal: rawChunks.length });
  const BATCH = 16;
  for (let start = 0; start < rawChunks.length; start += BATCH) {
    const batch = rawChunks.slice(start, start + BATCH);
    const embeddings = await embedTexts(batch.map((c) => c.text));
    for (let i = 0; i < batch.length; i++) {
      const chunk = batch[i];
      const embedding = embeddings[i];
      if (!chunk || !embedding) continue;
      const metadata: ChunkMetadata = { filename, is_table: chunk.is_table };
      await q(
        `INSERT INTO chunks (id, corpus_id, document_id, text, embedding, metadata, page_num, chunk_idx)
         VALUES ($1, $2, $3, $4, $5::vector, $6, $7, $8)`,
        [
          newId("chk"),
          corpusId,
          documentId,
          chunk.text,
          toVectorLiteral(embedding),
          JSON.stringify(metadata),
          chunk.page_num,
          chunk.chunk_idx,
        ],
      );
    }
    onProgress({
      filename,
      stage: "embedding",
      chunksDone: Math.min(start + BATCH, rawChunks.length),
      chunksTotal: rawChunks.length,
    });
  }

  onProgress({ filename, stage: "storing" });
  await q("UPDATE documents SET status = 'ready' WHERE id = $1", [documentId]);
  onProgress({ filename, stage: "done", chunksDone: rawChunks.length, chunksTotal: rawChunks.length });

  return { documentId, filename, numChunks: rawChunks.length, skipped: false };
}
