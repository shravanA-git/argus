// Chunking: ~512 tokens per chunk with 64-token overlap. Token counts are
// approximated at 4 chars/token (bge + Claude both tokenize near this rate
// for English prose), so chunks target ~2048 chars with ~256-char overlap.

const CHUNK_TOKENS = 512;
const OVERLAP_TOKENS = 64;
const CHARS_PER_TOKEN = 4;
const CHUNK_CHARS = CHUNK_TOKENS * CHARS_PER_TOKEN;
const OVERLAP_CHARS = OVERLAP_TOKENS * CHARS_PER_TOKEN;

export interface RawChunk {
  text: string;
  chunk_idx: number;
  page_num: number | null;
  is_table: boolean;
}

/** A block of ≥3 consecutive lines with ≥2 delimiters each is treated as a table. */
export function detectTableBlocks(text: string): Array<{ start: number; end: number }> {
  const lines = text.split("\n");
  const blocks: Array<{ start: number; end: number }> = [];
  let runStart = -1;
  const isTableLine = (l: string): boolean =>
    (l.match(/\|/g) ?? []).length >= 2 || (l.match(/\t/g) ?? []).length >= 2;
  for (let i = 0; i <= lines.length; i++) {
    const line = lines[i];
    if (line !== undefined && isTableLine(line)) {
      if (runStart === -1) runStart = i;
    } else {
      if (runStart !== -1 && i - runStart >= 3) blocks.push({ start: runStart, end: i });
      runStart = -1;
    }
  }
  return blocks;
}

function splitProse(text: string): string[] {
  const out: string[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    let end = Math.min(cursor + CHUNK_CHARS, text.length);
    if (end < text.length) {
      // Prefer to break on a sentence boundary within the last 20% of the window.
      const window = text.slice(cursor, end);
      const lastBreak = Math.max(
        window.lastIndexOf(". "),
        window.lastIndexOf(".\n"),
        window.lastIndexOf("\n\n"),
      );
      if (lastBreak > CHUNK_CHARS * 0.5) end = cursor + lastBreak + 1;
    }
    const piece = text.slice(cursor, end).trim();
    if (piece.length > 0) out.push(piece);
    if (end >= text.length) break;
    cursor = Math.max(end - OVERLAP_CHARS, cursor + 1);
  }
  return out;
}

export interface PageText {
  page_num: number | null;
  text: string;
}

/**
 * Chunk a document. Table blocks become standalone chunks (never split), so
 * TAPAS gets an intact table at query time; prose is windowed with overlap.
 */
export function chunkDocument(pages: PageText[]): RawChunk[] {
  const chunks: RawChunk[] = [];
  let idx = 0;
  for (const page of pages) {
    const lines = page.text.split("\n");
    const tableBlocks = detectTableBlocks(page.text);
    let lineCursor = 0;
    const proseSegments: Array<{ text: string }> = [];
    const emitProse = (from: number, to: number): void => {
      const seg = lines.slice(from, to).join("\n").trim();
      if (seg.length > 0) proseSegments.push({ text: seg });
    };
    for (const block of tableBlocks) {
      emitProse(lineCursor, block.start);
      const tableText = lines.slice(block.start, block.end).join("\n").trim();
      if (tableText.length > 0) {
        chunks.push({ text: tableText, chunk_idx: idx++, page_num: page.page_num, is_table: true });
      }
      lineCursor = block.end;
    }
    emitProse(lineCursor, lines.length);
    for (const seg of proseSegments) {
      for (const piece of splitProse(seg.text)) {
        chunks.push({ text: piece, chunk_idx: idx++, page_num: page.page_num, is_table: false });
      }
    }
  }
  return chunks;
}
