"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { readSSE } from "@/lib/client-sse";

interface ProgressEvent {
  filename: string;
  stage: string;
  detail?: string;
  chunksDone?: number;
  chunksTotal?: number;
}

export default function UploadDropzone() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [lines, setLines] = useState<string[]>([]);

  async function upload(files: FileList | File[]) {
    const fileArr = [...files];
    if (fileArr.length === 0) return;
    setUploading(true);
    setLines([`Uploading ${fileArr.length} file(s)…`]);
    const form = new FormData();
    for (const f of fileArr) form.append("files", f);
    try {
      const res = await fetch("/api/ingest", { method: "POST", body: form });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        setLines((prev) => [...prev, `✗ ${err.error ?? res.statusText}`]);
        return;
      }
      for await (const { event, data } of readSSE(res)) {
        if (event === "progress") {
          const p = data as ProgressEvent;
          const pct =
            p.chunksTotal && p.chunksTotal > 0
              ? ` ${Math.round(((p.chunksDone ?? 0) / p.chunksTotal) * 100)}%`
              : "";
          setLines((prev) => [
            ...prev.slice(0, 30),
            `${p.filename}: ${p.stage}${pct}${p.detail ? ` (${p.detail})` : ""}`,
          ]);
        } else if (event === "done") {
          setLines((prev) => [...prev, "✓ Ingestion complete"]);
          router.refresh();
        } else if (event === "error") {
          const err = data as { message?: string };
          setLines((prev) => [...prev, `✗ ${err.message ?? "ingestion failed"}`]);
        }
      }
    } catch (err) {
      setLines((prev) => [...prev, `✗ ${err instanceof Error ? err.message : "upload failed"}`]);
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="panel">
      <div
        className={`dropzone${dragActive ? " active" : ""}`}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          void upload(e.dataTransfer.files);
        }}
      >
        {uploading ? "Ingesting…" : "Drop PDFs / text files here, or click to browse (max 50MB)"}
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".pdf,.txt,.md,.text"
          style={{ display: "none" }}
          onChange={(e) => {
            if (e.target.files) void upload(e.target.files);
          }}
        />
      </div>
      {lines.length > 0 && (
        <div style={{ marginTop: 12 }}>
          {lines.map((line, i) => (
            <div key={i} className="progress-line">
              {line}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
