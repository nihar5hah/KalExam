import {
  SourceCitation,
  TopicConfidence,
  UploadedFile,
} from "@/lib/ai/types";
import {
  StudySourceRecord,
  updateStudySourceChunkCount,
} from "@/lib/firestore/sources";

export type StudyModelPayload =
  | {
      modelType: "gemini";
      modelConfig?: undefined;
    }
  | {
      modelType: "custom";
      modelConfig: {
        baseUrl: string;
        apiKey: string;
        modelName: string;
      };
    };

export type TopicStudyApiResponse = {
  whatToLearn: string[];
  explanation: {
    concept: string;
    simpleExplanation: string;
    example: string;
    examTip: string;
  };
  keyDefinitions?: string[];
  differences?: Array<{
    conceptA: string;
    conceptB: string;
    definition: string;
    role: string;
    example: string;
    examImportance: string;
  }>;
  examplesFromMaterial?: string[];
  examTips?: string[];
  typicalExamQuestions?: import("@/lib/ai/types").StudyQuestionCard[];
  keyExamPoints: string[];
  confidence: TopicConfidence;
  estimatedTime: string;
  examLikelihoodScore?: number;
  examLikelihoodLabel?: "VERY LIKELY" | "HIGH" | "MEDIUM" | "LOW";
  sourceRefs?: SourceCitation[];
  materialCoverage?: number;
  lowMaterialConfidence?: boolean;
  routingMeta?: {
    taskType: string;
    modelUsed: string;
    fallbackTriggered: boolean;
    fallbackReason?: string;
    latencyMs: number;
  };
};

export type TopicAskApiResponse = {
  answer: string;
  confidence: TopicConfidence;
  citations?: SourceCitation[];
  usedVideoContext?: boolean;
  retrievedChunks?: Array<{ sourceName: string; sourceType: string; score: number; selected: boolean }>;
  routingMeta?: {
    taskType: string;
    modelUsed: string;
    fallbackTriggered: boolean;
    fallbackReason?: string;
    latencyMs: number;
  };
};

export type LearnItemApiResponse = {
  conceptExplanation: string;
  example: string;
  examTip: string;
  typicalExamQuestion: string;
  fullAnswer: string;
  confidence: TopicConfidence;
  citations: SourceCitation[];
  retrievedChunks?: Array<{ sourceName: string; sourceType: string; score: number; selected: boolean }>;
  routingMeta?: {
    taskType: string;
    modelUsed: string;
    fallbackTriggered: boolean;
    fallbackReason?: string;
    latencyMs: number;
  };
};

export type MicroQuizQuestion = {
  question: string;
  answer: string;
  explanation: string;
  difficulty: "easy" | "medium" | "hard";
};

export type MicroQuizApiResponse = {
  questions: MicroQuizQuestion[];
  citations: SourceCitation[];
  retrievedChunks?: Array<{ sourceName: string; sourceType: string; score: number; selected: boolean }>;
  routingMeta?: {
    taskType: string;
    modelUsed: string;
    fallbackTriggered: boolean;
    fallbackReason?: string;
    latencyMs: number;
  };
};

export type ExamModeApiResponse = {
  likelyQuestions: Array<{
    question: string;
    expectedAnswer: string;
    difficulty: "easy" | "medium" | "hard";
    timeLimitMinutes: number;
  }>;
  readinessScore: number;
  confidence: TopicConfidence;
  weakAreas: string[];
  examTip: string;
  citations: SourceCitation[];
  retrievedChunks?: Array<{ sourceName: string; sourceType: string; score: number; selected: boolean }>;
  routingMeta?: {
    taskType: string;
    modelUsed: string;
    fallbackTriggered: boolean;
    fallbackReason?: string;
    latencyMs: number;
  };
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  confidence?: TopicConfidence;
  citations?: SourceCitation[];
  usedVideoContext?: boolean;
};

export type QuickActionKey = "difference" | "example" | "examQuestion" | "explainSimply";

export type QuickActionState = Record<
  QuickActionKey,
  {
    loading: boolean;
    content: string;
    confidence?: TopicConfidence;
  }
>;

export type SourceIndexResponse = {
  error?: string;
  detail?: string;
  warnings?: string[];
  sources: Array<{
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
  }>;
  chunks: Array<{
    sourceId: string;
    text: string;
    sourceType: "Previous Paper" | "Question Bank" | "Study Material" | "Syllabus Derived";
    sourceName: string;
    sourceYear?: string;
    section: string;
  }>;
};

export type StreamEnvelope<TPayload> =
  | { type: "started" }
  | { type: "delta"; chunk?: string }
  | { type: "done"; payload?: TPayload }
  | { type: "error"; message?: string };

export const STUDY_CACHE_SCHEMA_VERSION = "v3";

export type SourceAddStatus =
  | "idle"
  | "validating"
  | "fetching"
  | "fetching-transcript"
  | "fetching-metadata"
  | "ai-reconstruction"
  | "extracting"
  | "chunking"
  | "indexing"
  | "completed"
  | "failed";

export type SourceIndexLifecycle = "idle" | "preparing" | "parsing" | "chunking" | "indexing" | "saving" | "completed" | "failed";

export function sourceTypeFromFileExtension(extension: string): StudySourceRecord["type"] {
  const normalized = extension.toLowerCase().replace(".", "");
  if (normalized === "pdf") return "pdf";
  if (normalized === "docx") return "docx";
  if (normalized === "ppt" || normalized === "pptx") return "ppt";
  return "text";
}

