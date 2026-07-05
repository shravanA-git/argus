export interface ArgusEnv {
  databaseUrl: string | undefined;
  anthropicApiKey: string | undefined;
  hfApiKey: string | undefined;
  mock: boolean;
}

export function getEnv(): ArgusEnv {
  return {
    databaseUrl: process.env.DATABASE_URL,
    anthropicApiKey: process.env.ANTHROPIC_API_KEY,
    hfApiKey: process.env.HF_API_KEY,
    mock: process.env.ARGUS_MOCK === "1",
  };
}

export function requireDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL is not set — run migrations and configure Neon first.");
  }
  return url;
}
