import { q } from "@/lib/db";
import { FAITHFULNESS_ALERT_THRESHOLD } from "@/lib/agents/eval";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DRIFT_DROP_FRACTION = 0.1; // flag if quality dropped >10% from baseline

interface AvgRow {
  avg: string | null;
  n: string;
}

async function windowAvg(metric: string, where: string): Promise<{ avg: number | null; n: number }> {
  const rows = await q<AvgRow>(
    `SELECT avg(${metric})::text AS avg, count(${metric})::text AS n FROM eval_logs WHERE ${where}`,
  );
  const row = rows[0];
  return {
    avg: row?.avg === null || row?.avg === undefined ? null : Number(row.avg),
    n: Number(row?.n ?? 0),
  };
}

/**
 * Drift detection: compare the rolling 7-day window against the baseline
 * (everything older than 7 days). Flags any metric that dropped >10%.
 */
export async function GET(): Promise<Response> {
  const metrics = ["faithfulness", "context_precision", "answer_relevancy"] as const;
  const report: Record<string, { baseline: number | null; current: number | null; drifted: boolean }> = {};
  let anyDrift = false;

  for (const metric of metrics) {
    const baseline = await windowAvg(metric, "created_at <= now() - interval '7 days'");
    const current = await windowAvg(metric, "created_at > now() - interval '7 days'");
    const drifted =
      baseline.avg !== null &&
      current.avg !== null &&
      baseline.n >= 5 &&
      current.avg < baseline.avg * (1 - DRIFT_DROP_FRACTION);
    if (drifted) anyDrift = true;
    report[metric] = { baseline: baseline.avg, current: current.avg, drifted };
  }

  const faithfulnessCurrent = report["faithfulness"]?.current ?? null;
  const belowThreshold =
    faithfulnessCurrent !== null && faithfulnessCurrent < FAITHFULNESS_ALERT_THRESHOLD;

  return Response.json({
    drift_detected: anyDrift,
    faithfulness_below_threshold: belowThreshold,
    threshold: FAITHFULNESS_ALERT_THRESHOLD,
    drop_fraction: DRIFT_DROP_FRACTION,
    metrics: report,
  });
}
