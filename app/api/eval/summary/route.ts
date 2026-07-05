import { q } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface DailyRow {
  day: string;
  faithfulness: string | null;
  context_precision: string | null;
  answer_relevancy: string | null;
  n: string;
}

interface LatencyRow {
  p95: string | null;
  avg: string | null;
}

/** Rolling eval metrics for the last 7 days, plus per-day series for the chart. */
export async function GET(): Promise<Response> {
  const [daily, totals, latency] = await Promise.all([
    q<DailyRow>(
      `SELECT date_trunc('day', created_at)::date::text AS day,
              avg(faithfulness)::text AS faithfulness,
              avg(context_precision)::text AS context_precision,
              avg(answer_relevancy)::text AS answer_relevancy,
              count(*)::text AS n
       FROM eval_logs
       WHERE created_at > now() - interval '7 days'
       GROUP BY 1 ORDER BY 1`,
    ),
    q<{ faithfulness: string | null; context_precision: string | null; answer_relevancy: string | null; n: string }>(
      `SELECT avg(faithfulness)::text AS faithfulness,
              avg(context_precision)::text AS context_precision,
              avg(answer_relevancy)::text AS answer_relevancy,
              count(*)::text AS n
       FROM eval_logs
       WHERE created_at > now() - interval '7 days'`,
    ),
    q<LatencyRow>(
      `SELECT percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms)::text AS p95,
              avg(latency_ms)::text AS avg
       FROM queries
       WHERE created_at > now() - interval '7 days' AND latency_ms IS NOT NULL`,
    ),
  ]);

  const total = totals[0];
  const lat = latency[0];
  const toNum = (v: string | null | undefined): number | null =>
    v === null || v === undefined ? null : Number(v);

  return Response.json({
    window_days: 7,
    rolling: {
      faithfulness: toNum(total?.faithfulness),
      context_precision: toNum(total?.context_precision),
      answer_relevancy: toNum(total?.answer_relevancy),
      eval_count: Number(total?.n ?? 0),
    },
    latency: {
      p95_ms: toNum(lat?.p95),
      avg_ms: toNum(lat?.avg),
    },
    daily: daily.map((d) => ({
      day: d.day,
      faithfulness: toNum(d.faithfulness),
      context_precision: toNum(d.context_precision),
      answer_relevancy: toNum(d.answer_relevancy),
      eval_count: Number(d.n),
    })),
  });
}
