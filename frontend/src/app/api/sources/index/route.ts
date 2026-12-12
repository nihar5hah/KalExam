import { NextResponse } from "next/server";

import type { UploadedFile } from "@/lib/ai/types";
import { splitIntoChunks } from "@/lib/parsing/chunker";
import { parseUploadedFiles, sourceId } from "@/lib/parsing";
import { ingestUrlContent } from "@/lib/parsing/url";
import { ingestYouTubeTranscript } from "@/lib/parsing/youtube";
import { RequestAuthError, getAuthenticatedUid } from "@/lib/server/auth";
import {
  extractYouTubeVideoId,
  MAX_LINKS,
  MAX_TEXT_INPUT_LENGTH,
  validateUploadedFiles,
} from "@/lib/server/strategy-request-validation";

type SourceIndexRequest = {
  files?: UploadedFile[];
  syllabusTextInput?: string;
  youtubeUrls?: string[];
  websiteUrls?: string[];
};

type IndexedSource = {
  id: string;
  type: "pdf" | "ppt" | "docx" | "text" | "youtube" | "url";
  title: string;
  status: "indexed" | "error";
  enabled: boolean;
  fileUrl?: string;
  youtubeUrl?: string;
  websiteUrl?: string;
  videoId?: string;
  aiGeneratedTranscript?: boolean;
  transcriptSource?: "captions" | "ai-reconstructed";
  videoLanguage?: "english" | "hindi" | "other";
  translatedToEnglish?: boolean;
  chunkCount: number;
  errorMessage?: string;
};

type IndexedChunk = {
  sourceId: string;
  text: string;
  sourceType: "Previous Paper" | "Question Bank" | "Study Material" | "Syllabus Derived";
  sourceName: string;
  sourceYear?: string;
  section: string;
};

function inferSourceType(file: UploadedFile): IndexedSource["type"] {
  const extension = file.extension.toLowerCase().replace(".", "");
  if (extension === "pdf") return "pdf";
  if (extension === "docx") return "docx";
  return "ppt";
}

function toFriendlySourceError(raw: string): string {
  const value = raw.toLowerCase();
  if (value.includes("transcript") && (value.includes("unavailable") || value.includes("disabled"))) {
    return "No transcript available. Try a video with captions.";
  }
  if (value.includes("youtube") && value.includes("invalid")) {
    return "This YouTube link looks invalid. Please check the URL and retry.";
  }
  if (value.includes("timeout") || value.includes("aborted")) {
    return "This source took too long to process. Please retry in a moment.";
  }
  return "Could not process this source right now. Please retry.";
}

