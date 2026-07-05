import { ingestFile } from "@/lib/agents/ingestion";
import { checkRateLimit, clientIp } from "@/lib/rate-limit";
import { sseResponse } from "@/lib/sse";

export const runtime = "nodejs";
export const maxDuration = 300; // chunk + embed large corpora in the background

const MAX_CORPUS_BYTES = 50 * 1024 * 1024; // 50MB per upload
const INGEST_LIMIT = 3; // ingestion jobs per IP per day
const INGEST_WINDOW_SECONDS = 86400;

export async function POST(req: Request): Promise<Response> {
  const ip = clientIp(req);
  const limit = await checkRateLimit(ip, "ingest", INGEST_LIMIT, INGEST_WINDOW_SECONDS);
  if (!limit.allowed) {
    return Response.json(
      { error: `Rate limit exceeded: ${INGEST_LIMIT} ingestion jobs/day.` },
      { status: 429 },
    );
  }

  const form = await req.formData();
  const corpusId = (form.get("corpusId") as string | null) ?? "default";
  const files = form.getAll("files").filter((f): f is File => f instanceof File);
  if (files.length === 0) {
    return Response.json({ error: "No files uploaded (field name: 'files')" }, { status: 400 });
  }

  const totalBytes = files.reduce((s, f) => s + f.size, 0);
  if (totalBytes > MAX_CORPUS_BYTES) {
    return Response.json(
      { error: `Corpus too large: ${(totalBytes / 1024 / 1024).toFixed(1)}MB exceeds the 50MB limit.` },
      { status: 413 },
    );
  }

  return sseResponse(async (send) => {
    const results = [];
    for (const file of files) {
      const buffer = Buffer.from(await file.arrayBuffer());
      const result = await ingestFile(file.name, buffer, corpusId, (progress) =>
        send("progress", progress),
      );
      results.push(result);
    }
    send("done", {
      documents: results.map((r) => ({
        document_id: r.documentId,
        filename: r.filename,
        num_chunks: r.numChunks,
        skipped: r.skipped,
      })),
    });
  });
}
