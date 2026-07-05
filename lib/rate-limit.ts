import { dbConfigured, q } from "@/lib/db";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  limit: number;
}

/**
 * Postgres-backed sliding-window rate limiter (survives serverless instance
 * churn, unlike in-memory counters). Fails open if the DB is unreachable —
 * better to serve a query than to hard-fail on limiter infrastructure.
 */
export async function checkRateLimit(
  key: string,
  action: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  if (!dbConfigured()) return { allowed: true, remaining: limit, limit };
  try {
    const rows = await q<{ count: string }>(
      "SELECT count(*)::text AS count FROM rate_limits WHERE key = $1 AND action = $2 AND created_at > now() - ($3 || ' seconds')::interval",
      [key, action, String(windowSeconds)],
    );
    const used = Number(rows[0]?.count ?? 0);
    if (used >= limit) return { allowed: false, remaining: 0, limit };
    await q("INSERT INTO rate_limits (key, action) VALUES ($1, $2)", [key, action]);
    return { allowed: true, remaining: limit - used - 1, limit };
  } catch (err) {
    console.error("[rate-limit] check failed, failing open:", err);
    return { allowed: true, remaining: limit, limit };
  }
}

export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  return fwd ? (fwd.split(",")[0] ?? "unknown").trim() : "unknown";
}
