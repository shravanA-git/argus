import { waitUntil } from "@vercel/functions";
import { runRetrievalPipeline } from "@/lib/agents/pipeline";
import { synthesize } from "@/lib/agents/synthesis";
import { runEval } from "@/lib/agents/eval";
import { q } from "@/lib/db";
import { newId } from "@/lib/hash";
import { checkRateLimit, clientIp } from "@/lib/rate-limit";
import { sseResponse } from "@/lib/sse";

export const runtime = "nodejs";
export const maxDuration = 60;

const QUERY_LIMIT = 10; // queries per IP per hour
const QUERY_WINDOW_SECONDS = 3600;

interface QueryBody {
  question?: string;
  corpusId?: string;
}

export async function POST(req: Request): Promise<Response> {
  const ip = clientIp(req);
  const limit = await checkRateLimit(ip, "query", QUERY_LIMIT, QUERY_WINDOW_SECONDS);
  if (!limit.allowed) {
    return Response.json(
      { error: `Rate limit exceeded: ${QUERY_LIMIT} queries/hour. Try again later.` },
      { status: 429 },
    );
  }

  let body: QueryBody;
  try {
    body = (await req.json()) as QueryBody;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const question = body.question?.trim();
  if (!question) {
    return Response.json({ error: "Missing 'question'" }, { status: 400 });
  }
  const corpusId = body.corpusId ?? "default";

  return sseResponse(async (send) => {
    const t0 = Date.now();

    // Phase 1+2: route → hybrid retrieve → rerank (LCEL pipeline).
    const retrieval = await runRetrievalPipeline(question, corpusId);
    send("meta", {
      intent: retrieval.intent,
      chunks_retrieved: retrieval.chunks.length,
      table_answers: retrieval.tableAnswers.length,
    });

    if (retrieval.chunks.length === 0) {
      send("token", { text: "No documents have been ingested for this corpus yet — upload a corpus on the home page first." });
      send("done", { query_id: null, latency_ms: Date.now() - t0 });
      return;
    }

    // Phase 2: stream the synthesized answer.
    const output = await synthesize(retrieval, (text) => send("token", { text }));

    if (output.refused) {
      send("error", { message: "The model declined to answer this request." });
      return;
    }

    const latencyMs = Date.now() - t0;
    const queryId = newId("qry");
    await q(
      "INSERT INTO queries (id, question, answer, citations, intent, latency_ms) VALUES ($1, $2, $3, $4, $5, $6)",
      [queryId, question, output.answer, JSON.stringify(output.citations), retrieval.intent, latencyMs],
    );

    send("citations", { citations: output.citations });
    send("done", { query_id: queryId, latency_ms: latencyMs });

    // Phase 4: eval runs after the stream — never blocks the answer.
    const contexts = retrieval.chunks.map((c) => c.text);
    const evalPromise = runEval(queryId, question, output.answer, contexts).catch(
      (err: unknown) => {
        console.error("[eval] async eval failed:", err);
      },
    );
    try {
      waitUntil(evalPromise); // Vercel: keeps the function alive past the stream
    } catch {
      // local dev has no Vercel request context — the floating promise suffices
    }
  });
}
