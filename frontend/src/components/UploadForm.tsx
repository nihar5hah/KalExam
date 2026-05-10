"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { getDownloadURL, ref, uploadBytesResumable } from "firebase/storage";

import { useAuth } from "@/components/AuthProvider";
import { FileUploadGroup } from "@/components/FileUploadGroup";
import { ModelSwitcher } from "@/components/ModelSwitcher";
import { useStrategyJob } from "@/components/hooks/use-strategy-job";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CustomProviderConfig, FileCategory, ModelType, StrategyResult, UploadedFile } from "@/lib/ai/types";
import { FAST_MODEL } from "@/lib/ai/modelRouter";
import { getFirebaseStorage } from "@/lib/firebase";
import { replaceIndexedChunks } from "@/lib/firestore/chunks";
import { upsertStudySource } from "@/lib/firestore/sources";
import { createStrategy, saveStudyTopicCache } from "@/lib/firestore/strategies";
import {
  createStudySession,
  saveStudyAnswerCacheToSession,
  saveTopicCacheToSession,
} from "@/lib/firestore/study-sessions";
import { isFallbackLikeLearnPayload, isFallbackLikeTopicPayload } from "@/lib/study/fallback-detection";

export type StrategyJobStage =
  | "queued"
  | "extracting_text"
  | "analyzing_chapters"
  | "generating_strategy"
  | "preparing_study_content"
  | "complete"
  | "failed";

type GenerateStrategyApiResponse = {
  strategy: StrategyResult;
};

type CreateStrategyJobApiResponse = {
  jobId: string;
  status: "running" | "complete" | "failed";
  stage: StrategyJobStage;
  progress: number;
};

type IndexedSourceApiRecord = {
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

type SourceIndexResponse = {
  sources: IndexedSourceApiRecord[];
  chunks: Array<{
    sourceId: string;
    text: string;
    sourceType: "Previous Paper" | "Question Bank" | "Study Material" | "Syllabus Derived";
    sourceName: string;
    sourceYear?: string;
    section: string;
  }>;
};

const SUPPORTED_EXTENSIONS = new Set(["pdf", "docx", "ppt", "pptx"]);
const ACTIVE_STRATEGY_JOB_KEY = "kalexam:active-strategy-job";
const RESUMABLE_JOB_MAX_AGE_MS = 6 * 60 * 60 * 1000;

type ProgressStage =
  | "idle"
  | "uploading"
  | "extracting"
  | "analyzing"
  | "strategy"
  | "content"
  | "done";

const STAGE_LABELS: Record<ProgressStage, string> = {
  idle: "",
  uploading: "Uploading files...",
  extracting: "Extracting text from uploaded files...",
  analyzing: "Analyzing syllabus & chapters...",
  strategy: "Generating exam session...",
  content: "Building learning roadmap...",
  done: "Completed.",
};

const JOB_STAGE_TO_UI: Record<StrategyJobStage, ProgressStage> = {
  queued: "extracting",
  extracting_text: "extracting",
  analyzing_chapters: "analyzing",
  generating_strategy: "strategy",
  preparing_study_content: "content",
  complete: "done",
  failed: "strategy",
};

const STUDY_CACHE_SCHEMA_VERSION = "v3";

function getFileExtension(fileName: string): string {
  const pieces = fileName.split(".");
  return pieces.length > 1 ? pieces[pieces.length - 1].toLowerCase() : "";
}

function ensureSupportedFiles(files: File[]): string[] {
  return files
    .filter((file) => !SUPPORTED_EXTENSIONS.has(getFileExtension(file.name)))
    .map((file) => file.name);
}

function deriveSubjectName(strategy: StrategyResult, syllabusFiles: UploadedFile[]): string {
  const firstChapter = strategy.chapters[0]?.chapterTitle?.trim();
  if (firstChapter) {
    return firstChapter;
  }

  const firstSyllabus = syllabusFiles[0]?.name?.replace(/\.[^/.]+$/, "").trim();
  if (firstSyllabus) {
    return firstSyllabus;
  }

  return "Untitled Subject";
}

async function uploadSingleFile(
  file: File,
  folderName: string,
  category: FileCategory,
  onProgress: (progress: number) => void,
): Promise<UploadedFile> {
  const storage = getFirebaseStorage();
  const storageRef = ref(storage, `${folderName}/${Date.now()}_${file.name}`);
  const uploadTask = uploadBytesResumable(storageRef, file);

  return new Promise<UploadedFile>((resolve, reject) => {
    uploadTask.on(
      "state_changed",
      (snapshot) => {
        const progress = Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100);
        onProgress(progress);
      },
      (error) => {
        reject(error);
      },
      async () => {
        const downloadUrl = await getDownloadURL(uploadTask.snapshot.ref);
        resolve({
          name: file.name,
          type: file.type,
          url: downloadUrl,
          extension: getFileExtension(file.name),
          category,
        });
      },
    );
  });
}

