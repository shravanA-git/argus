// Go-live doctor: verifies each external dependency with a real call.
// Usage: npm run check

import { loadEnv } from "./load-env";

loadEnv();

import { neon } from "@neondatabase/serverless";
import { embedTexts, EMBEDDING_DIM } from "../lib/hf";
import { describeProvider, jsonLLM, streamLLM } from "../lib/llm";

type CheckResult = { name: string; ok: boolean; detail: string };

async function checkDatabase(): Promise<CheckResult> {
  const url = process.env.DATABASE_URL;
  if (!url) return { name: "Database", ok: false, detail: "DATABASE_URL not set" };
  try {
    const sql = neon(url);
    const rows = (await sql.query(
      "SELECT count(*)::text AS n FROM information_schema.tables WHERE table_name IN ('chunks','queries','eval_logs')",
    )) as Array<{ n: string }>;
    const n = Number(rows[0]?.n ?? 0);
    return n === 3
      ? { name: "Database", ok: true, detail: "connected, schema migrated" }
      : { name: "Database", ok: false, detail: `connected but only ${n}/3 core tables exist — run npm run db:migrate` };
  } catch (err) {
    return { name: "Database", ok: false, detail: err instanceof Error ? err.message : "connection failed" };
  }
}

async function checkEmbeddings(): Promise<CheckResult> {
  if (!process.env.HF_API_KEY) return { name: "HF embeddings", ok: false, detail: "HF_API_KEY not set" };
  try {
    const [vec] = await embedTexts(["argus connectivity check"]);
    return vec && vec.length === EMBEDDING_DIM
      ? { name: "HF embeddings", ok: true, detail: `bge-large returned ${vec.length}-dim vector` }
      : { name: "HF embeddings", ok: false, detail: `unexpected vector shape (${vec?.length ?? 0})` };
  } catch (err) {
    return { name: "HF embeddings", ok: false, detail: err instanceof Error ? err.message : "call failed" };
  }
}

async function checkLLM(): Promise<CheckResult> {
  try {
    const provider = describeProvider();
    let streamed = "";
    const { text } = await streamLLM({
      system: "Reply with exactly the word: ready",
      user: "Status check.",
      maxTokens: 16,
      onToken: (t) => {
        streamed += t;
      },
    });
    const json = await jsonLLM<{ ok: boolean }>(
      'Return {"ok": true}',
      { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false },
    );
    const ok = text.toLowerCase().includes("ready") && streamed.length > 0 && json?.ok === true;
    return {
      name: "LLM",
      ok,
      detail: `${provider} — stream: "${text.trim().slice(0, 40)}", json mode: ${json?.ok === true ? "ok" : "failed"}`,
    };
  } catch (err) {
    return { name: "LLM", ok: false, detail: err instanceof Error ? err.message : "call failed" };
  }
}

async function main(): Promise<void> {
  const results = await Promise.all([checkDatabase(), checkEmbeddings(), checkLLM()]);
  let allOk = true;
  for (const r of results) {
    console.log(`${r.ok ? "✓" : "✗"} ${r.name.padEnd(16)} ${r.detail}`);
    if (!r.ok) allOk = false;
  }
  console.log(allOk ? "\nAll systems go." : "\nFix the ✗ items above before going live.");
  process.exit(allOk ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
