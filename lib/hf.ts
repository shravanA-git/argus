import { getEnv } from "@/lib/env";
import { sha256 } from "@/lib/hash";
import { dbConfigured, q, toVectorLiteral } from "@/lib/db";
import {
  isHFError,
  type HFCrossEncoderResponse,
  type HFClassificationLabel,
  type HFEmbeddingResponse,
  type HFTableQAResponse,
  type HFZeroShotResponse,
  type QueryIntent,
} from "@/lib/types";

const HF_BASE = "https://router.huggingface.co/hf-inference/models";

export const EMBEDDING_MODEL = "BAAI/bge-large-en-v1.5";
export const EMBEDDING_DIM = 1024;
// The spec's cross-encoder/ms-marco-MiniLM-L-12-v2 is no longer served by the
// HF serverless API ("Model not supported by provider hf-inference"), so the
// default is the equivalent BGE cross-encoder. Override via RERANKER_MODEL.
export const RERANKER_MODEL = process.env.RERANKER_MODEL ?? "BAAI/bge-reranker-base";
export const ROUTER_MODEL = "facebook/bart-large-mnli";
export const TABLE_QA_MODEL = "google/tapas-large-finetuned-wtq";

async function hfPost<T>(path: string, body: unknown): Promise<T> {
  const { hfApiKey } = getEnv();
  if (!hfApiKey) throw new Error("HF_API_KEY is not set");
  const res = await fetch(`${HF_BASE}/${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${hfApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const json: unknown = await res.json();
  if (!res.ok || isHFError(json)) {
    const msg = isHFError(json) ? JSON.stringify(json.error) : `HTTP ${res.status}`;
    throw new Error(`HF inference failed for ${path}: ${msg}`);
  }
  return json as T;
}

// ---------- Embeddings (bge-large-en-v1.5, 1024-dim) ----------

/**
 * Deterministic pseudo-embedding used in mock mode and as the last-resort
 * fallback when the HF API is down and no cached embedding exists. Hash-based
 * token buckets, L2-normalized — weak semantics, but stable and non-zero, so
 * the hybrid pipeline degrades to BM25-dominant instead of failing.
 */
export function hashEmbedding(text: string): number[] {
  const vec = new Array<number>(EMBEDDING_DIM).fill(0);
  const tokens = text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  for (const tok of tokens) {
    let h = 2166136261;
    for (let i = 0; i < tok.length; i++) {
      h ^= tok.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = Math.abs(h) % EMBEDDING_DIM;
    vec[idx] = (vec[idx] ?? 0) + 1;
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map((v) => v / norm);
}

async function readEmbeddingCache(hashes: string[]): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>();
  if (!dbConfigured() || hashes.length === 0) return out;
  try {
    const rows = await q<{ text_hash: string; embedding: string }>(
      "SELECT text_hash, embedding::text AS embedding FROM embedding_cache WHERE text_hash = ANY($1)",
      [hashes],
    );
    for (const row of rows) {
      out.set(row.text_hash, JSON.parse(row.embedding) as number[]);
    }
  } catch {
    // cache is best-effort
  }
  return out;
}

async function writeEmbeddingCache(entries: Array<{ hash: string; embedding: number[] }>): Promise<void> {
  if (!dbConfigured()) return;
  try {
    for (const { hash, embedding } of entries) {
      await q(
        "INSERT INTO embedding_cache (text_hash, embedding) VALUES ($1, $2::vector) ON CONFLICT (text_hash) DO NOTHING",
        [hash, toVectorLiteral(embedding)],
      );
    }
  } catch {
    // cache is best-effort
  }
}

/**
 * Embed texts via bge-large-en-v1.5 with a content-hash cache in Postgres.
 * Cache hits skip the HF call (re-uploads are free); on HF outage, cached
 * vectors are served and uncached texts fall back to hash embeddings.
 */
export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const { mock } = getEnv();
  if (mock) return texts.map(hashEmbedding);

  const hashes = texts.map((t) => sha256(t));
  const cache = await readEmbeddingCache(hashes);
  const missing: number[] = [];
  for (let i = 0; i < texts.length; i++) {
    const h = hashes[i];
    if (h !== undefined && !cache.has(h)) missing.push(i);
  }

  if (missing.length > 0) {
    const batch = missing.map((i) => texts[i] ?? "");
    try {
      // HF caps request size; embed in slices of 32.
      const fresh: number[][] = [];
      for (let start = 0; start < batch.length; start += 32) {
        const slice = batch.slice(start, start + 32);
        const res = await hfPost<HFEmbeddingResponse>(
          `${EMBEDDING_MODEL}/pipeline/feature-extraction`,
          { inputs: slice },
        );
        fresh.push(...res);
      }
      const writes: Array<{ hash: string; embedding: number[] }> = [];
      missing.forEach((textIdx, j) => {
        const h = hashes[textIdx];
        const emb = fresh[j];
        if (h !== undefined && emb !== undefined) {
          cache.set(h, emb);
          writes.push({ hash: h, embedding: emb });
        }
      });
      await writeEmbeddingCache(writes);
    } catch (err) {
      console.error("[hf] embedding call failed, falling back to hash embeddings:", err);
      for (const i of missing) {
        const h = hashes[i];
        if (h !== undefined) cache.set(h, hashEmbedding(texts[i] ?? ""));
      }
    }
  }

  return texts.map((t, i) => cache.get(hashes[i] ?? "") ?? hashEmbedding(t));
}

// ---------- Cross-encoder reranker ----------

export interface RerankResult {
  index: number;
  score: number;
}

/**
 * Rerank passages against the query with ms-marco-MiniLM-L-12-v2.
 * On failure, returns the input order with descending placeholder scores so
 * the RRF-fused order survives untouched.
 */
export async function rerank(query: string, passages: string[]): Promise<RerankResult[]> {
  const { mock } = getEnv();
  const fallback = passages.map((_, i) => ({ index: i, score: 1 - i / Math.max(passages.length, 1) }));
  if (mock || passages.length === 0) return fallback;
  try {
    // bge-reranker caps input at 512 tokens; ask the API to truncate and clamp
    // passages client-side too (some deployments ignore `parameters`).
    const res = await hfPost<HFCrossEncoderResponse>(RERANKER_MODEL, {
      inputs: passages.map((p) => ({ text: query, text_pair: p.slice(0, 1500) })),
      parameters: { truncation: true },
    });
    // Observed response shape for pair inputs: [[{label, score} × passages]] —
    // one outer element whose inner list maps 1:1 to the input pairs. Older
    // deployments returned one (list of) label(s) per input; handle both.
    const first = res[0];
    const perPassage: Array<HFClassificationLabel | HFClassificationLabel[] | undefined> =
      res.length === 1 && Array.isArray(first) && first.length === passages.length
        ? first
        : res;
    const scores = passages.map((_, i) => {
      const entry = perPassage[i];
      if (Array.isArray(entry)) return entry[0]?.score ?? 0;
      return entry?.score ?? 0;
    });
    return scores
      .map((score, index) => ({ index, score }))
      .sort((a, b) => b.score - a.score);
  } catch (err) {
    console.error("[hf] rerank failed, keeping fused order:", err);
    return fallback;
  }
}

// ---------- Zero-shot intent classification ----------

const INTENTS: QueryIntent[] = ["factual", "analytical", "comparative", "conversational"];

export function heuristicIntent(question: string): QueryIntent {
  const lower = question.toLowerCase();
  if (/\b(vs\.?|versus|compare|comparison|difference between|better than)\b/.test(lower)) return "comparative";
  if (/\b(why|how|explain|analyze|analysis|implication|trend|impact)\b/.test(lower)) return "analytical";
  if (/^(hi|hello|hey|thanks|thank you)\b/.test(lower) || lower.split(/\s+/).length <= 2) return "conversational";
  return "factual";
}

export async function classifyIntent(question: string): Promise<QueryIntent> {
  const { mock } = getEnv();
  if (mock) return heuristicIntent(question);
  try {
    const res = await hfPost<HFZeroShotResponse | HFClassificationLabel[]>(ROUTER_MODEL, {
      inputs: question,
      parameters: { candidate_labels: INTENTS },
    });
    // hf-inference now returns [{label, score}] sorted by score; the legacy
    // pipeline shape was {labels, scores}. Accept both.
    const top = Array.isArray(res) ? res[0]?.label : res.labels?.[0];
    if (top && (INTENTS as string[]).includes(top)) return top as QueryIntent;
    return heuristicIntent(question);
  } catch (err) {
    console.error("[hf] zero-shot routing failed, using heuristic:", err);
    return heuristicIntent(question);
  }
}

// ---------- Table QA (TAPAS) ----------

export interface ParsedTable {
  [column: string]: string[];
}

/** Parse a pipe- or tab-delimited table chunk into TAPAS column format. */
export function parseTableFromText(text: string): ParsedTable | null {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^[|\s:-]+$/.test(l));
  if (lines.length < 2) return null;
  const delimiter = (lines[0] ?? "").includes("|") ? "|" : "\t";
  const split = (line: string): string[] =>
    line
      .split(delimiter)
      .map((c) => c.trim())
      .filter((c) => c.length > 0);
  const headers = split(lines[0] ?? "");
  if (headers.length < 2) return null;
  const table: ParsedTable = {};
  for (const h of headers) table[h] = [];
  for (const line of lines.slice(1)) {
    const cells = split(line);
    headers.forEach((h, i) => {
      table[h]?.push(cells[i] ?? "");
    });
  }
  return table;
}

export async function tableQA(question: string, tableText: string): Promise<string | null> {
  const { mock } = getEnv();
  if (mock) return null;
  const table = parseTableFromText(tableText);
  if (!table) return null;
  try {
    const res = await hfPost<HFTableQAResponse>(TABLE_QA_MODEL, {
      inputs: { query: question, table },
    });
    return res.answer || null;
  } catch (err) {
    console.error("[hf] table QA failed:", err);
    return null;
  }
}
