// LLM provider abstraction for synthesis + judge.
//
//   ANTHROPIC_API_KEY set → claude-fable-5 (server-side Opus 4.8 fallback)
//   GROQ_API_KEY set      → Groq free tier via the OpenAI-compatible endpoint
//   LLM_BASE_URL/LLM_API_KEY → any other OpenAI-compatible provider
//
// Model override for non-Anthropic providers: LLM_MODEL.

import { FALLBACK_BETA, FALLBACK_MODEL, MODEL, getAnthropic } from "@/lib/anthropic";

export type LLMProvider = "anthropic" | "openai-compat";

interface CompatConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

const GROQ_BASE_URL = "https://api.groq.com/openai/v1";
// llama-3.3-70b-versatile was retired by Groq; gpt-oss-120b is its strongest
// remaining general model on the free tier.
const GROQ_DEFAULT_MODEL = "openai/gpt-oss-120b";

/** gpt-oss spends max_tokens on hidden reasoning first; keep it short so the
 *  answer itself is not starved. Other models reject the parameter. */
function reasoningParams(model: string): { reasoning_effort?: "low" } {
  return model.startsWith("openai/gpt-oss") ? { reasoning_effort: "low" } : {};
}

export function getProvider(): LLMProvider {
  if (process.env.ANTHROPIC_API_KEY) return "anthropic";
  if (process.env.GROQ_API_KEY || (process.env.LLM_BASE_URL && process.env.LLM_API_KEY)) {
    return "openai-compat";
  }
  throw new Error(
    "No LLM configured — set ANTHROPIC_API_KEY, GROQ_API_KEY, or LLM_BASE_URL + LLM_API_KEY.",
  );
}

export function describeProvider(): string {
  if (process.env.ANTHROPIC_API_KEY) return `anthropic:${MODEL}`;
  const cfg = compatConfig();
  return `${cfg.baseUrl.includes("groq") ? "groq" : "openai-compat"}:${cfg.model}`;
}

function compatConfig(): CompatConfig {
  if (process.env.LLM_BASE_URL && process.env.LLM_API_KEY) {
    return {
      baseUrl: process.env.LLM_BASE_URL,
      apiKey: process.env.LLM_API_KEY,
      model: process.env.LLM_MODEL ?? GROQ_DEFAULT_MODEL,
    };
  }
  const groqKey = process.env.GROQ_API_KEY;
  if (!groqKey) throw new Error("GROQ_API_KEY is not set");
  return {
    baseUrl: GROQ_BASE_URL,
    apiKey: groqKey,
    model: process.env.LLM_MODEL ?? GROQ_DEFAULT_MODEL,
  };
}

// ---------- OpenAI-compatible wire types ----------

interface ChatDelta {
  content?: string | null;
}

interface ChatChunkChoice {
  delta?: ChatDelta;
  finish_reason?: string | null;
}

interface ChatCompletionChunk {
  choices?: ChatChunkChoice[];
}

interface ChatChoice {
  message?: { content?: string | null };
  finish_reason?: string | null;
}

interface ChatCompletionResponse {
  choices?: ChatChoice[];
  error?: { message?: string };
}

// ---------- Rate-limit-aware fetch (free tiers 429 under burst load) ----------

const MAX_RETRIES = 2;
const MAX_RETRY_DELAY_MS = 20_000;

async function fetchWithRetry(url: string, init: RequestInit): Promise<Response> {
  let attempt = 0;
  while (true) {
    const res = await fetch(url, init);
    if (res.status !== 429 || attempt >= MAX_RETRIES) return res;
    attempt += 1;
    const header = res.headers.get("retry-after");
    let delayMs = header ? Number(header) * 1000 : NaN;
    if (!Number.isFinite(delayMs)) {
      // Groq puts "Please try again in 3.98s" in the error body.
      const body = await res.text().catch(() => "");
      const match = body.match(/try again in ([\d.]+)s/);
      delayMs = match?.[1] ? Number(match[1]) * 1000 + 250 : 5000;
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(delayMs, MAX_RETRY_DELAY_MS)));
  }
}

// ---------- Streaming completion ----------

export interface StreamLLMOptions {
  system: string;
  user: string;
  maxTokens: number;
  onToken: (text: string) => void;
}

export interface StreamLLMResult {
  text: string;
  refused: boolean;
}

