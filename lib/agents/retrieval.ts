// RetrievalAgent — hybrid search: Postgres full-text (BM25 role) + pgvector
// cosine, fused with RRF, reranked by the cross-encoder, top-k returned.
// Table chunks in the final set optionally get a TAPAS pass.

import { q, toVectorLiteral } from "@/lib/db";
import { rrfFuse } from "@/lib/fusion";
import { embedTexts, rerank, tableQA } from "@/lib/hf";
import type { Chunk, RetrievalResult, RoutedQuery, ScoredChunk, TableAnswer } from "@/lib/types";

interface ChunkRow extends Omit<Chunk, "metadata"> {
  metadata: Chunk["metadata"] | string;
  score: number;
}

function normalizeRow(row: ChunkRow): ScoredChunk {
  return {
    ...row,
    metadata: typeof row.metadata === "string" ? JSON.parse(row.metadata) : row.metadata,
    score: Number(row.score),
  };
}

async function denseSearch(question: string, corpusId: string, limit: number): Promise<ScoredChunk[]> {
  const [embedding] = await embedTexts([question]);
  if (!embedding) return [];
  const rows = await q<ChunkRow>(
    `SELECT id, corpus_id, document_id, text, metadata, page_num, chunk_idx,
            1 - (embedding <=> $1::vector) AS score
     FROM chunks
     WHERE corpus_id = $2 AND embedding IS NOT NULL
     ORDER BY embedding <=> $1::vector
     LIMIT $3`,
    [toVectorLiteral(embedding), corpusId, limit],
  );
  return rows.map(normalizeRow);
}

async function fullTextSearch(question: string, corpusId: string, limit: number): Promise<ScoredChunk[]> {
  const rows = await q<ChunkRow>(
    `SELECT id, corpus_id, document_id, text, metadata, page_num, chunk_idx,
            ts_rank_cd(tsv, plainto_tsquery('english', $1)) AS score
     FROM chunks
     WHERE corpus_id = $2 AND tsv @@ plainto_tsquery('english', $1)
     ORDER BY score DESC
     LIMIT $3`,
    [question, corpusId, limit],
  );
  return rows.map(normalizeRow);
}

/** Widest candidate pool any strategy uses — fetched once, sliced per intent. */
export const MAX_CANDIDATES = 40;

export interface CandidatePool {
  dense: ScoredChunk[];
  sparse: ScoredChunk[];
}

/**
 * Fetch hybrid candidates at the maximum pool size. Runs in parallel with the
 * router (RunnableParallel in the pipeline) so the zero-shot classification
 * round trip doesn't serialize ahead of retrieval.
 */
export async function retrieveCandidates(question: string, corpusId = "default"): Promise<CandidatePool> {
  const [dense, sparse] = await Promise.all([
    denseSearch(question, corpusId, MAX_CANDIDATES),
    fullTextSearch(question, corpusId, MAX_CANDIDATES),
  ]);
  return { dense, sparse };
}

/** Fuse → rerank → top-k → table QA, applying the routed strategy's cuts. */
export async function finalizeRetrieval(
  routed: RoutedQuery,
  pool: CandidatePool,
): Promise<RetrievalResult> {
  const { question, strategy } = routed;

  // 1. Apply the strategy's candidate cut (lists are already ranked, so
  //    slicing equals having queried with LIMIT strategy.candidates).
  // 2. Fuse with Reciprocal Rank Fusion, keep the rerank pool (top-20).
  const fused = rrfFuse(
    [pool.dense.slice(0, strategy.candidates), pool.sparse.slice(0, strategy.candidates)],
    strategy.rerankPool,
  );

  // 3. Cross-encoder rerank → top-k.
  const ranked = await rerank(question, fused.map((c) => c.text));
  const topChunks: ScoredChunk[] = [];
  for (const { index, score } of ranked.slice(0, strategy.topK)) {
    const chunk = fused[index];
    if (chunk) topChunks.push({ ...chunk, score });
  }

  // 4. TAPAS over table chunks (in parallel) when the strategy calls for it.
  let tableAnswers: TableAnswer[] = [];
  if (strategy.useTableQA) {
    const tables = topChunks.filter((c) => c.metadata.is_table);
    const answers = await Promise.all(
      tables.map(async (table) => ({ chunk_id: table.id, answer: await tableQA(question, table.text) })),
    );
    tableAnswers = answers.filter((a): a is TableAnswer => a.answer !== null);
  }

  return { ...routed, chunks: topChunks, tableAnswers };
}

export async function retrieve(routed: RoutedQuery, corpusId = "default"): Promise<RetrievalResult> {
  return finalizeRetrieval(routed, await retrieveCandidates(routed.question, corpusId));
}
