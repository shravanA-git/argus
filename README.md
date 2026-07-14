# 👁 Argus

**Live demo (nothing to install): https://argus-five-tau.vercel.app**

## What is this?

Argus is a question-answering system for *your* documents. Upload PDFs or text files, ask a
question in plain English, and Argus finds the relevant passages, writes an answer, and cites
exactly which document (and page) each claim came from — like a research assistant that always
shows its sources.

What makes it unusual: **it grades its own homework.** After every answer, a second AI acts as a
judge and scores the answer on three questions — *Was everything it said actually supported by
the documents? Were the passages it pulled actually relevant? Did it answer the question that was
asked?* Those scores accumulate on a dashboard, so quality problems surface as data instead of
going unnoticed. (These metrics — faithfulness, context precision, answer relevancy — come from
[RAGAS](https://docs.ragas.io), a standard framework for evaluating retrieval-augmented AI.)

**Try it in 2 minutes:** open the [live demo](https://argus-five-tau.vercel.app), upload the
sample documents from this repo's [`test-corpus/`](test-corpus/) folder on the home page, then go
to **Ask** and try *"Compare the degradation rates of the Helios-9 and TerraVolt cells"* — the
answer draws on two different documents and cites both. Check the **Eval Dashboard** afterward to
see the answer get graded.

Everything runs on free-tier services (Groq for the AI model, HuggingFace for embeddings, Neon
for the database), so you can run your own copy for $0 — setup steps below.

## Architecture (technical deep-dive from here down)

At a glance — five agents, plus an ingestion path that fills the vector store:

```mermaid
flowchart LR
    D["Documents"] --> I["IngestionAgent<br/>parse · chunk · embed"]
    I --> PG[("Neon Postgres<br/>+ pgvector")]
    Q["Question"] --> R["RouterAgent<br/>classify intent"]
    R --> RT["RetrievalAgent<br/>BM25 + pgvector<br/>→ RRF → cross-encoder rerank"]
    PG --> RT
    RT --> S["SynthesisAgent<br/>streamed answer<br/>+ inline citations"]
    S --> A["Answer to user"]
    S -. "async, never blocks" .-> E["EvalAgent<br/>RAGAS self-grading"]
    E --> PG
```

The ASCII diagram below is the same flow with request/response and model details annotated:

```
                                ┌──────────────────────────────────────────────┐
                                │                 Next.js 15 (Vercel)          │
                                │                                              │
  POST /api/ingest ──────────►  │  IngestionAgent                              │
  (multipart, SSE progress)     │   parse (pdf-parse) → chunk 512/64           │
                                │   → table detect → embed (bge-large)  ───────┼──► HF Inference API
                                │   → store                                    │    BAAI/bge-large-en-v1.5
                                │        │                                     │
                                │        ▼                                     │
                                │  ┌───────────────────────────────┐           │
                                │  │  Neon Postgres (pgvector)     │           │
                                │  │  chunks · embeddings · tsv    │           │
                                │  │  queries · eval_logs · cache  │           │
                                │  └───────────────────────────────┘           │
                                │        ▲                                     │
  POST /api/query ──────────►   │  RouterAgent (bart-large-mnli zero-shot)     │
  (SSE: token/citations/done)   │   factual│analytical│comparative│conv.       │
                                │        │                                     │
                                │  RetrievalAgent (LCEL pipeline)              │
                                │   BM25 (pg full-text) ─┐                     │
                                │   dense (pgvector cos) ─┤► RRF fuse (k=60)   │
                                │                         │  → top-20          │
                                │   cross-encoder rerank ◄┘  → top-5           │
                                │   TAPAS table QA (analytical/comparative)    │
                                │        │                                     │
                                │  SynthesisAgent (claude-fable-5, streaming)  │
                                │   inline [DOC:chunk_id] citations            │
                                │        │                                     │
                                │        ├──────────► SSE stream to client     │
                                │        ▼  (async, waitUntil — never blocks)  │
                                │  EvalAgent (claude-fable-5 judge)            │
                                │   RAGAS: faithfulness · context_precision    │
                                │   · answer_relevancy → eval_logs             │
                                │   alert if 7-day faithfulness < 0.85         │
                                └──────────────────────────────────────────────┘
```

### The five agents

| Agent | File | What it does |
| --- | --- | --- |
| IngestionAgent | `lib/agents/ingestion.ts` | Parses PDFs/text, chunks at 512 tokens with 64 overlap, detects table blocks (kept intact for TAPAS), embeds via `BAAI/bge-large-en-v1.5`, stores in pgvector. Content-hash cache skips re-embedding on re-upload. |
| RouterAgent | `lib/agents/router.ts` | Zero-shot intent classification via `facebook/bart-large-mnli` → `factual \| analytical \| comparative \| conversational`, mapped to a retrieval strategy (candidate pool, top-k, table-QA on/off). Heuristic fallback if HF is down. |
| RetrievalAgent | `lib/agents/retrieval.ts` | Hybrid search: Postgres full-text (`ts_rank_cd` over a GIN index) + pgvector cosine, fused with Reciprocal Rank Fusion (k=60), top-20 reranked by a cross-encoder (`BAAI/bge-reranker-base` — the spec's ms-marco model is no longer served by the HF serverless API; override via `RERANKER_MODEL`), top-5 returned. Table chunks get a `google/tapas-large-finetuned-wtq` pass for analytical/comparative queries. |
| SynthesisAgent | `lib/agents/synthesis.ts` | Streams a multi-hop answer with inline `[DOC:chunk_id]` citations over SSE. Provider-selectable (`lib/llm.ts`): `claude-fable-5` with server-side `claude-opus-4-8` fallback when `ANTHROPIC_API_KEY` is set, else Groq free tier (`llama-3.3-70b-versatile`) or any OpenAI-compatible endpoint. |
| EvalAgent | `lib/agents/eval.ts` + `lib/eval/ragas.ts` | Runs async after every query (`waitUntil`, never blocks the stream). RAGAS faithfulness, context_precision, answer_relevancy with the configured LLM as judge (structured JSON outputs). Alerts when rolling 7-day faithfulness < 0.85. |

The router → retrieval hop is composed as a **LangChain LCEL runnable** (`lib/agents/pipeline.ts`,
`RunnableLambda.pipe`) — the TypeScript equivalent of a LangGraph edge, per the spec's
"LCEL in Node" option.

## Setup

1. **Install**

   ```sh
   npm install
   ```

2. **Provision Neon** (Vercel Marketplace → Neon, or [neon.tech](https://neon.tech)) and copy the
   connection string.

3. **Configure env** — copy `.env.example` to `.env.local` and fill in:

   | Var | Purpose |
   | --- | --- |
   | `DATABASE_URL` | Neon Postgres (pgvector is created by the migration) |
   | `HF_API_KEY` | HuggingFace Inference API (embeddings, reranker, router, TAPAS) — free tier works |
   | `ANTHROPIC_API_KEY` | *(option A, paid)* claude-fable-5 synthesis + judge |
   | `GROQ_API_KEY` | *(option B, free)* llama-3.3-70b-versatile via Groq free tier |
   | `LLM_BASE_URL` + `LLM_API_KEY` + `LLM_MODEL` | *(option C)* any OpenAI-compatible provider |

   Then verify connectivity with real calls:

   ```sh
   npm run check
   ```

4. **Migrate**

   ```sh
   npm run db:migrate
   ```

5. **Run**

   ```sh
   npm run dev
   ```

   Upload the bundled `test-corpus/` on the home page, then ask on `/ask`
   (e.g. *"Compare the degradation of Helios-9 and TerraVolt cells"* — a two-document hop).

Deploy with `vercel deploy`; set the same three env vars in the Vercel project.

## API

| Route | Method | Description |
| --- | --- | --- |
| `/api/ingest` | POST | multipart upload (`files`), streams SSE progress; 50MB cap, 3 jobs/IP/day |
| `/api/query` | POST | `{question}` → SSE stream (`meta`, `token`, `citations`, `done`); 10 queries/IP/hour |
| `/api/eval/summary` | GET | rolling 7-day RAGAS metrics + P95 latency + per-day series |
| `/api/eval/drift` | GET | flags any metric that dropped >10% vs baseline |
| `/api/corpus` | GET | ingested documents + chunk stats |

## Schema

`migrations/001_init.sql` — the spec's three tables plus supporting infrastructure:

- `chunks(id, corpus_id, text, embedding vector(1024), metadata jsonb, page_num, chunk_idx, tsv, created_at)`
  — HNSW index for cosine ANN, generated `tsvector` column with GIN index for full-text
- `queries(id, question, answer, citations jsonb, intent, latency_ms, created_at)`
- `eval_logs(id, query_id, faithfulness, context_precision, answer_relevancy, created_at)`
- `documents` (per-file metadata + file-hash dedup), `embedding_cache` (content-hash → vector;
  serves re-uploads for free and acts as the fallback source when HF is down),
  `rate_limits` (Postgres-backed sliding window — survives serverless instance churn)

## Production hardening

- **Rate limits**: 10 queries/IP/hour, 3 ingestion jobs/IP/day (Postgres sliding window, fails open)
- **HF outage fallbacks**: embeddings → cache, then deterministic hash embeddings (pipeline
  degrades to BM25-dominant); reranker → RRF order preserved; router → keyword heuristic
- **Refusal handling**: `claude-fable-5` safety declines are re-served server-side by
  `claude-opus-4-8` (`server-side-fallback` beta); a full-chain refusal surfaces as an SSE `error`
- **Eval never blocks**: RAGAS scoring runs via `waitUntil` after the answer stream closes
- **Latency**: end-to-end latency logged per query; P95 (7-day) shown in the `/ask` footer
- **Caching**: file-hash dedup skips whole documents; text-hash cache skips individual chunks

## Benchmark

`npm run benchmark` measures retrieval precision on the bundled `test-corpus/` (3 documents,
12 chunks, 3 detected tables; 10 questions with marker-string ground truth). It runs the
production chunker + RRF fusion in-memory — no database needed. With `HF_API_KEY` set it uses
real bge-large embeddings and the cross-encoder; without one it falls back to **mock mode**
(deterministic hash embeddings, no reranker).

**Live results** (bge-large-en-v1.5 embeddings + bge-reranker-base cross-encoder):

| Retriever | Hit@5 | Precision@5 | MRR |
| --- | --- | --- | --- |
| BM25 only | 0.90 | 0.28 | 0.80 |
| Dense only | 1.00 | 0.28 | 0.92 |
| Hybrid RRF | 0.90 | 0.28 | 0.90 |
| **Hybrid RRF + rerank (production)** | **1.00** | **0.32** | **0.92** |

The production arm (hybrid + rerank) is the only configuration to combine a perfect hit rate
with the top precision and MRR — the reranker recovers the hits that RRF fusion alone ranks
below the cutoff.

> Precision@5 is bounded by corpus size: most questions have one relevant chunk out of 12,
> capping the metric near 0.20–0.30. Hit@5 (any relevant chunk retrieved) and MRR (rank of the
> first relevant chunk) are the informative columns at this corpus scale.

## Project layout

```
app/                    pages (/, /ask, /dashboard) + API routes
components/             UploadDropzone, Chat (citation pills), EvalChart (Chart.js)
lib/agents/             the five agents + LCEL pipeline
lib/eval/ragas.ts       judge-based RAGAS metric implementations
lib/                    db, hf client, chunker, fusion, bm25, rate-limit, sse
migrations/             pgvector schema
scripts/                migrate, benchmark
test-corpus/            3-document benchmark corpus
```