export function toContextSourceRecord(file: UploadedFile): StudySourceRecord {
  return {
    id: `uploaded:${file.name}:${file.url}`,
    type: sourceTypeFromFileExtension(file.extension),
    title: file.name,
    status: "indexed",
    enabled: true,
    fileUrl: file.url,
    chunkCount: 0,
  };
}

export function mergeSessionSources(base: StudySourceRecord[], contextFiles: UploadedFile[]): StudySourceRecord[] {
  if (!contextFiles.length) {
    return base;
  }

  const merged = [...base];
  const existingKeys = new Set(base.map((source) => `${source.title.toLowerCase()}::${source.fileUrl ?? ""}`));

  for (const file of contextFiles) {
    const key = `${file.name.toLowerCase()}::${file.url}`;
    if (!existingKeys.has(key)) {
      merged.push(toContextSourceRecord(file));
    }
  }

  return merged;
}

export function buildChunkCountMap(
  chunks: SourceIndexResponse["chunks"],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const chunk of chunks) {
    counts.set(chunk.sourceId, (counts.get(chunk.sourceId) ?? 0) + 1);
  }
  return counts;
}

export async function syncSourceChunkCounts(
  uid: string,
  strategyId: string,
  sources: SourceIndexResponse["sources"],
  chunks: SourceIndexResponse["chunks"],
) {
  const counts = buildChunkCountMap(chunks);
  for (const source of sources) {
    const count = counts.get(source.id) ?? source.chunkCount ?? 0;
    await updateStudySourceChunkCount(uid, strategyId, source.id, count);
  }
}

export function humanizeSourceError(raw: string): string {
  const value = raw.toLowerCase();
  if (value.includes("transcript") && (value.includes("disabled") || value.includes("unavailable"))) {
    return "Video has no captions — generating AI study version…";
  }
  if (value.includes("timed out") || value.includes("abort")) {
    return "Analyzing video structure is taking longer than expected. Please retry.";
  }
  if (value.includes("permission_denied")) {
    return "Could not save source metadata. Please try again.";
  }
  if (value.includes("missing or insufficient permissions")) {
    return "Could not save source metadata. Please try again.";
  }
  if (value.includes("invalid youtube")) {
    return "This YouTube URL looks invalid. Please check and retry.";
  }
  return "Could not process this source right now. Please retry.";
}

export function isPermissionError(raw: string): boolean {
  const value = raw.toLowerCase();
  return value.includes("permission_denied") || value.includes("missing or insufficient permissions");
}

export async function readSourceIndexError(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  if (!text) {
    return `Server error ${response.status}`;
  }

  try {
    const parsed = JSON.parse(text) as { error?: string; detail?: string };
    return parsed.detail || parsed.error || `Server error ${response.status}`;
  } catch {
    return text;
  }
}

export function getModelCacheKey(payload: StudyModelPayload): string {
  if (payload.modelType === "custom") {
    return `custom:${payload.modelConfig.modelName || "custom-model"}`;
  }

  return "gemini";
}

export function confidenceClass(confidence: TopicConfidence): string {
  if (confidence === "high") return "bg-emerald-500/20 text-emerald-300";
  if (confidence === "medium") return "bg-amber-500/20 text-amber-300";
  return "bg-red-500/20 text-red-300";
}

export async function readSseResponse<TPayload>(
  response: Response,
  onEvent: (event: StreamEnvelope<TPayload>) => void,
): Promise<void> {
  const stream = response.body;
  if (!stream) {
    throw new Error("Missing response stream");
  }

  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }

    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split("\n\n");
    buffer = frames.pop() ?? "";

    for (const frame of frames) {
      const line = frame
        .split("\n")
        .find((entry) => entry.startsWith("data:"));

      if (!line) {
        continue;
      }

      const raw = line.slice(5).trim();
      if (!raw) {
        continue;
      }

      try {
        const event = JSON.parse(raw) as StreamEnvelope<TPayload>;
        onEvent(event);
      } catch {
        // ignore malformed chunk
      }
    }
  }
}

export function getSessionModel(strategyId: string, fallbackModelType: "gemini" | "custom"): StudyModelPayload {
  if (fallbackModelType === "gemini") {
    return { modelType: "gemini" };
  }

  if (typeof window === "undefined") {
    return { modelType: "gemini" };
  }

  const raw = sessionStorage.getItem(`study-model:${strategyId}`);
  if (!raw) {
    return { modelType: "gemini" };
  }

  try {
    const parsed = JSON.parse(raw) as Partial<StudyModelPayload>;
    if (
      parsed.modelType === "custom" &&
      parsed.modelConfig?.baseUrl &&
      parsed.modelConfig.apiKey &&
      parsed.modelConfig.modelName
    ) {
      return {
        modelType: "custom",
        modelConfig: {
          baseUrl: parsed.modelConfig.baseUrl,
          apiKey: parsed.modelConfig.apiKey,
          modelName: parsed.modelConfig.modelName,
        },
      };
    }
  } catch {
    return { modelType: "gemini" };
  }

  return { modelType: "gemini" };
}

export function formatExamTimeRemaining(examDate: string | null, fallbackHours: number | undefined): string {
  if (examDate) {
    const examAt = new Date(examDate).getTime();
    if (!Number.isNaN(examAt)) {
      const hours = Math.max(0, Math.round((examAt - Date.now()) / (1000 * 60 * 60)));
      if (hours <= 48) {
        return `${hours}h`;
      }
      return `${Math.round(hours / 24)}d`;
    }
  }

  if (typeof fallbackHours === "number" && Number.isFinite(fallbackHours)) {
    return `${Math.max(0, Math.round(fallbackHours))}h`;
  }

  return "unknown";
}
