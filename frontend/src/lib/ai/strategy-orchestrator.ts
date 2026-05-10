import { generateStrategy } from "@/lib/ai/ai-client";
import { FAST_MODEL, resolveModelConfig } from "@/lib/ai/modelRouter";
import {
  ModelConfig,
  StrategyResult,
  SyllabusChapterHint,
  TopicPriority,
  UploadedFile,
  normalizeStrategyResult,
} from "@/lib/ai/types";
import {
  completeStrategyJob,
  createStrategyJobDoc,
  findJobByClientJobId,
  getStrategyJobDoc,
  claimStrategyJobRun,
  markJobFailed,
  type StrategyJobDoc,
  type StrategyJobStage,
  updateStrategyJobDoc,
} from "@/lib/firestore/strategy-jobs";
import { parseUploadedFiles } from "@/lib/parsing";
import { extractSyllabusChapters } from "@/lib/parsing/exam-intelligence";
import { validateStrategyRequest } from "@/lib/server/strategy-request-validation";
import { computeExamLikelihood } from "@/lib/study/exam-likelihood";

export type StrategyPipelineRequest = {
  hoursLeft: number;
  syllabusFiles: UploadedFile[];
  syllabusTextInput?: string;
  studyMaterialFiles: UploadedFile[];
  previousPaperFiles: UploadedFile[];
  modelType?: "gemini" | "custom";
  modelConfig?: {
    baseUrl?: string;
    apiKey?: string;
    modelName?: string;
  } | null;
  clientJobId?: string;
};

export type StrategyJobState = {
  id: string;
  userId: string;
  status: "running" | "complete" | "failed";
  stage: StrategyJobStage;
  progress: number;
  createdAt: number;
  updatedAt: number;
  result?: StrategyResult;
  error?: string;
};

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(message));
    }, timeoutMs);

    promise
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch((error) => {
        clearTimeout(timer);
        reject(error);
      });
  });
}

function parseWeightage(weightage?: string): number {
  if (!weightage) {
    return 0;
  }

  const match = weightage.match(/(\d+(?:\.\d+)?)/);
  if (!match) {
    return 0;
  }

  return Number.parseFloat(match[1]);
}

function topicPriorityScore(priority: TopicPriority): number {
  if (priority === "high") {
    return 3;
  }
  if (priority === "medium") {
    return 2;
  }
  return 1;
}

function chapterPriorityFromHint(hint: SyllabusChapterHint, topics: StrategyResult["topics"]): TopicPriority {
  const topicScore = topics.reduce((score, topic) => score + topicPriorityScore(topic.priority), 0);
  const weightageScore = parseWeightage(hint.weightage);
  const blended = weightageScore + hint.emphasisScore + hint.coverageScore + topicScore;

  if (blended >= 16) {
    return "high";
  }
  if (blended >= 8) {
    return "medium";
  }
  return "low";
}

function hasTokenHit(target: string, chapterTitle: string): boolean {
  const normalized = target.toLowerCase();
  const tokens = chapterTitle
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 3);

  return tokens.some((token) => normalized.includes(token));
}

function toChapterTime(priority: TopicPriority, topicCount: number): string {
  const count = Math.max(topicCount, 1);
  if (priority === "high") {
    return `${Math.max(2, count)}-${Math.max(3, count + 1)} hours`;
  }
  if (priority === "medium") {
    return `${Math.max(1, count)}-${Math.max(2, count)} hours`;
  }
  return "45-90 min";
}

