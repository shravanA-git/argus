// ---------- Domain types ----------

export type QueryIntent = "factual" | "analytical" | "comparative" | "conversational";

export interface ChunkMetadata {
  filename: string;
  is_table: boolean;
  [key: string]: string | number | boolean | null;
}

export interface Chunk {
  id: string;
  corpus_id: string;
  document_id: string;
  text: string;
  metadata: ChunkMetadata;
  page_num: number | null;
  chunk_idx: number;
}

export interface ScoredChunk extends Chunk {
  score: number;
}

export interface Citation {
  chunk_id: string;
  filename: string;
  page_num: number | null;
  snippet: string;
}

export interface DocumentRecord {
  id: string;
  corpus_id: string;
  filename: string;
  file_hash: string;
  size_bytes: number;
  num_chunks: number;
  status: string;
  created_at: string;
}

export interface RetrievalStrategy {
  /** candidates pulled from each retriever before fusion */
  candidates: number;
  /** chunks sent to the cross-encoder */
  rerankPool: number;
  /** final chunks handed to synthesis */
  topK: number;
  /** run TAPAS over table chunks before synthesis */
  useTableQA: boolean;
}

export interface RoutedQuery {
  question: string;
  intent: QueryIntent;
  strategy: RetrievalStrategy;
}

export interface RetrievalResult extends RoutedQuery {
  chunks: ScoredChunk[];
  tableAnswers: TableAnswer[];
}

export interface TableAnswer {
  chunk_id: string;
  answer: string;
}

export interface EvalScores {
  faithfulness: number | null;
  context_precision: number | null;
  answer_relevancy: number | null;
}

// ---------- HuggingFace Inference API response types (fully typed, no `any`) ----------

/** feature-extraction: one vector per input string */
export type HFEmbeddingResponse = number[][];

/** text-classification over a (text, text_pair): list (per input) of label/score lists or flat */
export interface HFClassificationLabel {
  label: string;
  score: number;
}
export type HFCrossEncoderResponse = HFClassificationLabel[][] | HFClassificationLabel[];

/** zero-shot-classification (bart-large-mnli) */
export interface HFZeroShotResponse {
  sequence: string;
  labels: string[];
  scores: number[];
}

/** table-question-answering (TAPAS) */
export interface HFTableQAResponse {
  answer: string;
  coordinates: number[][];
  cells: string[];
  aggregator: string;
}

/** document-question-answering (layoutlm) */
export interface HFDocumentQAAnswer {
  answer: string;
  score: number;
  start?: number;
  end?: number;
}
export type HFDocumentQAResponse = HFDocumentQAAnswer[];

export interface HFErrorResponse {
  error: string | string[];
  estimated_time?: number;
}

export function isHFError(value: unknown): value is HFErrorResponse {
  return typeof value === "object" && value !== null && "error" in value;
}
