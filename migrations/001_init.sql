-- Argus schema — pgvector on Neon.
-- Statements are semicolon-separated (no dollar-quoted bodies) so the
-- migration runner can execute them one at a time over the HTTP driver.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS documents (
  id          TEXT PRIMARY KEY,
  corpus_id   TEXT NOT NULL DEFAULT 'default',
  filename    TEXT NOT NULL,
  file_hash   TEXT NOT NULL,
  size_bytes  BIGINT NOT NULL,
  num_chunks  INT NOT NULL DEFAULT 0,
  status      TEXT NOT NULL DEFAULT 'processing',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS documents_corpus_idx ON documents (corpus_id);

CREATE INDEX IF NOT EXISTS documents_hash_idx ON documents (file_hash);

CREATE TABLE IF NOT EXISTS chunks (
  id          TEXT PRIMARY KEY,
  corpus_id   TEXT NOT NULL DEFAULT 'default',
  document_id TEXT REFERENCES documents(id) ON DELETE CASCADE,
  text        TEXT NOT NULL,
  embedding   vector(1024),
  metadata    JSONB NOT NULL DEFAULT '{}',
  page_num    INT,
  chunk_idx   INT NOT NULL,
  tsv         tsvector GENERATED ALWAYS AS (to_tsvector('english', text)) STORED,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS chunks_corpus_idx ON chunks (corpus_id);

CREATE INDEX IF NOT EXISTS chunks_tsv_idx ON chunks USING GIN (tsv);

CREATE INDEX IF NOT EXISTS chunks_embedding_idx ON chunks
  USING hnsw (embedding vector_cosine_ops);

CREATE TABLE IF NOT EXISTS queries (
  id          TEXT PRIMARY KEY,
  question    TEXT NOT NULL,
  answer      TEXT NOT NULL DEFAULT '',
  citations   JSONB NOT NULL DEFAULT '[]',
  intent      TEXT,
  latency_ms  INT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS eval_logs (
  id                 TEXT PRIMARY KEY,
  query_id           TEXT REFERENCES queries(id) ON DELETE CASCADE,
  faithfulness       DOUBLE PRECISION,
  context_precision  DOUBLE PRECISION,
  answer_relevancy   DOUBLE PRECISION,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS eval_logs_created_idx ON eval_logs (created_at);

-- Embedding cache keyed by sha256 of chunk text: re-uploading the same file
-- (or re-asking the same question) skips the HF round trip entirely, and
-- serves as the fallback source when the HF API is down.
CREATE TABLE IF NOT EXISTS embedding_cache (
  text_hash   TEXT PRIMARY KEY,
  embedding   vector(1024) NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Sliding-window rate limiting: one row per action, counted per key+window.
CREATE TABLE IF NOT EXISTS rate_limits (
  id          BIGSERIAL PRIMARY KEY,
  key         TEXT NOT NULL,
  action      TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS rate_limits_lookup_idx ON rate_limits (key, action, created_at);
