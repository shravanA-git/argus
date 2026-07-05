// RouterAgent — classify query intent via bart-large-mnli zero-shot and map
// it to a retrieval strategy.

import { classifyIntent } from "@/lib/hf";
import type { QueryIntent, RetrievalStrategy, RoutedQuery } from "@/lib/types";

const STRATEGIES: Record<QueryIntent, RetrievalStrategy> = {
  // Narrow lookups: small candidate pool, tight top-k.
  factual: { candidates: 20, rerankPool: 20, topK: 5, useTableQA: false },
  // Multi-hop reasoning: wider pool, table QA on for numeric grounding.
  analytical: { candidates: 30, rerankPool: 20, topK: 6, useTableQA: true },
  // Comparisons need coverage of both sides of the comparison.
  comparative: { candidates: 40, rerankPool: 20, topK: 8, useTableQA: true },
  // Chit-chat barely needs retrieval; keep a couple of chunks for grounding.
  conversational: { candidates: 10, rerankPool: 10, topK: 2, useTableQA: false },
};

export async function routeQuery(question: string): Promise<RoutedQuery> {
  const intent = await classifyIntent(question);
  return { question, intent, strategy: STRATEGIES[intent] };
}