function mapWithChapterHints(
  result: StrategyResult,
  chapterHints: SyllabusChapterHint[],
  previousPaperText: string,
  allFiles: UploadedFile[],
): StrategyResult {
  if (!chapterHints.length) {
    return result;
  }

  const hints = [...chapterHints].sort((a, b) => a.chapterNumber - b.chapterNumber);
  const mappedTopics = result.topics.map((topic) => {
    if (topic.chapterNumber && hints.some((hint) => hint.chapterNumber === topic.chapterNumber)) {
      const matchedHint = hints.find((hint) => hint.chapterNumber === topic.chapterNumber);
      return {
        ...topic,
        chapterTitle: matchedHint?.chapterTitle ?? topic.chapterTitle,
      };
    }

    const topicText = `${topic.title} ${topic.explanation}`.toLowerCase();
    const scoredHints = hints
      .map((hint) => {
        const tokens = hint.chapterTitle
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter((token) => token.length > 3);
        const score = tokens.reduce(
          (sum, token) => (topicText.includes(token) ? sum + 1 : sum),
          0,
        );
        return { hint, score };
      })
      .sort((a, b) => b.score - a.score || a.hint.chapterNumber - b.hint.chapterNumber);

    const bestHint = scoredHints[0]?.hint ?? hints[0];
    return {
      ...topic,
      chapterNumber: bestHint.chapterNumber,
      chapterTitle: bestHint.chapterTitle,
    };
  });

  const chapters = hints.map((hint) => {
    const chapterTopics = mappedTopics.filter((topic) => topic.chapterNumber === hint.chapterNumber);
    const priority = chapterPriorityFromHint(hint, chapterTopics);
    const likelihood = computeExamLikelihood({
      appearsInPreviousPaper: hasTokenHit(previousPaperText, hint.chapterTitle),
      appearsInQuestionBank: allFiles.some((file) => file.name.toLowerCase().includes("question bank")),
      repeatedInStudyMaterial: hint.coverageScore >= 2,
      syllabusCoreTopic: hint.emphasisScore >= 2,
      highChapterWeightage: parseWeightage(hint.weightage) >= 15,
    });

    return {
      chapterNumber: hint.chapterNumber,
      chapterTitle: hint.chapterTitle,
      weightage: hint.weightage,
      materialCoverage: hint.materialCoveragePercent,
      lowMaterialConfidence: hint.materialCoveragePercent < 40,
      examLikelihoodSummary: {
        highLikelihoodQuestions: chapterTopics.filter((topic) => topic.priority === "high").length,
        averageLikelihood: likelihood.score,
      },
      materialWarning: hint.materialAvailable ? undefined : "Material not uploaded for this chapter.",
      priority,
      estimatedTime: toChapterTime(priority, chapterTopics.length),
      topics: hint.materialAvailable ? chapterTopics : [],
    };
  });

  const activeChapters = chapters.filter((chapter) => chapter.topics.length || chapter.materialWarning);

  return {
    ...result,
    schemaVersion: 2,
    topics: activeChapters.flatMap((chapter) => chapter.topics),
    chapters: activeChapters,
  };
}

function getModelLabel(body: StrategyPipelineRequest): string {
  if (body.modelType === "custom") {
    return body.modelConfig?.modelName ?? "Custom Model";
  }

  return FAST_MODEL;
}

function toModelConfig(body: StrategyPipelineRequest): ModelConfig {
  return resolveModelConfig(body);
}

export function toSafeRequest(request: StrategyPipelineRequest): StrategyPipelineRequest {
  const safe = { ...request };
  if (safe.modelConfig?.apiKey) {
    safe.modelConfig = { ...safe.modelConfig, apiKey: "[REDACTED]" };
  }
  return safe;
}

function hasRedactedApiKey(request: StrategyPipelineRequest): boolean {
  return request.modelType === "custom" && request.modelConfig?.apiKey === "[REDACTED]";
}

async function updateJob(userId: string, jobId: string, patch: Partial<StrategyJobState>) {
  await updateStrategyJobDoc(userId, jobId, {
    status: patch.status,
    stage: patch.stage,
    progress: patch.progress,
    error: patch.error,
    strategy: patch.result,
  });
}

