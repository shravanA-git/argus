import type { ScoredChunk } from "@/lib/types";

const RRF_K = 60;

/**
 * Reciprocal Rank Fusion: fuse ranked lists from BM25 and dense retrieval.
 * score(d) = Σ 1 / (k + rank_i(d)) across every list containing d.
 */
export function rrfFuse(lists: ScoredChunk[][], limit: number): ScoredChunk[] {
  const fused = new Map<string, { chunk: ScoredChunk; score: number }>();
  for (const list of lists) {
    list.forEach((chunk, rank) => {
      const contribution = 1 / (RRF_K + rank + 1);
      const existing = fused.get(chunk.id);
      if (existing) {
        existing.score += contribution;
      } else {
        fused.set(chunk.id, { chunk, score: contribution });
      }
    });
  }
  return [...fused.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ chunk, score }) => ({ ...chunk, score }));
}
