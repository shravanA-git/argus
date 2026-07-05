// LCEL-equivalent orchestration (deliverable 3): router and hybrid candidate
// retrieval run concurrently via RunnableParallel — the zero-shot intent call
// no longer serializes ahead of the database round trips — then the routed
// strategy is applied in the fuse/rerank step. Synthesis is invoked separately
// by the query route because its token stream goes straight to the SSE
// response.

import { RunnableLambda, RunnableParallel } from "@langchain/core/runnables";
import { routeQuery } from "@/lib/agents/router";
import {
  finalizeRetrieval,
  retrieveCandidates,
  type CandidatePool,
} from "@/lib/agents/retrieval";
import type { RetrievalResult, RoutedQuery } from "@/lib/types";

export interface PipelineInput {
  question: string;
  corpusId: string;
}

interface FanOutState {
  routed: RoutedQuery;
  pool: CandidatePool;
}

const routerStep = RunnableLambda.from(
  async (input: PipelineInput): Promise<RoutedQuery> => routeQuery(input.question),
);

const candidatesStep = RunnableLambda.from(
  async (input: PipelineInput): Promise<CandidatePool> =>
    retrieveCandidates(input.question, input.corpusId),
);

const fuseStep = RunnableLambda.from(
  async (state: FanOutState): Promise<RetrievalResult> =>
    finalizeRetrieval(state.routed, state.pool),
);

/** (router ∥ hybrid candidates) → fuse/rerank as a single LCEL runnable. */
export const retrievalPipeline = RunnableParallel.from<PipelineInput, FanOutState>({
  routed: routerStep,
  pool: candidatesStep,
}).pipe(fuseStep);

export async function runRetrievalPipeline(question: string, corpusId = "default"): Promise<RetrievalResult> {
  return retrievalPipeline.invoke({ question, corpusId });
}
