import { neon } from "@neondatabase/serverless";
import { requireDatabaseUrl } from "@/lib/env";

type NeonQueryFn = ReturnType<typeof neon>;

let cached: NeonQueryFn | null = null;

function getSql(): NeonQueryFn {
  if (!cached) {
    cached = neon(requireDatabaseUrl());
  }
  return cached;
}

/** Run a parameterized query and return typed rows. */
export async function q<T>(text: string, params: unknown[] = []): Promise<T[]> {
  const sql = getSql();
  const rows = await sql.query(text, params);
  return rows as unknown as T[];
}

/** Serialize a number[] into pgvector literal form for a $n::vector parameter. */
export function toVectorLiteral(embedding: number[]): string {
  return `[${embedding.join(",")}]`;
}

export function dbConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL);
}
