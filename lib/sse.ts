export type SSESender = (event: string, data: unknown) => void;

/**
 * Build a text/event-stream Response. The handler receives a `send` function;
 * when it resolves (or throws), the stream is closed. Errors are surfaced to
 * the client as an `error` event rather than a dropped connection.
 */
export function sseResponse(handler: (send: SSESender) => Promise<void>): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send: SSESender = (event, data) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          closed = true;
        }
      };
      handler(send)
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : "internal error";
          send("error", { message });
        })
        .finally(() => {
          closed = true;
          try {
            controller.close();
          } catch {
            // already closed by the client
          }
        });
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
