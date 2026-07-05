import Chat from "@/components/Chat";

export const dynamic = "force-dynamic";

export default function AskPage() {
  return (
    <>
      <h1>Ask</h1>
      <p className="subtitle">
        Router → hybrid retrieval (BM25 + dense, RRF-fused, cross-encoder reranked) → LLM
        synthesis with inline citations. Every answer is auto-graded with RAGAS after it streams.
      </p>
      <Chat />
    </>
  );
}