export async function runStrategyPipeline(jobId: string, requestOverride?: StrategyPipelineRequest) {
  const jobDoc = await getStrategyJobDocById(jobId);
  if (!jobDoc) {
    console.error(`[strategy-orchestrator] Job ${jobId} not found in Firestore`);
    return;
  }

  const claimed = await claimStrategyJobRun(jobDoc.userId, jobId, 8 * 60_000);
  if (!claimed) {
    return;
  }

  const request = requestOverride ?? jobDoc.request;
  if (!request) {
    await markJobFailed(jobDoc.userId, jobId, "Job request context missing. Please retry strategy generation.", "missing_request");
    return;
  }

  const validationError = validateStrategyRequest(request, jobDoc.userId);
  if (validationError) {
    await markJobFailed(jobDoc.userId, jobId, validationError, "invalid_request");
    return;
  }

  if (hasRedactedApiKey(request)) {
    await markJobFailed(
      jobDoc.userId,
      jobId,
      "This custom-model job cannot be recovered because its API key was not persisted. Please start a new session.",
      "redacted_custom_model_key",
    );
    return;
  }

  try {
    const body = request;
    const syllabusFiles = body.syllabusFiles ?? [];
    const syllabusTextInput = body.syllabusTextInput?.trim() ?? "";
    const studyMaterialFiles = body.studyMaterialFiles ?? [];
    const previousPaperFiles = body.previousPaperFiles ?? [];

    if (!body.hoursLeft || body.hoursLeft <= 0) {
      throw new Error("Invalid hoursLeft");
    }

    if ((!syllabusFiles.length && !syllabusTextInput) || !studyMaterialFiles.length) {
      throw new Error("Provide syllabus files or syllabus text, and at least one study material file.");
    }

    const modelConfig = toModelConfig(body);
    const allFiles = [...syllabusFiles, ...studyMaterialFiles, ...previousPaperFiles];

    await updateJob(jobDoc.userId, jobId, { stage: "extracting_text", progress: 45, status: "running" });
    const parsed = await parseUploadedFiles(allFiles);
    const mergedSyllabusText = [parsed.syllabusText, syllabusTextInput].filter(Boolean).join("\n\n").trim();
    const chapterHints = extractSyllabusChapters(mergedSyllabusText, parsed.materialText);

    await updateJob(jobDoc.userId, jobId, { stage: "analyzing_chapters", progress: 62, status: "running" });
    const configuredModelLabel = getModelLabel(body);

    await updateJob(jobDoc.userId, jobId, { stage: "generating_strategy", progress: 78, status: "running" });
    const strategy = await withTimeout(
      generateStrategy(
        {
          hoursLeft: body.hoursLeft,
          extractedTexts: {
            syllabusText: mergedSyllabusText,
            materialText: parsed.materialText,
            previousPaperText: parsed.previousPaperText,
          },
          examIntelligence: {
            repeatedTopics: parsed.repeatedTopics,
          },
          chapterHints,
          fileWarnings: parsed.warnings,
        },
        modelConfig,
      ),
      360_000,
      "Strategy generation timed out. Please try again.",
    );

    const routedModelLabel = strategy.modelUsed?.trim() || configuredModelLabel;
    const normalized = normalizeStrategyResult(strategy, body.hoursLeft, routedModelLabel);

    await updateJob(jobDoc.userId, jobId, { stage: "preparing_study_content", progress: 90, status: "running" });
    const chapterMapped = mapWithChapterHints(normalized, chapterHints, parsed.previousPaperText, allFiles);

    await completeStrategyJob(
      jobDoc.userId,
      jobId,
      {
        ...chapterMapped,
        modelUsed: routedModelLabel,
      },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to generate strategy";
    console.error(`[strategy-orchestrator] Job ${jobId} failed:`, error);
    await markJobFailed(jobDoc.userId, jobId, message, "pipeline_error");
  }
}

export async function createStrategyJob(userId: string, request: StrategyPipelineRequest): Promise<StrategyJobState> {
  // Idempotency: check for existing job with same clientJobId
  if (request.clientJobId) {
    const existing = await findJobByClientJobId(userId, request.clientJobId);
    if (existing && existing.status !== "failed") {
      return toStrategyJobState(existing);
    }
  }

  const id = `job_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const now = Date.now();

  await createStrategyJobDoc({
    jobId: id,
    userId,
    stage: "queued",
    progress: 35,
    clientJobId: request.clientJobId,
    request: toSafeRequest(request),
  });

  return {
    id,
    userId,
    status: "running",
    stage: "queued",
    progress: 35,
    createdAt: now,
    updatedAt: now,
  };
}

function toMillis(value: unknown): number {
  if (typeof value === "number") {
    return value;
  }
  if (value && typeof value === "object" && "toMillis" in value && typeof value.toMillis === "function") {
    return value.toMillis();
  }
  return Date.now();
}

function toStrategyJobState(job: StrategyJobDoc): StrategyJobState {
  return {
    id: job.jobId,
    userId: job.userId,
    status: job.status,
    stage: job.stage,
    progress: job.progress,
    createdAt: toMillis(job.createdAt),
    updatedAt: toMillis(job.updatedAt),
    result: job.strategy,
    error: job.error,
  };
}

export async function getStrategyJob(userId: string, jobId: string): Promise<StrategyJobState | null> {
  const job = await getStrategyJobDoc(userId, jobId);
  if (!job || job.userId !== userId) {
    return null;
  }

  return toStrategyJobState(job);
}

async function getStrategyJobDocById(jobId: string): Promise<StrategyJobDoc | null> {
  const db = (await import("@/lib/firebase-admin")).getAdminFirestore();
  const snapshot = await db.collectionGroup("strategyJobs").where("jobId", "==", jobId).limit(1).get();

  if (snapshot.empty) {
    return null;
  }

  return snapshot.docs[0].data() as StrategyJobDoc;
}