async function streamAnthropic(opts: StreamLLMOptions): Promise<StreamLLMResult> {
  const client = getAnthropic();
  const stream = client.beta.messages.stream({
    model: MODEL,
    max_tokens: opts.maxTokens,
    betas: [FALLBACK_BETA],
    fallbacks: [{ model: FALLBACK_MODEL }],
    system: opts.system,
    messages: [{ role: "user", content: opts.user }],
  });
  stream.on("text", (delta) => opts.onToken(delta));
  const final = await stream.finalMessage();
  if (final.stop_reason === "refusal") return { text: "", refused: true };
  const text = final.content
    .filter((block): block is Extract<typeof block, { type: "text" }> => block.type === "text")
    .map((block) => block.text)
    .join("");
  return { text, refused: false };
}

async function streamCompat(opts: StreamLLMOptions): Promise<StreamLLMResult> {
  const cfg = compatConfig();
  const res = await fetchWithRetry(`${cfg.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: cfg.model,
      max_tokens: opts.maxTokens,
      ...reasoningParams(cfg.model),
      stream: true,
      messages: [
        { role: "system", content: opts.system },
        { role: "user", content: opts.user },
      ],
    }),
  });
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => "");
    throw new Error(`LLM request failed (${res.status}): ${detail.slice(0, 300)}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let refused = false;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf("\n");
      if (!line.startsWith("data: ")) continue;
      const payload = line.slice(6);
      if (payload === "[DONE]") continue;
      try {
        const chunk = JSON.parse(payload) as ChatCompletionChunk;
        const choice = chunk.choices?.[0];
        const delta = choice?.delta?.content;
        if (delta) {
          text += delta;
          opts.onToken(delta);
        }
        if (choice?.finish_reason === "content_filter") refused = true;
      } catch {
        // partial frame — ignored; complete frames re-parse on the next read
      }
    }
  }
  return { text, refused };
}

export async function streamLLM(opts: StreamLLMOptions): Promise<StreamLLMResult> {
  return getProvider() === "anthropic" ? streamAnthropic(opts) : streamCompat(opts);
}

// ---------- Structured JSON completion (judge calls) ----------

export interface JsonSchemaSpec {
  type: "object";
  properties: Record<string, unknown>;
  required: string[];
  additionalProperties: false;
  [key: string]: unknown;
}

function stripFences(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return match?.[1] ?? trimmed;
}

async function jsonAnthropic<T>(prompt: string, schema: JsonSchemaSpec): Promise<T | null> {
  const client = getAnthropic();
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 2048,
    betas: [FALLBACK_BETA],
    fallbacks: [{ model: FALLBACK_MODEL }],
    // Judge calls are high-volume and structured; medium effort is plenty.
    output_config: {
      effort: "medium",
      format: { type: "json_schema", schema },
    },
    messages: [{ role: "user", content: prompt }],
  });
  if (response.stop_reason === "refusal") return null;
  const text = response.content.find(
    (block): block is Extract<(typeof response.content)[number], { type: "text" }> =>
      block.type === "text",
  )?.text;
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

// Judge calls fire three at a time right after synthesis. Groq's free-tier
// tokens-per-minute limit is per model, so on Groq they run on gpt-oss-20b to
// avoid 429s against the synthesis model's budget. Override: LLM_JUDGE_MODEL.
function judgeModel(cfg: CompatConfig): string {
  if (process.env.LLM_JUDGE_MODEL) return process.env.LLM_JUDGE_MODEL;
  return cfg.baseUrl === GROQ_BASE_URL && !process.env.LLM_MODEL ? "openai/gpt-oss-20b" : cfg.model;
}

async function jsonCompat<T>(prompt: string, schema: JsonSchemaSpec): Promise<T | null> {
  const cfg = compatConfig();
  const model = judgeModel(cfg);
  const res = await fetchWithRetry(`${cfg.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      max_tokens: 2048,
      ...reasoningParams(model),
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: `Respond with a single JSON object matching this JSON Schema exactly — no prose, no markdown fences:\n${JSON.stringify(schema)}`,
        },
        { role: "user", content: prompt },
      ],
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`LLM judge request failed (${res.status}): ${detail.slice(0, 300)}`);
  }
  const json = (await res.json()) as ChatCompletionResponse;
  const text = json.choices?.[0]?.message?.content;
  if (!text) return null;
  try {
    return JSON.parse(stripFences(text)) as T;
  } catch {
    return null;
  }
}

export async function jsonLLM<T>(prompt: string, schema: JsonSchemaSpec): Promise<T | null> {
  return getProvider() === "anthropic" ? jsonAnthropic<T>(prompt, schema) : jsonCompat<T>(prompt, schema);
}
