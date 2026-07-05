declare module "pdf-parse/lib/pdf-parse.js" {
  interface PDFInfo {
    [key: string]: unknown;
  }
  interface PDFParseResult {
    numpages: number;
    numrender: number;
    info: PDFInfo;
    metadata: unknown;
    text: string;
    version: string;
  }
  function pdfParse(dataBuffer: Buffer, options?: Record<string, unknown>): Promise<PDFParseResult>;
  export default pdfParse;
}
