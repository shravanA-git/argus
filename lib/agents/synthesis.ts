// SynthesisAgent — generates a multi-hop answer with inline [DOC:chunk_id]
// citations, streamed token-by-token to the caller. Model comes from the LLM
// provider abstraction: claude-fable-5 when an Anthropic key is configured,
// otherwise a free OpenAI-compatible provider (Groq by default).

import { citationMarkerRegex } from "@/lib/citation-marker";
import { streamLLM } from "@/lib/llm";
import type { Citation, RetrievalResult } from "@/lib/types";

const SYSTEM_PROMPT = `You are Argus, a retrieval-augmented research assistant. Answer the user's question using ONLY the provided context chunks.

Rules:
- Cite every claim inline with the chunk id in the exact form [DOC:chunk_id] immediately after the sentence it supports, e.g. "Revenue rose 8% [DOC:chk_1a2b3c]." Always include the DOC: prefix and square brackets.
- For multi-hop questions, connect evidence across chunks explicitly.
- If the context does not contain the answer, say so plainly — never invent facts.
- Be concise: lead with the answer, then supporting detail.`;

export interface SynthesisOutput {
  answer: string;
  citations: Citation[];
  refused: boolean;
}

function buildUserMessage(result: RetrievalResult): string {
  const contextBlocks = result.chunks
    .map(
      (c) =>
        `<chunk id="${c.id}" source="${c.metadata.filename}"${c.page_num ? ` page="${c.page_num}"` : ""}>\n${c.text}\n</chunk>`,
    )
    .join("\n\n");
  const tableHints =
    result.tableAnswers.length > 0
      ? `\n\nTable QA extractions (verified against table chunks):\n${result.tableAnswers
          .map((t) => `- [DOC:${t.chunk_id}] → ${t.answer}`)
          .join("\n")}`
      : "";
  return `Context chunks:\n\n${contextBlocks}${tableHints}\n\nQuery intent: ${result.intent}\n\nQuestion: ${result.question}`;
}

export function extractCitations(answer: string, result: RetrievalResult): Citation[] {
  const cited = new Set<string>();
  for (const match of answer.matchAll(citationMarkerRegex())) {
    const id = match[1];
    if (id) cited.add(id);
  }
  const citations: Citation[] = [];
  for (const chunk of result.chunks) {
    if (cited.has(chunk.id)) {
      citations.push({
        chunk_id: chunk.id,
        filename: chunk.metadata.filename,
        page_num: chunk.page_num,
        snippet: chunk.text.slice(0, 200),
      });
    }
  }
  return citations;
}

/**
 * Stream the synthesized answer. `onToken` fires per text delta; the resolved
 * value carries the full answer, extracted citations, and refusal state.
 */
export async function synthesize(
  result: RetrievalResult,
  onToken: (text: string) => void,
): Promise<SynthesisOutput> {
  const { text, refused } = await streamLLM({
    system: SYSTEM_PROMPT,
    user: buildUserMessage(result),
    maxTokens: 4096,
    onToken,
  });

  if (refused) {
    return { answer: "", citations: [], refused: true };
  }

  return { answer: text, citations: extractCitations(text, result), refused: false };
}