function validateSourceIndexRequest(body: SourceIndexRequest, uid: string): string | null {
  if (!body || typeof body !== "object") return "Invalid source request.";
  const filesError = validateUploadedFiles(body.files ?? [], uid);
  if (filesError) return filesError;
  if (body.syllabusTextInput !== undefined && (typeof body.syllabusTextInput !== "string" ||
      body.syllabusTextInput.length > MAX_TEXT_INPUT_LENGTH)) {
    return "Check the length of your notes and try again.";
  }
  for (const links of [body.youtubeUrls ?? [], body.websiteUrls ?? []]) {
    if (!Array.isArray(links) || links.length > MAX_LINKS || links.some((url) => typeof url !== "string")) {
      return `Provide up to ${MAX_LINKS} links of each kind.`;
    }
  }
  if (body.youtubeUrls?.some((url) => !extractYouTubeVideoId(url))) return "Invalid YouTube URL.";
  if (body.websiteUrls?.some((url) => !URL.canParse(url) || new URL(url).protocol !== "https:")) {
    return "Only public HTTPS website URLs can be indexed.";
  }
  return null;
}

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const authenticatedUid = await getAuthenticatedUid(request);
    const body = (await request.json()) as SourceIndexRequest;
    const validationError = validateSourceIndexRequest(body, authenticatedUid);
    if (validationError) {
      return NextResponse.json({ error: validationError }, { status: 400 });
    }

    const files = (body.files ?? []).map((file) => ({
      ...file,
      id: sourceId(file.category, new URL(file.url).pathname),
    }));
    const youtubeUrls = new Set(body.youtubeUrls);
    const websiteUrls = new Set(body.websiteUrls);
    const parsed = await parseUploadedFiles(files);
    const sourceMap = new Map<string, IndexedSource>();
    const chunks: IndexedChunk[] = [];

    for (const file of files) {
      const id = file.id;
      sourceMap.set(id, {
        id,
        type: inferSourceType(file),
        title: file.name,
        status: "indexed",
        enabled: true,
        fileUrl: file.url,
        chunkCount: 0,
      });
    }

    for (const chunk of parsed.sourceChunks) {
      const source = chunk.sourceId && sourceMap.get(chunk.sourceId);
      if (!source) continue;
      chunks.push({ ...chunk, sourceId: source.id });
      source.chunkCount++;
    }
    for (const source of sourceMap.values()) {
      if (source.chunkCount) continue;
      source.status = "error";
      source.enabled = false;
      source.errorMessage = "No text could be extracted. Try a file with selectable text.";
    }

    const syllabusText = body.syllabusTextInput?.trim() ?? "";
    if (syllabusText) {
      const isNote = !files.length;
      const textSourceId = isNote ? sourceId("text", syllabusText) : "text-manual-syllabus";
      const title = isNote ? syllabusText.split("\n", 1)[0].slice(0, 80) : "Manual Syllabus Text";
      const textChunks = splitIntoChunks(syllabusText);
      sourceMap.set(textSourceId, {
        id: textSourceId,
        type: "text",
        title,
        status: "indexed",
        enabled: true,
        chunkCount: textChunks.length,
      });

      textChunks.forEach((text, index) => {
        chunks.push({
          sourceId: textSourceId,
          text,
          sourceType: isNote ? "Study Material" : "Syllabus Derived",
          sourceName: title,
          section: `Text Chunk ${index + 1}`,
        });
      });
    }

    const indexedVideos = new Set<string>();
    for (const youtubeUrl of youtubeUrls) {
      const videoId = extractYouTubeVideoId(youtubeUrl);
      if (!videoId || indexedVideos.has(videoId)) continue;
      indexedVideos.add(videoId);
      let id = `youtube-${videoId}`;
      try {
        const result = await ingestYouTubeTranscript(youtubeUrl);
        id = sourceId("youtube", JSON.stringify([videoId, result.chunks]));
        sourceMap.set(id, {
          id,
          type: "youtube",
          title: result.title,
          status: "indexed",
          enabled: true,
          youtubeUrl,
          videoId: result.videoId,
          aiGeneratedTranscript: result.transcriptSource === "ai-reconstructed",
          transcriptSource: result.transcriptSource,
          videoLanguage: result.originalLanguage,
          translatedToEnglish: result.translatedToEnglish,
          chunkCount: result.chunks.length,
        });

        for (const chunk of result.chunks) chunks.push({ ...chunk, sourceId: id });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Transcript unavailable";
        sourceMap.set(id, {
          id,
          type: "youtube",
          title: youtubeUrl,
          status: "error",
          enabled: false,
          youtubeUrl,
          chunkCount: 0,
          errorMessage: toFriendlySourceError(message),
        });
      }
    }

    for (const websiteUrl of websiteUrls) {
      let id = sourceId("url", websiteUrl);
      try {
        const result = await ingestUrlContent(websiteUrl);
        id = sourceId("url", JSON.stringify([websiteUrl, result.chunks]));
        sourceMap.set(id, {
          id,
          type: "url",
          title: result.title,
          status: "indexed",
          enabled: true,
          websiteUrl,
          chunkCount: result.chunks.length,
        });

        for (const chunk of result.chunks) chunks.push({ ...chunk, sourceId: id });
      } catch (error) {
        const message = error instanceof Error ? error.message : "URL extraction failed";
        sourceMap.set(id, {
          id,
          type: "url",
          title: websiteUrl,
          status: "error",
          enabled: false,
          websiteUrl,
          chunkCount: 0,
          errorMessage: toFriendlySourceError(message),
        });
      }
    }

    if (!chunks.length) {
      const detail = parsed.warnings[0] ?? sourceMap.values().next().value?.errorMessage ?? "Add a readable source.";
      return NextResponse.json({ error: "Unable to index sources", detail }, { status: 400 });
    }

    return NextResponse.json({
      sources: Array.from(sourceMap.values()),
      chunks,
      warnings: parsed.warnings,
    });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }

    return NextResponse.json({ error: "Unable to index sources" }, { status: 400 });
  }
}