async function uploadCollection(
  files: File[],
  folderName: string,
  category: FileCategory,
  onCollectionProgress: (progress: number) => void,
): Promise<UploadedFile[]> {
  if (!files.length) {
    return [];
  }

  const uploaded: UploadedFile[] = [];
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    const item = await uploadSingleFile(file, folderName, category, (fileProgress) => {
      const progress = Math.round(((index + fileProgress / 100) / files.length) * 100);
      onCollectionProgress(progress);
    });
    uploaded.push(item);
  }

  onCollectionProgress(100);
  return uploaded;
}

type JobContextData = {
  clientJobId: string;
  uploadedSyllabus: UploadedFile[];
  uploadedMaterial: UploadedFile[];
  uploadedPrevious: UploadedFile[];
  normalizedSyllabusText: string;
  hoursLeft: number;
  modelType: ModelType;
  customConfig: CustomProviderConfig;
  examDate: string;
  youtubeUrlsInput: string;
};

type JobContext = JobContextData | null;

type PersistedStrategyJob = {
  jobId: string;
  userId: string;
  createdAt: number;
  context: JobContextData;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isModelType(value: unknown): value is ModelType {
  return value === "gemini" || value === "custom";
}

function isCustomProviderConfig(value: unknown): value is CustomProviderConfig {
  return (
    isRecord(value) &&
    typeof value.baseUrl === "string" &&
    typeof value.apiKey === "string" &&
    typeof value.modelName === "string"
  );
}

function isUploadedFile(value: unknown): value is UploadedFile {
  return (
    isRecord(value) &&
    typeof value.name === "string" &&
    typeof value.type === "string" &&
    typeof value.url === "string" &&
    typeof value.extension === "string" &&
    (value.category === "syllabus" ||
      value.category === "studyMaterial" ||
      value.category === "previousPapers")
  );
}

function isUploadedFileArray(value: unknown): value is UploadedFile[] {
  return Array.isArray(value) && value.every(isUploadedFile);
}

function isJobContextData(value: unknown): value is JobContextData {
  return (
    isRecord(value) &&
    typeof value.clientJobId === "string" &&
    isUploadedFileArray(value.uploadedSyllabus) &&
    isUploadedFileArray(value.uploadedMaterial) &&
    isUploadedFileArray(value.uploadedPrevious) &&
    typeof value.normalizedSyllabusText === "string" &&
    typeof value.hoursLeft === "number" &&
    isModelType(value.modelType) &&
    isCustomProviderConfig(value.customConfig) &&
    typeof value.examDate === "string" &&
    typeof value.youtubeUrlsInput === "string"
  );
}

function readPersistedStrategyJob(userId: string): PersistedStrategyJob | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    const raw = sessionStorage.getItem(ACTIVE_STRATEGY_JOB_KEY);
    if (!raw) {
      return null;
    }

    const parsed = JSON.parse(raw) as unknown;
    if (
      !isRecord(parsed) ||
      typeof parsed.jobId !== "string" ||
      typeof parsed.userId !== "string" ||
      typeof parsed.createdAt !== "number" ||
      !isJobContextData(parsed.context)
    ) {
      sessionStorage.removeItem(ACTIVE_STRATEGY_JOB_KEY);
      return null;
    }

    if (parsed.userId !== userId || Date.now() - parsed.createdAt > RESUMABLE_JOB_MAX_AGE_MS) {
      sessionStorage.removeItem(ACTIVE_STRATEGY_JOB_KEY);
      return null;
    }

    return {
      jobId: parsed.jobId,
      userId: parsed.userId,
      createdAt: parsed.createdAt,
      context: parsed.context,
    };
  } catch {
    sessionStorage.removeItem(ACTIVE_STRATEGY_JOB_KEY);
    return null;
  }
}

