// Apply migrations/*.sql to the Neon database over the HTTP driver.
// Usage: npm run db:migrate
import { readFileSync, readdirSync } from "fs";
import { join } from "path";
import { neon } from "@neondatabase/serverless";
import { loadEnv } from "./load-env";

loadEnv();

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is not set (put it in .env.local)");
    process.exit(1);
  }
  const sql = neon(url);
  const dir = join(process.cwd(), "migrations");
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    console.log(`Applying ${file}…`);
    const content = readFileSync(join(dir, file), "utf-8");
    // Migration files use only semicolon-terminated statements (no dollar
    // quoting), so a naive split is safe here.
    const statements = content
      .split(";")
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !s.split("\n").every((l) => l.trim().startsWith("--") || l.trim() === ""));
    for (const statement of statements) {
      await sql.query(statement);
    }
    console.log(`  ✓ ${statements.length} statements applied`);
  }
  console.log("Migration complete.");
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
