import { createHash } from "node:crypto";

import type { UploadedFile } from "@/lib/ai/types";
import { detectRepeatedTopics, extractSyllabusChapters } from "@/lib/parsing/exam-intelligence";
import { parseDocx } from "@/lib/parsing/parse-docx";
import { parsePdf } from "@/lib/parsing/parse-pdf";
import { parseLegacyPpt } from "@/lib/parsing/parse-ppt";
import { parsePptx } from "@/lib/parsing/parse-pptx";
import type { ParsedCorpus, ParsedFile, ParsedSourceChunk } from "@/lib/parsing/types";
import { splitIntoChunks } from "@/lib/parsing/chunker";
import { readLimited } from "@/lib/server/public-https";
import { MAX_FILE_BYTES } from "@/lib/server/strategy-request-validation";

const SUPPORTED_EXTENSIONS = new Set(["pdf", "docx", "ppt", "pptx"]);

export function sourceId(type: string, key: string): string {
  return `${type}-${createHash("sha256").update(key).digest("hex").slice(0, 24)}`;
}

function extensionFromFile(file: UploadedFile): string {
  return file.extension.toLowerCase().replace(".", "");
}

function toTextLimit(text: string, maxLength = 35_000): string {
  return text.length > maxLength ? `${text.slice(0, maxLength)}\n...[truncated]` : text;
}

function sanitizeExtractedText(input: string): string {
  return input
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, " ")
    .replace(/[�]/g, " ")
    .replace(/[|]{2,}/g, " ")
    .replace(/[_=~`^]{3,}/g, " ")
    .replace(/(\b\w{2,20}\b)(?:\s+\1){3,}/gi, "$1")
    .replace(/([a-zA-Z])\1{5,}/g, "$1")
    .replace(/[^\S\n]+/g, " ")
    .trim();
}

async function parseFileFromUrl(file: UploadedFile): Promise<{ text: string; warning?: string }> {
  const extension = extensionFromFile(file);
  if (!SUPPORTED_EXTENSIONS.has(extension)) {
    return { text: "", warning: `${file.name}: unsupported format (${extension})` };
  }

  try {
    const response = await fetch(file.url, { redirect: "error", signal: AbortSignal.timeout(30_000) });
    if (!response.ok) {
      return { text: "", warning: `${file.name}: failed to fetch file (HTTP ${response.status})` };
    }

    const buffer = await readLimited(response, MAX_FILE_BYTES);
    if (extension === "pdf") {
      return { text: await parsePdf(buffer) };
    }
    if (extension === "docx") {
      return { text: await parseDocx(buffer) };
    }
    if (extension === "pptx") {
      return { text: await parsePptx(buffer) };
    }

    const pptText = await parseLegacyPpt(buffer);
    return {
      text: pptText,
      warning: `${file.name}: legacy .ppt parsed with best-effort mode; convert to .pptx for better quality.`,
    };
  } catch {
    return { text: "", warning: `${file.name}: could not read file. Check the size and format, then retry.` };
  }
}

async function parseCollection(files: UploadedFile[]): Promise<ParsedFile[]> {
  const result: ParsedFile[] = [];
  // Bound simultaneous downloads and decompression while keeping upload order.
  for (let i = 0; i < files.length; i += 3) {
    const batch = await Promise.all(files.slice(i, i + 3).map(async (file) => {
      const parsed = await parseFileFromUrl(file);
      const text = sanitizeExtractedText(parsed.text);
      const warning = parsed.warning ?? (text ? undefined : `${file.name}: no selectable text found.`);
      return { file, text, warning };
    }));
    result.push(...batch);
  }
  return result;
}

export function extractYear(fileName: string): string | undefined {
  const match = fileName.match(/(19|20)\d{2}/);
  return match?.[0];
}

export function toSourceType(file: UploadedFile): ParsedSourceChunk["sourceType"] {
  if (file.category === "previousPapers") {
    return "Previous Paper";
  }

  const lower = file.name.toLowerCase();
  if (lower.includes("question bank")) {
    return "Question Bank";
  }
  if (file.category === "syllabus") {
    return "Syllabus Derived";
  }

  return "Study Material";
}

function toSourceChunks(parsedItems: Array<{ file: UploadedFile; text: string }>): ParsedSourceChunk[] {
  return parsedItems.flatMap(({ file, text }) => {
    const pieces = splitIntoChunks(text);
    const sourceType = toSourceType(file);
    const sourceYear = extractYear(file.name);

    return pieces.map((piece, index) => ({
      text: piece,
      sourceType,
      sourceName: file.name,
      sourceId: file.id,
      sourceYear,
      section: `Chunk ${index + 1}`,
    }));
  });
}

export async function parseUploadedFiles(files: UploadedFile[]): Promise<ParsedCorpus> {
  const parsed = await parseCollection(files);
  const warnings = parsed.flatMap((item) => item.warning ? [item.warning] : []);
  const textFor = (category: UploadedFile["category"]) => toTextLimit(
    parsed.filter((item) => item.file.category === category && item.text).map((item) => item.text).join("\n"),
  );
  const previousPaperText = textFor("previousPapers");
  const syllabusText = textFor("syllabus");
  const materialText = textFor("studyMaterial");
  const sourceChunks = toSourceChunks(parsed);

  return {
    syllabusText,
    materialText,
    previousPaperText,
    repeatedTopics: detectRepeatedTopics(previousPaperText),
    chapters: extractSyllabusChapters(syllabusText, materialText),
    sourceChunks,
    warnings,
  };
}
