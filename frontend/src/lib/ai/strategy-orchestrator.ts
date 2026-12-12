import { generateStrategy } from "@/lib/ai/ai-client";
import { FAST_MODEL, resolveModelConfig } from "@/lib/ai/modelRouter";
import {
  inferChapterEstimatedTime,
  studyMinutes,
  type StrategyResult,
  type SyllabusChapterHint,
  type TopicPriority,
  type UploadedFile,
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
  request?: Omit<StrategyPipelineRequest, "modelConfig">;
};

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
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
    const matchedHint = hints.find((hint) => hint.chapterNumber === topic.chapterNumber);
    if (matchedHint && topic.chapterTitle !== "General Revision") {
      return {
        ...topic,
        chapterTitle: matchedHint.chapterTitle,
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
      materialWarning: hint.materialAvailable ? undefined : "Could not match this heading to your notes. Check the source before revising.",
      priority,
      estimatedTime: inferChapterEstimatedTime(priority, chapterTopics.length),
      topics: chapterTopics,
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

function fitStudyBudget(plan: StrategyResult, hoursLeft: number): StrategyResult {
  const budget = Math.round(hoursLeft * 60);
  const minutes = new Map<string, number>();
  let total = 0;
  for (const topic of plan.topics) {
    const duration = studyMinutes(topic.estimatedTime);
    if (duration > 0) minutes.set(topic.slug, duration);
    total += duration;
  }

  if (minutes.size !== plan.topics.length || total > budget) {
    // Round cumulative shares so individual topics always sum to the available minutes.
    const weight = plan.topics.reduce((sum, topic) => sum + topicPriorityScore(topic.priority), 0);
    let usedWeight = 0;
    let assigned = 0;
    for (const topic of plan.topics) {
      usedWeight += topicPriorityScore(topic.priority);
      const end = Math.round(budget * usedWeight / weight);
      minutes.set(topic.slug, end - assigned);
      assigned = end;
    }
  }

  const chapters = plan.chapters.map((chapter) => {
    let duration = 0;
    const topics = chapter.topics.map((topic) => {
      const time = minutes.get(topic.slug) ?? 0;
      duration += time;
      return { ...topic, estimatedTime: time ? `${time} min` : "Optional" };
    });
    return { ...chapter, estimatedTime: duration ? `${duration} min` : "Optional", topics };
  });
  return {
    ...plan,
    chapters,
    topics: chapters.flatMap((chapter) => chapter.topics),
    strategySummary: { ...plan.strategySummary, hoursLeft },
  };
}

function getModelLabel(body: StrategyPipelineRequest): string {
  if (body.modelType === "custom") {
    return body.modelConfig?.modelName ?? "Custom Model";
  }

  return FAST_MODEL;
}

export function toSafeRequest(request: StrategyPipelineRequest): StrategyPipelineRequest {
  const config = request.modelType === "custom" ? request.modelConfig : null;
  return {
    ...request,
    modelConfig: config ? { baseUrl: config.baseUrl, modelName: config.modelName, apiKey: "[REDACTED]" } : null,
  };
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

export async function runStrategyPipeline(
  jobDoc: StrategyJobDoc,
  customConfig?: StrategyPipelineRequest["modelConfig"],
): Promise<void> {
  const { jobId } = jobDoc;
  const claimed = await claimStrategyJobRun(jobDoc.userId, jobId, 8 * 60_000);
  if (!claimed) {
    return;
  }

  const request = jobDoc.request?.modelType === "custom" && customConfig
    ? { ...jobDoc.request, modelConfig: customConfig }
    : jobDoc.request;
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

    const modelConfig = resolveModelConfig(body);
    const allFiles = [...syllabusFiles, ...studyMaterialFiles, ...previousPaperFiles];

    await updateJob(jobDoc.userId, jobId, { stage: "extracting_text", progress: 45, status: "running" });
    const parsed = await parseUploadedFiles(allFiles);
    const mergedSyllabusText = [parsed.syllabusText, syllabusTextInput].filter(Boolean).join("\n\n").trim();
    if (!mergedSyllabusText || !parsed.materialText) {
      const missing = !mergedSyllabusText ? "syllabus" : "study material";
      await markJobFailed(
        jobDoc.userId,
        jobId,
        `We couldn't read your ${missing}. Use a document with selectable text and try again.`,
        "unreadable_files",
      );
      return;
    }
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

    await updateJob(jobDoc.userId, jobId, { stage: "preparing_study_content", progress: 90, status: "running" });
    const chapterMapped = mapWithChapterHints(strategy, chapterHints, parsed.previousPaperText, allFiles);

    await completeStrategyJob(
      jobDoc.userId,
      jobId,
      {
        ...fitStudyBudget(chapterMapped, body.hoursLeft),
        modelUsed: routedModelLabel,
      },
    );
  } catch (error) {
    const message = error instanceof Error && error.message.includes("timed out")
      ? "Strategy generation timed out. Please try again."
      : request.modelType === "custom"
        ? "Unable to generate a plan. Check your provider URL, model and API key, then retry."
        : "Unable to generate a plan right now. Please retry.";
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

export async function getStrategyJob(userId: string, jobId: string, resume = false): Promise<StrategyJobState | null> {
  const job = await getStrategyJobDoc(userId, jobId);
  if (!job || job.userId !== userId) {
    return null;
  }

  const state = toStrategyJobState(job);
  if (resume && job.request) {
    const { hoursLeft, syllabusFiles, syllabusTextInput, studyMaterialFiles, previousPaperFiles, modelType } = job.request;
    state.request = {
      hoursLeft,
      syllabusFiles,
      syllabusTextInput,
      studyMaterialFiles,
      previousPaperFiles,
      modelType,
      clientJobId: job.clientJobId,
    };
  }
  return state;
}
