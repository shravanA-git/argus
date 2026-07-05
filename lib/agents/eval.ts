// EvalAgent — runs asynchronously after every answered query. Computes RAGAS
// faithfulness + context_precision (+ answer_relevancy) with claude-fable-5
// as judge, writes eval_logs, and flags when rolling 7-day faithfulness
// drops below 0.85.

import { q } from "@/lib/db";
import { newId } from "@/lib/hash";
import {
  scoreAnswerRelevancy,
  scoreContextPrecision,
  scoreFaithfulness,
} from "@/lib/eval/ragas";
import type { EvalScores } from "@/lib/types";

export const FAITHFULNESS_ALERT_THRESHOLD = 0.85;

export async function runEval(
  queryId: string,
  question: string,
  answer: string,
  contexts: string[],
): Promise<EvalScores> {
  const [faithfulness, contextPrecision, answerRelevancy] = await Promise.all([
    scoreFaithfulness(question, answer, contexts).catch((err: unknown) => {
      console.error("[eval] faithfulness failed:", err);
      return null;
    }),
    scoreContextPrecision(question, contexts).catch((err: unknown) => {
      console.error("[eval] context_precision failed:", err);
      return null;
    }),
    scoreAnswerRelevancy(question, answer).catch((err: unknown) => {
      console.error("[eval] answer_relevancy failed:", err);
      return null;
    }),
  ]);

  const scores: EvalScores = {
    faithfulness,
    context_precision: contextPrecision,
    answer_relevancy: answerRelevancy,
  };

  await q(
    `INSERT INTO eval_logs (id, query_id, faithfulness, context_precision, answer_relevancy)
     VALUES ($1, $2, $3, $4, $5)`,
    [newId("evl"), queryId, faithfulness, contextPrecision, answerRelevancy],
  );

  const rolling = await rollingFaithfulness(7);
  if (rolling !== null && rolling < FAITHFULNESS_ALERT_THRESHOLD) {
    // Alert channel: structured log line — pluggable into Vercel log drains,
    // Slack webhooks, etc. without touching the eval path.
    console.warn(
      `[ALERT] rolling 7-day faithfulness ${rolling.toFixed(3)} < ${FAITHFULNESS_ALERT_THRESHOLD}`,
    );
  }

  return scores;
}

export async function rollingFaithfulness(days: number): Promise<number | null> {
  const rows = await q<{ avg: string | null }>(
    "SELECT avg(faithfulness)::text AS avg FROM eval_logs WHERE created_at > now() - ($1 || ' days')::interval AND faithfulness IS NOT NULL",
    [String(days)],
  );
  const avg = rows[0]?.avg;
  return avg === null || avg === undefined ? null : Number(avg);
}
