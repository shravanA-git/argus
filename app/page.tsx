import { dbConfigured, q } from "@/lib/db";
import type { DocumentRecord } from "@/lib/types";
import UploadDropzone from "@/components/UploadDropzone";

export const dynamic = "force-dynamic";

async function loadCorpus(): Promise<{
  documents: DocumentRecord[];
  totalChunks: number;
  tableChunks: number;
} | null> {
  if (!dbConfigured()) return null;
  try {
    const [documents, stats] = await Promise.all([
      q<DocumentRecord>("SELECT * FROM documents ORDER BY created_at DESC LIMIT 50"),
      q<{ total: string; tables: string }>(
        `SELECT count(*)::text AS total,
                count(*) FILTER (WHERE (metadata->>'is_table')::boolean)::text AS tables
         FROM chunks`,
      ),
    ]);
    return {
      documents,
      totalChunks: Number(stats[0]?.total ?? 0),
      tableChunks: Number(stats[0]?.tables ?? 0),
    };
  } catch {
    return null;
  }
}

export default async function HomePage() {
  const corpus = await loadCorpus();

  return (
    <>
      <h1>Corpus</h1>
      <p className="subtitle">
        Upload PDFs or text files. Argus chunks (512 tokens, 64 overlap), detects tables, embeds
        with bge-large-en-v1.5, and indexes into pgvector + Postgres full-text.
      </p>

      {corpus === null ? (
        <div className="setup-note">
          Database not configured or unreachable. Set <code>DATABASE_URL</code> in{" "}
          <code>.env.local</code> and run <code>npm run db:migrate</code>.
        </div>
      ) : (
        <div className="stat-grid">
          <div className="stat">
            <div className="label">Documents</div>
            <div className="value">{corpus.documents.length}</div>
          </div>
          <div className="stat">
            <div className="label">Chunks</div>
            <div className="value">{corpus.totalChunks}</div>
          </div>
          <div className="stat">
            <div className="label">Table chunks</div>
            <div className="value">{corpus.tableChunks}</div>
          </div>
        </div>
      )}

      <UploadDropzone />

      {corpus !== null && corpus.documents.length > 0 && (
        <div className="panel">
          <table className="doc-table">
            <thead>
              <tr>
                <th>File</th>
                <th>Chunks</th>
                <th>Size</th>
                <th>Status</th>
                <th>Ingested</th>
              </tr>
            </thead>
            <tbody>
              {corpus.documents.map((doc) => (
                <tr key={doc.id}>
                  <td>{doc.filename}</td>
                  <td>{doc.num_chunks}</td>
                  <td>{(Number(doc.size_bytes) / 1024).toFixed(1)} KB</td>
                  <td>
                    <span className={`badge ${doc.status === "ready" ? "ready" : "processing"}`}>
                      {doc.status}
                    </span>
                  </td>
                  <td>{new Date(doc.created_at).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
