import { dbConfigured, q } from "@/lib/db";
import { FAITHFULNESS_ALERT_THRESHOLD } from "@/lib/agents/eval";
import EvalChart, { type DailyMetric } from "@/components/EvalChart";

export const dynamic = "force-dynamic";

interface Summary {
  rolling: {
    faithfulness: number | null;
    context_precision: number | null;
    answer_relevancy: number | null;
    eval_count: number;
  };
  latency: { p95_ms: number | null };
  daily: DailyMetric[];
  drift: { drifted: boolean; metric: string }[];
}

async function loadSummary(): Promise<Summary | null> {
  if (!dbConfigured()) return null;
  try {
    const toNum = (v: string | null | undefined): number | null =>
      v === null || v === undefined ? null : Number(v);

    const [totals, daily, latency, baselines] = await Promise.all([
      q<{ f: string | null; cp: string | null; ar: string | null; n: string }>(
        `SELECT avg(faithfulness)::text AS f, avg(context_precision)::text AS cp,
                avg(answer_relevancy)::text AS ar, count(*)::text AS n
         FROM eval_logs WHERE created_at > now() - interval '7 days'`,
      ),
      q<{ day: string; f: string | null; cp: string | null; ar: string | null; n: string }>(
        `SELECT date_trunc('day', created_at)::date::text AS day,
                avg(faithfulness)::text AS f, avg(context_precision)::text AS cp,
                avg(answer_relevancy)::text AS ar, count(*)::text AS n
         FROM eval_logs WHERE created_at > now() - interval '7 days'
         GROUP BY 1 ORDER BY 1`,
      ),
      q<{ p95: string | null }>(
        `SELECT percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms)::text AS p95
         FROM queries WHERE created_at > now() - interval '7 days' AND latency_ms IS NOT NULL`,
      ),
      q<{ f: string | null; cp: string | null; ar: string | null; n: string }>(
        `SELECT avg(faithfulness)::text AS f, avg(context_precision)::text AS cp,
                avg(answer_relevancy)::text AS ar, count(*)::text AS n
         FROM eval_logs WHERE created_at <= now() - interval '7 days'`,
      ),
    ]);

    const total = totals[0];
    const baseline = baselines[0];
    const rolling = {
      faithfulness: toNum(total?.f),
      context_precision: toNum(total?.cp),
      answer_relevancy: toNum(total?.ar),
      eval_count: Number(total?.n ?? 0),
    };

    const drift: Summary["drift"] = [];
    const pairs: Array<[string, number | null, number | null]> = [
      ["faithfulness", toNum(baseline?.f), rolling.faithfulness],
      ["context_precision", toNum(baseline?.cp), rolling.context_precision],
      ["answer_relevancy", toNum(baseline?.ar), rolling.answer_relevancy],
    ];
    for (const [metric, base, current] of pairs) {
      if (base !== null && current !== null && Number(baseline?.n ?? 0) >= 5 && current < base * 0.9) {
        drift.push({ drifted: true, metric });
      }
    }

    return {
      rolling,
      latency: { p95_ms: toNum(latency[0]?.p95) },
      daily: daily.map((d) => ({
        day: d.day,
        faithfulness: toNum(d.f),
        context_precision: toNum(d.cp),
        answer_relevancy: toNum(d.ar),
        eval_count: Number(d.n),
      })),
      drift,
    };
  } catch {
    return null;
  }
}

function fmt(v: number | null): string {
  return v === null ? "—" : v.toFixed(3);
}

export default async function DashboardPage() {
  const summary = await loadSummary();

  return (
    <>
      <h1>Eval Dashboard</h1>
      <p className="subtitle">
        RAGAS metrics computed by the LLM judge after every query (rolling 7-day window).
      </p>

      {summary === null ? (
        <div className="setup-note">
          Database not configured or unreachable. Set <code>DATABASE_URL</code> and run{" "}
          <code>npm run db:migrate</code>.
        </div>
      ) : (
        <>
          {summary.drift.length > 0 && (
            <div className="banner alert">
              ⚠ Drift alert: {summary.drift.map((d) => d.metric).join(", ")} dropped &gt;10% vs
              baseline.
            </div>
          )}
          {summary.rolling.faithfulness !== null &&
            summary.rolling.faithfulness < FAITHFULNESS_ALERT_THRESHOLD && (
              <div className="banner alert">
                ⚠ Rolling 7-day faithfulness {summary.rolling.faithfulness.toFixed(3)} is below the{" "}
                {FAITHFULNESS_ALERT_THRESHOLD} alert threshold.
              </div>
            )}
          {summary.drift.length === 0 &&
            (summary.rolling.faithfulness === null ||
              summary.rolling.faithfulness >= FAITHFULNESS_ALERT_THRESHOLD) && (
              <div className="banner ok">✓ No quality drift detected.</div>
            )}

          <div className="stat-grid">
            <div className="stat">
              <div className="label">Faithfulness (7d)</div>
              <div className="value">{fmt(summary.rolling.faithfulness)}</div>
            </div>
            <div className="stat">
              <div className="label">Context precision (7d)</div>
              <div className="value">{fmt(summary.rolling.context_precision)}</div>
            </div>
            <div className="stat">
              <div className="label">Answer relevancy (7d)</div>
              <div className="value">{fmt(summary.rolling.answer_relevancy)}</div>
            </div>
            <div className="stat">
              <div className="label">Evals run (7d)</div>
              <div className="value">{summary.rolling.eval_count}</div>
            </div>
            <div className="stat">
              <div className="label">P95 latency (7d)</div>
              <div className="value">
                {summary.latency.p95_ms !== null ? `${Math.round(summary.latency.p95_ms)}ms` : "—"}
              </div>
            </div>
          </div>

          <div className="panel">
            {summary.daily.length > 0 ? (
              <EvalChart daily={summary.daily} />
            ) : (
              <p style={{ color: "var(--muted)" }}>
                No eval data yet — ask a few questions on the Ask page and scores will appear here.
              </p>
            )}
          </div>
        </>
      )}
    </>
  );
}
