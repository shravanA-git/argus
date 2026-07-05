import { q } from "@/lib/db";
import type { DocumentRecord } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** List ingested documents with metadata. */
export async function GET(): Promise<Response> {
  const [documents, chunkStats] = await Promise.all([
    q<DocumentRecord>("SELECT * FROM documents ORDER BY created_at DESC LIMIT 200"),
    q<{ total_chunks: string; table_chunks: string }>(
      `SELECT count(*)::text AS total_chunks,
              count(*) FILTER (WHERE (metadata->>'is_table')::boolean)::text AS table_chunks
       FROM chunks`,
    ),
  ]);
  const stats = chunkStats[0];
  return Response.json({
    documents,
    stats: {
      document_count: documents.length,
      total_chunks: Number(stats?.total_chunks ?? 0),
      table_chunks: Number(stats?.table_chunks ?? 0),
    },
  });
}
