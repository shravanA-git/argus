"use client";

import { Fragment, useEffect, useState } from "react";
import { CITATION_MARKER_SOURCE } from "@/lib/citation-marker";
import { readSSE } from "@/lib/client-sse";

interface CitationInfo {
  chunk_id: string;
  filename: string;
  page_num: number | null;
  snippet: string;
}

interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  citations: CitationInfo[];
  intent?: string;
  latencyMs?: number;
  error?: string;
}

/** Render answer text with [DOC:chunk_id] markers as citation pills. */
function AnswerText({ text, citations }: { text: string; citations: CitationInfo[] }) {
  // split() with a capture group interleaves the chunk ids; wrap the whole
  // marker in an outer group so the full marker text lands in `parts` instead.
  const parts = text.split(new RegExp(`(${CITATION_MARKER_SOURCE.replace("(chk_", "(?:chk_")})`, "g"));
  let pillCount = 0;
  return (
    <>
      {parts.map((part, i) => {
        const match = part.match(new RegExp(`^${CITATION_MARKER_SOURCE}$`));
        if (match) {
          pillCount += 1;
          const cite = citations.find((c) => c.chunk_id === match[1]);
          return (
            <span key={i} className="citation-pill" title={cite ? `${cite.filename}${cite.page_num ? ` p.${cite.page_num}` : ""}: ${cite.snippet}` : match[1]}>
              {cite ? `${cite.filename}${cite.page_num ? `:${cite.page_num}` : ""}` : `#${pillCount}`}
            </span>
          );
        }
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </>
  );
}

export default function Chat() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [lastLatency, setLastLatency] = useState<number | null>(null);
  const [p95, setP95] = useState<number | null>(null);

  useEffect(() => {
    void fetch("/api/eval/summary")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { latency?: { p95_ms?: number | null } } | null) => {
        if (data?.latency?.p95_ms != null) setP95(Math.round(data.latency.p95_ms));
      })
      .catch(() => undefined);
  }, [lastLatency]);

  async function ask(question: string) {
    setBusy(true);
    setMessages((prev) => [
      ...prev,
      { role: "user", text: question, citations: [] },
      { role: "assistant", text: "", citations: [] },
    ]);

    const patchAssistant = (patch: Partial<ChatMessage> | ((m: ChatMessage) => Partial<ChatMessage>)) => {
      setMessages((prev) => {
        const next = [...prev];
        const last = next[next.length - 1];
        if (last && last.role === "assistant") {
          const resolved = typeof patch === "function" ? patch(last) : patch;
          next[next.length - 1] = { ...last, ...resolved };
        }
        return next;
      });
    };

    try {
      const res = await fetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        patchAssistant({ error: err.error ?? res.statusText });
        return;
      }
      for await (const { event, data } of readSSE(res)) {
        if (event === "token") {
          const d = data as { text: string };
          patchAssistant((m) => ({ text: m.text + d.text }));
        } else if (event === "meta") {
          const d = data as { intent?: string };
          patchAssistant({ intent: d.intent });
        } else if (event === "citations") {
          const d = data as { citations: CitationInfo[] };
          patchAssistant({ citations: d.citations });
        } else if (event === "done") {
          const d = data as { latency_ms?: number };
          if (d.latency_ms != null) {
            patchAssistant({ latencyMs: d.latency_ms });
            setLastLatency(d.latency_ms);
          }
        } else if (event === "error") {
          const d = data as { message?: string };
          patchAssistant({ error: d.message ?? "query failed" });
        }
      }
    } catch (err) {
      patchAssistant({ error: err instanceof Error ? err.message : "network error" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="chat-log">
        {messages.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            {m.role === "assistant" ? (
              <>
                {m.intent && (
                  <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 6 }}>
                    intent: {m.intent}
                  </div>
                )}
                {m.error ? (
                  <span style={{ color: "var(--red)" }}>{m.error}</span>
                ) : (
                  <AnswerText text={m.text} citations={m.citations} />
                )}
                {m.citations.length > 0 && (
                  <div className="citations-list">
                    {m.citations.map((c) => (
                      <div key={c.chunk_id}>
                        📄 {c.filename}
                        {c.page_num ? ` · p.${c.page_num}` : ""} — “{c.snippet.slice(0, 120)}…”
                      </div>
                    ))}
                  </div>
                )}
                {m.latencyMs != null && (
                  <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 6 }}>
                    {m.latencyMs} ms end-to-end
                  </div>
                )}
              </>
            ) : (
              m.text
            )}
          </div>
        ))}
      </div>

      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          const question = input.trim();
          if (!question || busy) return;
          setInput("");
          void ask(question);
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask a multi-hop question about your corpus…"
          disabled={busy}
        />
        <button className="primary" type="submit" disabled={busy || input.trim().length === 0}>
          {busy ? "Thinking…" : "Ask"}
        </button>
      </form>

      <footer className="latency-footer">
        <span>last query: {lastLatency != null ? `${lastLatency} ms` : "—"}</span>
        <span>P95 (7d): {p95 != null ? `${p95} ms` : "—"}</span>
        <span>target: P95 &lt; 3000 ms</span>
      </footer>
    </>
  );
}
