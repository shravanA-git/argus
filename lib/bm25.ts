// Pure in-memory BM25 (Okapi). Production retrieval uses Postgres full-text
// search (ts_rank_cd over a GIN index); this implementation backs the
// benchmark harness so retrieval quality is measurable without a database.

const K1 = 1.5;
const B = 0.75;

export function tokenize(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1);
}

export class BM25Index<T> {
  private docs: Array<{ item: T; tokens: string[] }> = [];
  private df = new Map<string, number>();
  private avgLen = 0;

  add(item: T, text: string): void {
    const tokens = tokenize(text);
    this.docs.push({ item, tokens });
    for (const term of new Set(tokens)) {
      this.df.set(term, (this.df.get(term) ?? 0) + 1);
    }
    this.avgLen = this.docs.reduce((s, d) => s + d.tokens.length, 0) / this.docs.length;
  }

  search(query: string, limit: number): Array<{ item: T; score: number }> {
    const qTerms = tokenize(query);
    const n = this.docs.length;
    const results: Array<{ item: T; score: number }> = [];
    for (const doc of this.docs) {
      const tf = new Map<string, number>();
      for (const t of doc.tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
      let score = 0;
      for (const term of qTerms) {
        const f = tf.get(term) ?? 0;
        if (f === 0) continue;
        const df = this.df.get(term) ?? 0;
        const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
        score += (idf * f * (K1 + 1)) / (f + K1 * (1 - B + (B * doc.tokens.length) / this.avgLen));
      }
      if (score > 0) results.push({ item: doc.item, score });
    }
    return results.sort((a, b) => b.score - a.score).slice(0, limit);
  }
}

export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}
