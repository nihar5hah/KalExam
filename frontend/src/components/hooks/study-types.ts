import type {
  CustomProviderConfig,
  SourceCitation,
  TopicConfidence,
  UploadedFile,
} from "@/lib/ai/types";
import type { IndexedChunk } from "@/lib/firestore/chunks";
import type { StudySourceRecord } from "@/lib/firestore/sources";
import type { StoredStrategy } from "@/lib/firestore/strategies";
import { normalizeCacheKey, recordAiTelemetryInSession } from "@/lib/firestore/study-sessions";
import type { TopicStudyContent } from "@/lib/study/rag";

export type {
  ExamModeContent as ExamModeApiResponse,
  LearnItemContent as LearnItemApiResponse,
  MicroQuizContent as MicroQuizApiResponse,
  TopicAnswer as TopicAskApiResponse,
} from "@/lib/study/rag";

export type StudyModelPayload =
  | {
      modelType: "gemini";
      modelConfig?: undefined;
    }
  | {
      modelType: "custom";
      modelConfig: CustomProviderConfig;
    };

// Legacy cached topics omit newer optional fields such as the exam likelihood.
export type TopicStudyApiResponse = NonNullable<StoredStrategy["studyCache"]>[string]["content"]
  & Pick<TopicStudyContent, "routingMeta">;

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  confidence?: TopicConfidence;
  citations?: SourceCitation[];
  usedVideoContext?: boolean;
};

export type QuickActionKey = "difference" | "example" | "examQuestion" | "explainSimply";

export type SourceIndexResponse = {
  sources: StudySourceRecord[];
  chunks: IndexedChunk[];
};

export type StreamEnvelope<TPayload> =
  | { type: "started" }
  | { type: "delta"; chunk?: string }
  | { type: "done"; payload?: TPayload }
  | { type: "error"; message?: string };

export const STUDY_CACHE_SCHEMA_VERSION = "v4";

const studyModels = new Map<string, StudyModelPayload>();

export function setStudyModelPayload(strategyId: string, payload: StudyModelPayload): void {
  studyModels.set(strategyId, payload);
}

export function clearStudyModels(): void {
  studyModels.clear();
  if (typeof window === "undefined") return;
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index);
      if (key?.startsWith("study-model:")) sessionStorage.removeItem(key);
    }
  } catch {
    // Storage may be unavailable in a restricted browser.
  }
}

export function getSessionModel(strategyId: string): StudyModelPayload | undefined {
  return studyModels.get(strategyId);
}

export function enabledStudyFiles(files: UploadedFile[], sources: StudySourceRecord[]): UploadedFile[] {
  const enabled = new Set(sources.filter((source) => source.enabled && source.status === "indexed")
    .map((source) => source.fileUrl));
  return files.filter((file) => enabled.has(file.url));
}

// Keep signed URLs and provider credentials out of cache keys.
export async function getStudySignature(
  files: UploadedFile[],
  sources: Array<{ id: string; enabled: boolean; status: string }>,
  model: StudyModelPayload,
): Promise<string> {
  return normalizeCacheKey(JSON.stringify([
    STUDY_CACHE_SCHEMA_VERSION,
    files.map((file) => file.url).sort(),
    sources.filter((source) => source.enabled && source.status === "indexed").map((source) => source.id).sort(),
    model.modelType, model.modelConfig?.baseUrl, model.modelConfig?.modelName,
  ]));
}

export type StudyContext = {
  uid: string;
  strategyId: string;
  topic: string;
  currentChapter?: string;
  examTimeRemaining: string;
  files: UploadedFile[];
  model: StudyModelPayload;
  getAuthHeaders: () => Promise<Record<string, string>>;
  hasSession: boolean;
};

export async function requestStudy<T extends { routingMeta?: TopicStudyApiResponse["routingMeta"]; usedVideoContext?: boolean }>(
  context: StudyContext,
  endpoint: "topic" | "ask" | "exam-mode" | "micro-quiz" | "learn-item",
  body: Record<string, unknown>,
  signal?: AbortSignal,
  onChunk?: (chunk: string) => void,
): Promise<T> {
  const { uid, strategyId, model, getAuthHeaders, hasSession, ...shared } = context;
  const response = await fetch(`/api/study/${endpoint}`, {
    method: "POST",
    signal,
    headers: await getAuthHeaders(),
    body: JSON.stringify({
      ...shared, ...body, ...model, userId: uid, strategyId,
      examMode: endpoint === "exam-mode", stream: Boolean(onChunk),
    }),
  });
  if (!response.ok) throw new Error("Study request failed");
  const data: T = response.headers.get("content-type")?.includes("text/event-stream")
    ? await readSseResponse<T>(response, onChunk)
    : await response.json();
  if (hasSession && data.routingMeta && !signal?.aborted) {
    void recordAiTelemetryInSession(uid, strategyId, {
      ...data.routingMeta, cacheHit: false, usedVideoContext: Boolean(data.usedVideoContext),
    });
  }
  return data;
}

export function recordStudyCacheHit(context: StudyContext, taskType: string, modelUsed = "cache"): void {
  if (!context.hasSession) return;
  void recordAiTelemetryInSession(context.uid, context.strategyId, {
    taskType, modelUsed, cacheHit: true, fallbackTriggered: false, latencyMs: 0,
  });
}

export async function readSseResponse<T>(
  response: Response,
  onChunk?: (chunk: string) => void,
): Promise<T> {
  if (!response.body) throw new Error("Missing response stream");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = done ? "" : frames.pop() ?? "";
      for (const frame of frames) {
        const raw = frame.split(/\r?\n/).filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5)).join("\n").trim();
        if (!raw) continue;
        const event = JSON.parse(raw) as StreamEnvelope<T>;
        if (event.type === "error") throw new Error("Study request failed");
        if (event.type === "delta" && event.chunk) onChunk?.(event.chunk);
        if (event.type === "done" && event.payload) return event.payload;
      }
      if (done) throw new Error("Incomplete study response");
    }
  } finally {
    reader.releaseLock();
  }
}

export function formatExamTimeRemaining(examDate: string | null, fallbackHours?: number): string {
  if (examDate && /^\d{4}-\d{2}-\d{2}$/.test(examDate)) {
    const date = new Date(examDate);
    if (Number.isFinite(date.getTime()) && date.toISOString().startsWith(examDate)) {
      // Compare calendar dates independently of time zones and daylight-saving changes.
      const now = new Date();
      const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
      const days = (date.getTime() - today) / 86_400_000;
      if (days < 0) return "Past";
      if (days === 0) return "Today";
      if (days === 1) return "Tomorrow";
      return `${days} days`;
    }
  } else if (examDate) {
    const remaining = Date.parse(examDate) - Date.now();
    if (Number.isFinite(remaining)) {
      if (remaining <= 0) return "Past";
      const hours = Math.ceil(remaining / 3_600_000);
      return hours <= 48 ? `${hours}h` : `${Math.ceil(hours / 24)} days`;
    }
  }
  return typeof fallbackHours === "number" && Number.isFinite(fallbackHours)
    ? `${Math.max(0, fallbackHours)}h` : "unknown";
}
