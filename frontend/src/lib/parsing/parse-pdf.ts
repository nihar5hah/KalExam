import pdfParse from "pdf-parse";

export async function parsePdf(buffer: Buffer): Promise<string> {
  // PDF.js expects typed-array slice semantics. Buffer.slice shares mutable bytes.
  const parsed = await pdfParse(new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength));
  return parsed.text?.trim() ?? "";
}