function persistStrategyJob(jobId: string, userId: string, context: JobContextData): void {
  if (typeof window === "undefined") {
    return;
  }

  sessionStorage.setItem(
    ACTIVE_STRATEGY_JOB_KEY,
    JSON.stringify({
      jobId,
      userId,
      createdAt: Date.now(),
      context,
    } satisfies PersistedStrategyJob),
  );
}

function clearPersistedStrategyJob(): void {
  if (typeof window === "undefined") {
    return;
  }

  sessionStorage.removeItem(ACTIVE_STRATEGY_JOB_KEY);
}

export function UploadForm() {
  const router = useRouter();
  const { user } = useAuth();

  const [syllabusFiles, setSyllabusFiles] = useState<File[]>([]);
  const [syllabusTextInput, setSyllabusTextInput] = useState("");
  const [studyMaterialFiles, setStudyMaterialFiles] = useState<File[]>([]);
  const [previousPaperFiles, setPreviousPaperFiles] = useState<File[]>([]);
  const [hoursLeft, setHoursLeft] = useState<number>(6);
  const [examDate, setExamDate] = useState("");
  const [youtubeUrlsInput, setYoutubeUrlsInput] = useState("");

  const [modelType, setModelType] = useState<ModelType>("gemini");
  const [customConfig, setCustomConfig] = useState<CustomProviderConfig>({
    baseUrl: "",
    apiKey: "",
    modelName: "",
  });

  const [loading, setLoading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [progressStage, setProgressStage] = useState<ProgressStage>("idle");
  const [error, setError] = useState<string | null>(null);
  const [resumeMessage, setResumeMessage] = useState<string | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);

  const jobContextRef = useRef<JobContext>(null);
  const completedJobIdsRef = useRef(new Set<string>());

  const getStrategyJobToken = useCallback(async () => {
    if (!user) {
      throw new Error("Not authenticated");
    }

    return user.getIdToken();
  }, [user]);

  const { job, isPolling, error: jobError } = useStrategyJob({
    jobId: activeJobId,
    getIdToken: getStrategyJobToken,
  });

  const animateProgressTo = useCallback(async (target: number, durationMs = 600) => {
    const start = uploadProgress;
    const delta = Math.max(0, target - start);
    if (!delta) {
      return;
    }

    const startTs = Date.now();
    await new Promise<void>((resolve) => {
      const timer = setInterval(() => {
        const elapsed = Date.now() - startTs;
        const ratio = Math.min(1, elapsed / durationMs);
        const next = Math.round(start + delta * ratio);
        setUploadProgress(next);
        if (ratio >= 1) {
          clearInterval(timer);
          resolve();
        }
      }, 40);
    });
  }, [uploadProgress]);

  const triggerStrategyJobRun = useCallback(async (jobId: string, context: JobContextData) => {
    if (!user) {
      throw new Error("You must be signed in to generate a session.");
    }

    const token = await user.getIdToken();
    const response = await fetch("/api/generate-strategy/jobs/run", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jobId,
        request: {
          clientJobId: context.clientJobId,
          hoursLeft: context.hoursLeft,
          syllabusFiles: context.uploadedSyllabus,
          syllabusTextInput: context.normalizedSyllabusText,
          studyMaterialFiles: context.uploadedMaterial,
          previousPaperFiles: context.uploadedPrevious,
          modelType: context.modelType,
          modelConfig: context.modelType === "custom" ? context.customConfig : null,
        },
      }),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: "Unable to run strategy job" }));
      throw new Error(String(errorData.error || "Unable to run strategy job"));
    }
  }, [user]);

  useEffect(() => {
    if (!user || activeJobId || jobContextRef.current) {
      return;
    }

    const persisted = readPersistedStrategyJob(user.uid);
    if (!persisted) {
      return;
    }

    jobContextRef.current = persisted.context;
    setResumeMessage("Recovered your in-progress generation.");
    setLoading(true);
    setProgressStage("extracting");
    setUploadProgress(35);
    setActiveJobId(persisted.jobId);

    void triggerStrategyJobRun(persisted.jobId, persisted.context).catch((runError) => {
      const message = runError instanceof Error ? runError.message : "Unable to resume session generation.";
      setError(message);
      setLoading(false);
    });
  }, [activeJobId, triggerStrategyJobRun, user]);

  // Update progress UI from hook state
  useEffect(() => {
    if (job && isPolling) {
      setProgressStage(JOB_STAGE_TO_UI[job.stage]);
      const cappedProgress = Math.min(99, Math.max(35, job.progress));
      setUploadProgress((current) => Math.max(current, cappedProgress));
    }
  }, [job, isPolling]);

  // Handle job completion
  useEffect(() => {
    if (!job || job.stage !== "complete" || !job.strategy) {
      return;
    }

    const completedJobId = job.id;
    if (completedJobIdsRef.current.has(completedJobId)) {
      return;
    }

    completedJobIdsRef.current.add(completedJobId);

    const context = jobContextRef.current;
    if (!context || !job.strategy) {
      completedJobIdsRef.current.delete(completedJobId);
      return;
    }

    const strategyResult = job.strategy as StrategyResult;

    async function finishJob() {
      if (!user || !context) {
        return;
      }

      const data: GenerateStrategyApiResponse = { strategy: strategyResult };
      const {
        uploadedSyllabus,
        uploadedMaterial,
        uploadedPrevious,
        normalizedSyllabusText,
        hoursLeft: jobHoursLeft,
        modelType: jobModelType,
        customConfig: jobCustomConfig,
        examDate: jobExamDate,
        youtubeUrlsInput: jobYoutubeUrlsInput,
      } = context;

      try {
        const strategyId = await createStrategy({
          uid: user.uid,
          strategy: data.strategy,
          hoursLeft: jobHoursLeft,
          modelType: jobModelType,
          syllabusFiles: uploadedSyllabus,
          studyMaterialFiles: uploadedMaterial,
          previousPaperFiles: uploadedPrevious,
        });

        const subjectName = deriveSubjectName(data.strategy, uploadedSyllabus);
        await createStudySession({
          userId: user.uid,
          strategyId,
          subjectName,
          syllabusFiles: uploadedSyllabus,
          materialFiles: uploadedMaterial,
          generatedStrategy: data.strategy,
          examDate: jobExamDate || null,
        });

        const youtubeUrls = jobYoutubeUrlsInput
          .split(/\n|,/)
          .map((item) => item.trim())
          .filter((item) => item.startsWith("http"));

        try {
          const sourceIndexResponse = await fetch("/api/sources/index", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${await user.getIdToken()}`,
            },
            body: JSON.stringify({
              files: [...uploadedSyllabus, ...uploadedMaterial, ...uploadedPrevious],
              syllabusTextInput: normalizedSyllabusText,
              youtubeUrls,
            }),
          });

          if (sourceIndexResponse.ok) {
            const indexedPayload = (await sourceIndexResponse.json()) as SourceIndexResponse;

            for (const source of indexedPayload.sources) {
              const upsertResult = await upsertStudySource(user.uid, strategyId, {
                id: source.id,
                type: source.type,
                title: source.title,
                status: source.status,
                enabled: source.enabled,
                fileUrl: source.fileUrl,
                youtubeUrl: source.youtubeUrl,
                websiteUrl: source.websiteUrl,
                videoId: source.videoId,
                aiGeneratedTranscript: source.aiGeneratedTranscript,
                transcriptSource: source.transcriptSource,
                videoLanguage: source.videoLanguage,
                translatedToEnglish: source.translatedToEnglish,
                chunkCount: source.chunkCount,
                errorMessage: source.errorMessage,
              });
              if (!upsertResult.success) {
                console.error("[UploadForm] upsertStudySource failed:", upsertResult.error);
              }
            }

            const chunkResult = await replaceIndexedChunks(
              user.uid,
              strategyId,
              indexedPayload.chunks.map((chunk) => ({
                sourceId: chunk.sourceId,
                text: chunk.text,
                sourceType: chunk.sourceType,
                sourceName: chunk.sourceName,
                sourceYear: chunk.sourceYear,
                section: chunk.section,
              })),
            );
            if (!chunkResult.success) {
              console.error("[UploadForm] replaceIndexedChunks failed:", chunkResult.error);
            }
          }
        } catch {
          // best-effort indexing; app can fallback to on-demand parsing
        }

        const fileSignature = `${STUDY_CACHE_SCHEMA_VERSION}:${uploadedSyllabus
          .concat(uploadedMaterial, uploadedPrevious)
          .map((file) => file.url)
          .join("|")}`;

        const topTopics = [...data.strategy.topics]
          .sort((a, b) => {
            const scoreA = a.examLikelihoodScore ?? 0;
            const scoreB = b.examLikelihoodScore ?? 0;
            if (scoreA !== scoreB) {
              return scoreB - scoreA;
            }

            const priorityRank = { high: 3, medium: 2, low: 1 } as const;
            return priorityRank[b.priority] - priorityRank[a.priority];
          })
          .slice(0, 3);

        void Promise.allSettled(
          topTopics.map(async (topic) => {
            const authToken = await user.getIdToken();
            const precomputeResponse = await fetch("/api/study/topic", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${authToken}`,
              },
              body: JSON.stringify({
                topic: topic.title,
                priority: topic.priority,
                outlineOnly: false,
                files: [...uploadedSyllabus, ...uploadedMaterial, ...uploadedPrevious],
                modelType: "gemini",
                currentChapter: topic.chapterTitle,
                examTimeRemaining: `${jobHoursLeft}h`,
                studyMode: "precompute",
                examMode: false,
                userIntent: "precompute top-priority topic summary",
                userId: user.uid,
                strategyId,
              }),
            });

            if (!precomputeResponse.ok) {
              return;
            }

            const precomputed = await precomputeResponse.json();
            const modelCache = FAST_MODEL;
            const learnNowSeed = Array.isArray(precomputed?.whatToLearn)
              ? precomputed.whatToLearn[0]
              : undefined;

            if (!isFallbackLikeTopicPayload(precomputed)) {
              await Promise.all([
                saveStudyTopicCache(user.uid, strategyId, topic.slug, {
                  signature: fileSignature,
                  schemaVersion: STUDY_CACHE_SCHEMA_VERSION,
                  generatedAt: new Date().toISOString(),
                  content: precomputed,
                }),
                saveTopicCacheToSession(user.uid, strategyId, topic.slug, {
                  signature: fileSignature,
                  schemaVersion: STUDY_CACHE_SCHEMA_VERSION,
                  model: modelCache,
                  content: precomputed,
                }).then((result) => {
                  if (!result.success) {
                    console.error("[UploadForm] saveTopicCacheToSession failed:", result.error);
                  }
                }),
              ]);
            }

            if (typeof learnNowSeed === "string" && learnNowSeed.trim()) {
              const learnResponse = await fetch("/api/study/learn-item", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${authToken}`,
                },
                body: JSON.stringify({
                  topic: topic.title,
                  item: learnNowSeed,
                  files: [...uploadedSyllabus, ...uploadedMaterial, ...uploadedPrevious],
                  modelType: "gemini",
                  currentChapter: topic.chapterTitle,
                  examTimeRemaining: `${jobHoursLeft}h`,
                  studyMode: "precompute",
                  examMode: false,
                  userIntent: "precompute learn-now answer",
                  userId: user.uid,
                  strategyId,
                }),
              });

              if (learnResponse.ok) {
                const learnNowAnswer = await learnResponse.json();
                const answerCacheKey = `${topic.slug}:${learnNowSeed}`;

                if (isFallbackLikeLearnPayload(learnNowAnswer)) {
                  return;
                }

                const answerResult = await saveStudyAnswerCacheToSession(
                  user.uid,
                  strategyId,
                  answerCacheKey,
                  {
                    signature: fileSignature,
                    schemaVersion: STUDY_CACHE_SCHEMA_VERSION,
                    model: modelCache,
                    item: learnNowSeed,
                    answer: {
                      conceptExplanation: String(learnNowAnswer.conceptExplanation ?? ""),
                      example: String(learnNowAnswer.example ?? ""),
                      examTip: String(learnNowAnswer.examTip ?? ""),
                      typicalExamQuestion: String(learnNowAnswer.typicalExamQuestion ?? ""),
                      fullAnswer: String(learnNowAnswer.fullAnswer ?? ""),
                      confidence:
                        learnNowAnswer.confidence === "high" ||
                        learnNowAnswer.confidence === "medium" ||
                        learnNowAnswer.confidence === "low"
                          ? learnNowAnswer.confidence
                          : "low",
                      citations: Array.isArray(learnNowAnswer.citations)
                        ? learnNowAnswer.citations.map(
                            (citation: {
                              sourceType?: string;
                              sourceName?: string;
                              sourceYear?: string;
                              importanceLevel?: string;
                            }) => ({
                              sourceType: String(citation.sourceType ?? "Study Material"),
                              sourceName: String(citation.sourceName ?? "Uploaded Material"),
                              sourceYear: citation.sourceYear,
                              importanceLevel: String(citation.importanceLevel ?? "SUPPORTING"),
                            }),
                          )
                        : [],
                    },
                  },
                );
                if (!answerResult.success) {
                  console.error("[UploadForm] saveStudyAnswerCacheToSession failed:", answerResult.error);
                }
              }
            }
          }),
        );

        await animateProgressTo(100, 500);
        setProgressStage("done");
        clearPersistedStrategyJob();

        const studyModelContext =
          jobModelType === "custom"
            ? {
                modelType: "custom" as const,
                modelConfig: jobCustomConfig,
              }
            : {
                modelType: "gemini" as const,
              };

        if (typeof window !== "undefined") {
          sessionStorage.setItem(`study-model:${strategyId}`, JSON.stringify(studyModelContext));
        }

        router.push(`/dashboard?id=${strategyId}`);
      } catch (caughtError) {
        completedJobIdsRef.current.delete(completedJobId);
        const message =
          caughtError instanceof Error ? caughtError.message : "Failed to generate session.";
        setError(message);
        setLoading(false);
      }
    }

    void finishJob();
  }, [animateProgressTo, job, user, router]);

  // Handle job failure from hook
  useEffect(() => {
    if (jobError) {
      clearPersistedStrategyJob();
      jobContextRef.current = null;
      setError(jobError);
      setLoading(false);
      setActiveJobId(null);
    }
  }, [jobError]);

  const uploadStep = useMemo(() => {
    const hasSyllabus = syllabusFiles.length > 0 || syllabusTextInput.trim().length > 0;
    const hasStudyMaterial = studyMaterialFiles.length > 0;
    if (!hasSyllabus || !hasStudyMaterial) return 1;
    if (hoursLeft <= 0) return 2;
    return 3;
  }, [syllabusFiles.length, syllabusTextInput, studyMaterialFiles.length, hoursLeft]);

  async function handleGenerateStrategy() {
    setError(null);
    setResumeMessage(null);
    setUploadProgress(0);
    setProgressStage("idle");
    setActiveJobId(null);
    jobContextRef.current = null;
    clearPersistedStrategyJob();

    const normalizedSyllabusText = syllabusTextInput.trim();

    if ((!syllabusFiles.length && !normalizedSyllabusText) || !studyMaterialFiles.length || !hoursLeft) {
      setError("Please provide syllabus file(s) or syllabus text, one study material file, and hours left.");
      return;
    }

    const invalid = ensureSupportedFiles([...syllabusFiles, ...studyMaterialFiles, ...previousPaperFiles]);
    if (invalid.length) {
      setError(`Unsupported format found: ${invalid.join(", ")}. Supported: PDF, DOCX, PPT, PPTX.`);
      return;
    }

    if (modelType === "custom") {
      if (!customConfig.baseUrl || !customConfig.apiKey || !customConfig.modelName) {
        setError("Please fill all custom model fields.");
        return;
      }
    }

    setLoading(true);

    try {
      if (!user) {
        throw new Error("You must be signed in to generate a session.");
      }

      setProgressStage("uploading");

      const progressBySection = {
        syllabus: syllabusFiles.length ? 0 : 100,
        material: studyMaterialFiles.length ? 0 : 100,
        previous: previousPaperFiles.length ? 0 : 100,
      };

      const updateOverallProgress = () => {
        const total = progressBySection.syllabus + progressBySection.material + progressBySection.previous;
        const uploadPhaseProgress = Math.round((total / 3) * 0.3);
        setUploadProgress((current) => Math.max(current, uploadPhaseProgress));
      };

      const [uploadedSyllabus, uploadedMaterial, uploadedPrevious] = await Promise.all([
        uploadCollection(syllabusFiles, `users/${user.uid}/syllabus`, "syllabus", (progress) => {
          progressBySection.syllabus = progress;
          updateOverallProgress();
        }),
        uploadCollection(
          studyMaterialFiles,
          `users/${user.uid}/study-material`,
          "studyMaterial",
          (progress) => {
            progressBySection.material = progress;
            updateOverallProgress();
          },
        ),
        uploadCollection(
          previousPaperFiles,
          `users/${user.uid}/previous-papers`,
          "previousPapers",
          (progress) => {
            progressBySection.previous = progress;
            updateOverallProgress();
          },
        ),
      ]);

      setProgressStage("extracting");
      await animateProgressTo(45, 500);

      setProgressStage("analyzing");
      await animateProgressTo(60, 500);

      setProgressStage("strategy");
      await animateProgressTo(72, 450);

      const clientJobId = `cj_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const token = await user.getIdToken();

      const jobResponse = await fetch("/api/generate-strategy/jobs", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          clientJobId,
          hoursLeft,
          syllabusFiles: uploadedSyllabus,
          syllabusTextInput: normalizedSyllabusText,
          studyMaterialFiles: uploadedMaterial,
          previousPaperFiles: uploadedPrevious,
          modelType,
          modelConfig: modelType === "custom" ? customConfig : null,
        }),
      });

      if (!jobResponse.ok) {
        const errorData = await jobResponse.json().catch(() => ({ error: "Failed to start session generation" }));
        throw new Error(errorData.error || "Failed to start session generation");
      }

      const createdJob = (await jobResponse.json()) as CreateStrategyJobApiResponse;

      const jobContext: JobContextData = {
        clientJobId,
        uploadedSyllabus,
        uploadedMaterial,
        uploadedPrevious,
        normalizedSyllabusText,
        hoursLeft,
        modelType,
        customConfig,
        examDate,
        youtubeUrlsInput,
      };

      jobContextRef.current = jobContext;
      persistStrategyJob(createdJob.jobId, user.uid, jobContext);

      setActiveJobId(createdJob.jobId);
      void triggerStrategyJobRun(createdJob.jobId, jobContext).catch((runError) => {
        const message = runError instanceof Error ? runError.message : "Unable to start session generation.";
        setError(message);
        setLoading(false);
      });
    } catch (caughtError) {
      const message =
        caughtError instanceof Error ? caughtError.message : "Failed to generate session.";
      setError(message);
      setLoading(false);
    }
  }

  const isJobRunning = loading || isPolling;
  const showRetry = Boolean(error && !isJobRunning && activeJobId);

  return (
    <Card className="w-full max-w-2xl bg-white/5 border border-white/10 backdrop-blur-xl shadow-2xl rounded-3xl">
      <CardHeader>
        <CardTitle className="text-white text-2xl">Upload & Generate</CardTitle>
        {/* 3-step UX progress indicator */}
        <div className="flex items-center gap-1 pt-3">
          {(
            [
              { step: 1, label: "Upload Files" },
              { step: 2, label: "Configure" },
              { step: 3, label: "Generate" },
            ] as const
          ).flatMap(({ step, label }, idx) => {
            const pill = (
              <div
                key={step}
                className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-all ${
                  uploadStep === step
                    ? "bg-orange-500 text-white shadow-[0_0_12px_rgba(249,115,22,0.3)]"
                    : uploadStep > step
                      ? "bg-white/8 text-neutral-300 border border-white/15"
                      : "bg-white/5 text-neutral-500 border border-white/10"
                }`}
              >
                <span
                  className={`text-[10px] flex-shrink-0 w-4 h-4 rounded-full flex items-center justify-center ${uploadStep > step ? "bg-white/20" : ""}`}
                >
                  {uploadStep > step ? "✓" : step}
                </span>
                <span className="hidden sm:inline">{label}</span>
              </div>
            );
            if (idx < 2) {
              return [
                pill,
                <div
                  key={`line-${step}`}
                  className={`flex-1 h-px ${uploadStep > step ? "bg-white/30" : "bg-white/10"}`}
                />,
              ];
            }
            return [pill];
          })}
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        <FileUploadGroup
          title="Syllabus Files"
          helperText="Supported: PDF, DOCX, PPT, PPTX"
          files={syllabusFiles}
          required
          onFilesAdd={(files) => setSyllabusFiles((current) => [...current, ...files])}
          onFileRemove={(index) =>
            setSyllabusFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))
          }
        />

        <div className="space-y-2">
          <label className="text-sm text-neutral-300 font-medium">Or paste syllabus text (optional)</label>
          <textarea
            value={syllabusTextInput}
            onChange={(event) => setSyllabusTextInput(event.target.value)}
            placeholder="Paste chapter list / syllabus outline here..."
            rows={5}
            className="w-full rounded-2xl border border-white/10 bg-black/30 px-3 py-3 text-sm text-white outline-none transition focus:border-white/30 placeholder:text-neutral-500"
          />
          <p className="text-xs text-neutral-400">
            Use this if you do not have a syllabus file. You can also combine both for better extraction.
          </p>
        </div>

        <FileUploadGroup
          title="Study Material Files"
          helperText="Supported: PDF, DOCX, PPT, PPTX"
          files={studyMaterialFiles}
          required
          onFilesAdd={(files) => setStudyMaterialFiles((current) => [...current, ...files])}
          onFileRemove={(index) =>
            setStudyMaterialFiles((current) =>
              current.filter((_, itemIndex) => itemIndex !== index)
            )
          }
        />

        <FileUploadGroup
          title="Previous Year Papers (Optional)"
          helperText="Supported: PDF, DOCX, PPT, PPTX"
          files={previousPaperFiles}
          onFilesAdd={(files) => setPreviousPaperFiles((current) => [...current, ...files])}
          onFileRemove={(index) =>
            setPreviousPaperFiles((current) =>
              current.filter((_, itemIndex) => itemIndex !== index)
            )
          }
        />

        <div className="space-y-2">
          <label className="text-sm text-neutral-300 font-medium">Hours left before exam</label>
          <input
            type="number"
            min={1}
            value={hoursLeft}
            onChange={(event) => setHoursLeft(Number(event.target.value))}
            className="h-11 w-full rounded-2xl border border-white/10 bg-black/30 px-3 text-sm text-white outline-none transition focus:border-white/30"
          />
        </div>

        <div className="space-y-2">
          <label className="text-sm text-neutral-300 font-medium">Exam date (optional)</label>
          <input
            type="date"
            value={examDate}
            onChange={(event) => setExamDate(event.target.value)}
            className="h-11 w-full rounded-2xl border border-white/10 bg-black/30 px-3 text-sm text-white outline-none transition focus:border-white/30"
          />
        </div>

        <div className="space-y-2">
          <label className="text-sm text-neutral-300 font-medium">YouTube links (optional)</label>
          <textarea
            value={youtubeUrlsInput}
            onChange={(event) => setYoutubeUrlsInput(event.target.value)}
            placeholder="Paste one YouTube URL per line"
            rows={3}
            className="w-full rounded-2xl border border-white/10 bg-black/30 px-3 py-3 text-sm text-white outline-none transition focus:border-white/30 placeholder:text-neutral-500"
          />
          <p className="text-xs text-neutral-400">Videos with captions will be added as study context automatically.</p>
        </div>

        <ModelSwitcher
          modelType={modelType}
          customConfig={customConfig}
          onModelTypeChange={setModelType}
          onCustomConfigChange={setCustomConfig}
        />

        {error ? <p className="text-sm text-red-300">{error}</p> : null}
        {resumeMessage && !error ? <p className="text-sm text-emerald-300">{resumeMessage}</p> : null}

        {isJobRunning ? (
          <div className="space-y-2">
            <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden relative">
              <div
                className="h-full bg-orange-500 transition-all duration-300"
                style={{ width: `${uploadProgress}%` }}
              />
              <div className="absolute inset-0 -translate-x-full animate-[shimmer_1.4s_infinite] bg-gradient-to-r from-transparent via-white/20 to-transparent" />
            </div>
            <p className="text-xs text-neutral-400">
              {STAGE_LABELS[progressStage]} {uploadProgress}%
            </p>
          </div>
        ) : null}

        {showRetry ? (
          <Button
            type="button"
            size="lg"
            onClick={() => {
              setError(null);
              setActiveJobId(null);
              void handleGenerateStrategy();
            }}
            className="w-full rounded-2xl bg-orange-500 hover:bg-orange-400 text-white py-6 font-medium shadow-[0_0_20px_rgba(249,115,22,0.25)] hover:shadow-[0_0_30px_rgba(249,115,22,0.45)] transition-all"
          >
            Retry Generation
          </Button>
        ) : (
          <Button
            type="button"
            size="lg"
            disabled={isJobRunning}
            onClick={handleGenerateStrategy}
            className="w-full rounded-2xl bg-orange-500 hover:bg-orange-400 text-white py-6 font-medium shadow-[0_0_20px_rgba(249,115,22,0.25)] hover:shadow-[0_0_30px_rgba(249,115,22,0.45)] transition-all"
          >
            {isJobRunning ? "Uploading & Generating..." : "Generate Session"}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
