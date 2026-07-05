// RAGAS metrics implemented with an LLM judge (claude-fable-5 when an
// Anthropic key is configured, otherwise the free-tier provider):
//   faithfulness      — fraction of answer claims supported by retrieved context
//   context_precision — rank-weighted precision of retrieved chunks vs the question
//   answer_relevancy  — cosine similarity between the question and questions
//                       regenerated from the answer (bge embeddings)

import { jsonLLM, type JsonSchemaSpec } from "@/lib/llm";
import { cosineSimilarity } from "@/lib/bm25";
import { embedTexts } from "@/lib/hf";

type JudgeSchema = JsonSchemaSpec;

async function judgeJson<T>(prompt: string, schema: JudgeSchema): Promise<T | null> {
  return jsonLLM<T>(prompt, schema);
}

export async function scoreFaithfulness(
  question: string,
  answer: string,
  contexts: string[],
): Promise<number | null> {
  if (!answer.trim() || contexts.length === 0) return null;
  const result = await judgeJson<{ claims: Array<{ claim: string; supported: boolean }> }>(
    `You are grading a RAG system for faithfulness.

Question: ${question}

Answer to grade:
${answer}

Retrieved context:
${contexts.map((c, i) => `[${i + 1}] ${c}`).join("\n\n")}

Break the answer into its atomic factual claims (ignore citation markers like [DOC:...]). For each claim, decide whether it is directly supported by the retrieved context.`,
    {
      type: "object",
      properties: {
        claims: {
          type: "array",
          items: {
            type: "object",
            properties: {
              claim: { type: "string" },
              supported: { type: "boolean" },
            },
            required: ["claim", "supported"],
            additionalProperties: false,
          },
        },
      },
      required: ["claims"],
      additionalProperties: false,
    },
  );
  if (!result || result.claims.length === 0) return null;
  const supported = result.claims.filter((c) => c.supported).length;
  return supported / result.claims.length;
}

export async function scoreContextPrecision(
  question: string,
  contexts: string[],
): Promise<number | null> {
  if (contexts.length === 0) return null;
  const result = await judgeJson<{ verdicts: boolean[] }>(
    `You are grading retrieval quality. For each retrieved chunk below, output true if the chunk is relevant/useful for answering the question, else false. Return exactly ${contexts.length} verdicts in order.

Question: ${question}

Chunks:
${contexts.map((c, i) => `[${i + 1}] ${c}`).join("\n\n")}`,
    {
      type: "object",
      properties: {
        verdicts: { type: "array", items: { type: "boolean" } },
      },
      required: ["verdicts"],
      additionalProperties: false,
    },
  );
  if (!result || result.verdicts.length === 0) return null;
  // RAGAS context_precision: mean of precision@k over relevant positions.
  const verdicts = result.verdicts.slice(0, contexts.length);
  let relevantSoFar = 0;
  let sum = 0;
  verdicts.forEach((relevant, i) => {
    if (relevant) {
      relevantSoFar += 1;
      sum += relevantSoFar / (i + 1);
    }
  });
  const totalRelevant = verdicts.filter(Boolean).length;
  return totalRelevant === 0 ? 0 : sum / totalRelevant;
}

export async function scoreAnswerRelevancy(question: string, answer: string): Promise<number | null> {
  if (!answer.trim()) return null;
  const result = await judgeJson<{ questions: string[] }>(
    `Given this answer, write 3 distinct questions that the answer would fully address. Output only the questions.

Answer:
${answer}`,
    {
      type: "object",
      properties: {
        questions: { type: "array", items: { type: "string" } },
      },
      required: ["questions"],
      additionalProperties: false,
    },
  );
  if (!result || result.questions.length === 0) return null;
  const embeddings = await embedTexts([question, ...result.questions]);
  const queryEmb = embeddings[0];
  if (!queryEmb) return null;
  const sims = embeddings.slice(1).map((e) => cosineSimilarity(queryEmb, e));
  if (sims.length === 0) return null;
  return sims.reduce((s, v) => s + v, 0) / sims.length;
}
