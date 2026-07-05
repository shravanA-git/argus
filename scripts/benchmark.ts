// Retrieval-precision benchmark over the bundled test corpus.
//
// Runs fully in-memory (no database needed): the same chunker and RRF fusion
// as production, with in-memory BM25 standing in for Postgres full-text and
// in-memory cosine standing in for pgvector.
//
//   HF_API_KEY set          → real bge-large embeddings + cross-encoder rerank
//   ARGUS_MOCK=1 / no key   → deterministic hash embeddings, no rerank (mock)
//
// Ground truth: each question lists marker strings; a chunk is relevant iff it
// contains one. Reports Hit@5, Precision@5, and MRR per retriever arm.
//
// Usage: npm run benchmark

import { readFileSync, readdirSync, writeFileSync } from "fs";
import { join } from "path";
import { loadEnv } from "./load-env";

loadEnv();
if (!process.env.HF_API_KEY) process.env.ARGUS_MOCK = "1";

import { chunkDocument } from "../lib/chunker";
import { BM25Index, cosineSimilarity } from "../lib/bm25";
import { rrfFuse } from "../lib/fusion";
import { embedTexts, rerank } from "../lib/hf";
import type { ScoredChunk } from "../lib/types";

interface BenchQuestion {
  question: string;
  markers: string[];
}

const QUESTIONS: BenchQuestion[] = [
  { question: "What was Aurora Solar's total revenue in fiscal 2025?", markers: ["$2.84 billion"] },
  { question: "Who was appointed CFO of Aurora Solar in 2025?", markers: ["Priya Raghavan"] },
  { question: "What is the round-trip efficiency of the Helios-9 storage system?", markers: ["94.2%"] },
  { question: "How quickly does the Helios-9 battery degrade with cycling?", markers: ["1.8% per 1,000 cycles"] },
  { question: "Which company leads the grid-scale storage market by deployed capacity?", markers: ["TerraVolt"] },
  { question: "What is the projected size of the grid storage market by 2030?", markers: ["$310 billion"] },
  { question: "What chemistry does the Helios-9 cell use?", markers: ["lithium iron phosphate", "LFP"] },
  { question: "What were the biggest risk factors Aurora disclosed?", markers: ["interconnection queue", "tariff"] },
  { question: "How much did Aurora's storage segment grow year over year?", markers: ["storage segment grew 61%"] },
  { question: "What discharge duration does the Helios-9 support?", markers: ["4-hour and 8-hour"] },
];

const TOP_K = 5;

interface Arm {
  name: string;
  retrieve: (question: string) => Promise<ScoredChunk[]>;
}

interface ArmMetrics {
  name: string;
  hitAt5: number;
  precisionAt5: number;
  mrr: number;
}

function isRelevant(chunkText: string, markers: string[]): boolean {
  const lower = chunkText.toLowerCase();
  return markers.some((m) => lower.includes(m.toLowerCase()));
}

async function main(): Promise<void> {
  const mock = process.env.ARGUS_MOCK === "1";
  console.log(`Mode: ${mock ? "MOCK (hash embeddings, no reranker)" : "LIVE (bge-large + cross-encoder)"}\n`);

  // 1. Load + chunk the test corpus with the production chunker.
  const corpusDir = join(process.cwd(), "test-corpus");
  const files = readdirSync(corpusDir).filter((f) => f.endsWith(".md") || f.endsWith(".txt"));
  const chunks: ScoredChunk[] = [];
  for (const file of files) {
    const text = readFileSync(join(corpusDir, file), "utf-8");
    for (const raw of chunkDocument([{ page_num: null, text }])) {
      chunks.push({
        id: `${file}#${raw.chunk_idx}`,
        corpus_id: "bench",
        document_id: file,
        text: raw.text,
        metadata: { filename: file, is_table: raw.is_table },
        page_num: raw.page_num,
        chunk_idx: raw.chunk_idx,
        score: 0,
      });
    }
  }
  console.log(`Corpus: ${files.length} documents → ${chunks.length} chunks (${chunks.filter((c) => c.metadata.is_table).length} tables)\n`);

  // 2. Build both indexes.
  const bm25 = new BM25Index<ScoredChunk>();
  for (const c of chunks) bm25.add(c, c.text);
  const chunkEmbeddings = await embedTexts(chunks.map((c) => c.text));

  const bm25Search = (question: string, limit: number): ScoredChunk[] =>
    bm25.search(question, limit).map(({ item, score }) => ({ ...item, score }));

  const denseSearch = async (question: string, limit: number): Promise<ScoredChunk[]> => {
    const [qEmb] = await embedTexts([question]);
    if (!qEmb) return [];
    return chunks
      .map((c, i) => ({ ...c, score: cosineSimilarity(qEmb, chunkEmbeddings[i] ?? []) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  };

  // 3. Retrieval arms.
  const arms: Arm[] = [
    { name: "BM25 only", retrieve: async (q) => bm25Search(q, TOP_K) },
    { name: "Dense only", retrieve: async (q) => denseSearch(q, TOP_K) },
    {
      name: "Hybrid RRF",
      retrieve: async (q) => rrfFuse([await denseSearch(q, 20), bm25Search(q, 20)], TOP_K),
    },
    {
      name: "Hybrid RRF + rerank",
      retrieve: async (q) => {
        const fused = rrfFuse([await denseSearch(q, 20), bm25Search(q, 20)], 20);
        const ranked = await rerank(q, fused.map((c) => c.text));
        return ranked.slice(0, TOP_K).flatMap(({ index, score }) => {
          const chunk = fused[index];
          return chunk ? [{ ...chunk, score }] : [];
        });
      },
    },
  ];

  // 4. Score each arm.
  const results: ArmMetrics[] = [];
  for (const arm of arms) {
    let hits = 0;
    let precisionSum = 0;
    let mrrSum = 0;
    for (const { question, markers } of QUESTIONS) {
      const retrieved = await arm.retrieve(question);
      const relevantFlags = retrieved.map((c) => isRelevant(c.text, markers));
      if (relevantFlags.some(Boolean)) hits += 1;
      precisionSum += relevantFlags.filter(Boolean).length / TOP_K;
      const firstRelevant = relevantFlags.indexOf(true);
      mrrSum += firstRelevant === -1 ? 0 : 1 / (firstRelevant + 1);
    }
    const n = QUESTIONS.length;
    results.push({
      name: arm.name,
      hitAt5: hits / n,
      precisionAt5: precisionSum / n,
      mrr: mrrSum / n,
    });
  }

  // 5. Report.
  const pad = (s: string, w: number): string => s.padEnd(w);
  console.log(pad("Retriever", 24) + pad("Hit@5", 10) + pad("Precision@5", 14) + "MRR");
  console.log("-".repeat(56));
  for (const r of results) {
    console.log(
      pad(r.name, 24) + pad(r.hitAt5.toFixed(2), 10) + pad(r.precisionAt5.toFixed(2), 14) + r.mrr.toFixed(2),
    );
  }

  writeFileSync(
    join(process.cwd(), "benchmark-results.json"),
    JSON.stringify({ mode: mock ? "mock" : "live", chunks: chunks.length, questions: QUESTIONS.length, results }, null, 2),
  );
  console.log("\nWrote benchmark-results.json");
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
