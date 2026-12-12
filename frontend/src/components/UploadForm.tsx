"use client";

import { getDownloadURL, ref, uploadBytesResumable } from "firebase/storage";
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Circle,
  Clock3,
  Files,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import glass from "@/app/glass.module.css";
import { useAuth } from "@/components/AuthProvider";
import { FileUploadGroup } from "@/components/FileUploadGroup";
import {
  enabledStudyFiles,
  formatExamTimeRemaining,
  getStudySignature,
  requestStudy,
  setStudyModelPayload,
  STUDY_CACHE_SCHEMA_VERSION,
  type LearnItemApiResponse,
  type SourceIndexResponse,
  type StudyContext,
  type StudyModelPayload,
  type TopicStudyApiResponse,
} from "@/components/hooks/study-types";
import { useStrategyJob, type StrategyJobStage } from "@/components/hooks/use-strategy-job";
import { ModelSwitcher } from "@/components/ModelSwitcher";
import { Button } from "@/components/ui/button";
import {
  FAST_MODEL,
  type CustomProviderConfig,
  type FileCategory,
  type ModelType,
  type StrategyResult,
  type UploadedFile,
} from "@/lib/ai/types";
import { getFirebaseStorage } from "@/lib/firebase";
import { replaceIndexedChunks } from "@/lib/firestore/chunks";
import { upsertStudySource } from "@/lib/firestore/sources";
import { createStrategy, saveStudyTopicCache } from "@/lib/firestore/strategies";
import { saveStudyAnswerCacheToSession } from "@/lib/firestore/study-sessions";
import { getUserPreferences } from "@/lib/firestore/user-preferences";
import {
  extractYouTubeVideoId,
  isValidModelBaseUrl,
  MAX_FILE_BYTES,
  MAX_FILES_PER_CATEGORY,
  MAX_LINKS,
  MAX_TEXT_INPUT_LENGTH,
  validateStrategyRequest,
} from "@/lib/server/strategy-request-validation";
import { isFallbackLikeLearnPayload, isFallbackLikeTopicPayload } from "@/lib/study/fallback-detection";

type StrategyRequest = {
  clientJobId: string;
  hoursLeft: number;
  syllabusFiles: UploadedFile[];
  syllabusTextInput: string;
  studyMaterialFiles: UploadedFile[];
  previousPaperFiles: UploadedFile[];
  modelType: ModelType;
};

type PendingJob = {
  jobId: string;
  examDate: string;
  youtubeUrls: string[];
  request?: StrategyRequest;
};

const JOB_KEY = "kalexam:active-strategy-job";
const JOB_LABEL: Record<StrategyJobStage, string> = {
  queued: "Waiting to start",
  extracting_text: "Reading your materials",
  analyzing_chapters: "Matching notes to chapters",
  generating_strategy: "Prioritizing topics",
  preparing_study_content: "Organizing your plan",
  complete: "Plan ready",
  failed: "Generation stopped",
};

const STAGES = {
  idle: "",
  uploading: "Uploading your files",
  starting: "Connecting to your session",
  running: "Building your study plan",
  saving: "Saving your study plan",
  indexing: "Preparing sources for study",
  done: "Opening your plan",
};

const field = "w-full min-w-0 rounded-xl border border-white/15 bg-black/25 px-3 py-2.5 text-base text-white placeholder:text-neutral-500 focus:border-orange-400 focus:outline-none sm:text-sm";
const primary = `${glass.primary} min-h-11 rounded-full px-5 font-semibold`;

function videoLinks(input: string): string[] {
  return [...new Set(input.split(/[\s,]+/).filter(Boolean).map((link) => {
    const id = extractYouTubeVideoId(link);
    return id ? `https://www.youtube.com/watch?v=${id}` : "";
  }))];
}

// Keep keys, signed download URLs and syllabus content out of browser storage.
function rememberJob(userId: string, job: PendingJob | null): void {
  try {
    if (!job?.jobId) {
      sessionStorage.removeItem(JOB_KEY);
      return;
    }
    const { jobId, examDate, youtubeUrls } = job;
    sessionStorage.setItem(JOB_KEY, JSON.stringify({
      userId, jobId, examDate, youtubeUrls, createdAt: Date.now(),
    }));
  } catch {
    if (job) toast.warning("Keep this tab open. Your browser has disabled session recovery.");
  }
}

function readJob(userId: string): PendingJob | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(JOB_KEY) ?? "null");
    if (!saved || saved.userId !== userId || typeof saved.createdAt !== "number" ||
        Date.now() - saved.createdAt > 6 * 60 * 60 * 1000 || typeof saved.jobId !== "string" ||
        !/^[a-zA-Z0-9_-]+$/.test(saved.jobId)) return null;
    const examDate = saved.examDate ?? saved.context?.examDate;
    const links = saved.youtubeUrls ?? saved.context?.youtubeUrlsInput;
    return {
      jobId: saved.jobId,
      examDate: typeof examDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(examDate) ? examDate : "",
      youtubeUrls: videoLinks(String(links ?? "")).filter(Boolean).slice(0, MAX_LINKS),
    };
  } catch {
    return null;
  }
}

async function uploadFiles(
  files: File[],
  category: FileCategory,
  folder: string,
  signal: AbortSignal,
  onBytes: (bytes: number) => void,
): Promise<UploadedFile[]> {
  const uploaded: UploadedFile[] = [];
  for (const file of files) {
    signal.throwIfAborted();
    const path = `${folder}/${crypto.randomUUID()}_${file.name}`;
    const task = uploadBytesResumable(ref(getFirebaseStorage(), path), file);
    const cancel = () => task.cancel();
    signal.addEventListener("abort", cancel);
    let transferred = 0;
    const unsubscribe = task.on("state_changed", ({ bytesTransferred }) => {
      onBytes(bytesTransferred - transferred);
      transferred = bytesTransferred;
    });
    try {
      const snapshot = await task;
      uploaded.push({
        name: file.name,
        type: file.type,
        extension: file.name.split(".").pop()!.toLowerCase(),
        category,
        url: await getDownloadURL(snapshot.ref),
      });
    } finally {
      unsubscribe();
      signal.removeEventListener("abort", cancel);
    }
  }
  return uploaded;
}

async function precomputeTopics(
  context: Omit<StudyContext, "topic">,
  strategy: StrategyResult,
  signature: string,
): Promise<void> {
  const { uid, strategyId, model } = context;
  const priority = { high: 3, medium: 2, low: 1 };
  const top = [...strategy.topics].sort((a, b) =>
    (b.examLikelihoodScore ?? 0) - (a.examLikelihoodScore ?? 0) || priority[b.priority] - priority[a.priority],
  ).slice(0, 3);
  const cache = { signature, schemaVersion: STUDY_CACHE_SCHEMA_VERSION };
  const defaultModel = model.modelConfig?.modelName ?? FAST_MODEL;
  await Promise.allSettled(top.map(async (topic) => {
    const study = { ...context, topic: topic.title, currentChapter: topic.chapterTitle };
    const content = await requestStudy<TopicStudyApiResponse>(study, "topic", {
      priority: topic.priority, outlineOnly: false, studyMode: "precompute", userIntent: "precompute top-priority topic summary",
    });
    if (content.routingMeta?.fallbackTriggered || isFallbackLikeTopicPayload(content)) return;
    await saveStudyTopicCache(uid, strategyId, topic.slug, { ...cache, content, generatedAt: new Date().toISOString() });
    const item = content.whatToLearn?.[0];
    if (!item?.trim()) return;
    const answer = await requestStudy<LearnItemApiResponse>(study, "learn-item", {
      item, studyMode: "precompute", userIntent: "precompute learn-now answer",
    });
    if (!answer.fullAnswer?.trim() || answer.routingMeta?.fallbackTriggered || isFallbackLikeLearnPayload(answer)) return;
    await saveStudyAnswerCacheToSession(uid, strategyId, `${topic.slug}:${item}`, {
      ...cache, item, answer, model: answer.routingMeta?.modelUsed ?? defaultModel,
    });
  }));
}

export function UploadForm(): React.JSX.Element | null {
  const router = useRouter();
  const { user } = useAuth();
  const uid = user?.uid;
  const [syllabusFiles, setSyllabusFiles] = useState<File[]>([]);
  const [syllabusText, setSyllabusText] = useState("");
  const [materials, setMaterials] = useState<File[]>([]);
  const [papers, setPapers] = useState<File[]>([]);
  const [hours, setHours] = useState<string | null>(null);
  const [examDate, setExamDate] = useState("");
  const [links, setLinks] = useState("");
  const [provider, setProvider] = useState<ModelType | null>(null);
  const [config, setConfig] = useState<CustomProviderConfig>({ baseUrl: "", apiKey: "", modelName: "" });

  const [stage, setStage] = useState<keyof typeof STAGES>("idle");
  const [progress, setProgress] = useState(0);
  const [pending, setPending] = useState<PendingJob | null>(() => user ? readJob(user.uid) : null);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  const modelType = provider ?? "gemini";
  const hoursLeft = Number(hours ?? "6");
  const youtubeUrls = videoLinks(links);
  const hasSyllabus = Boolean(syllabusFiles.length || syllabusText.trim());
  const now = new Date();
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

  useEffect(() => {
    if (!uid) return;
    // Strip credentials from the previous storage format on first visit.
    try {
      const raw = sessionStorage.getItem(JOB_KEY);
      if (raw && JSON.parse(raw)?.context) rememberJob(uid, readJob(uid));
    } catch {
      // Private browsing may block storage.
    }
    let disposed = false;
    async function loadDefaults(uid: string) {
      try {
        const prefs = await getUserPreferences(uid);
        if (disposed) return;
        if (Number.isFinite(prefs.defaultHoursLeft) && prefs.defaultHoursLeft > 0) {
          setHours((current) => current ?? String(prefs.defaultHoursLeft));
        }
        setProvider((current) => current ?? (prefs.defaultModelType === "custom" ? "custom" : "gemini"));
      } catch {
        // Keep the usable defaults if preferences are unavailable.
      }
    }
    void loadDefaults(uid);
    return () => {
      disposed = true;
      active.current?.abort();
    };
  }, [uid]);

  const job = useStrategyJob({
    jobId: stage === "running" ? pending?.jobId ?? null : null,
    getIdToken: async () => {
      if (!user) throw new Error("Sign in to continue.");
      return user.getIdToken();
    },
    onFailed: (message, terminal) => {
      active.current?.abort();
      if (terminal && pending?.request && user) {
        rememberJob(user.uid, null);
        setPending({ ...pending, jobId: "", request: { ...pending.request, clientJobId: crypto.randomUUID() } });
      }
      setStage("idle");
      setError(message);
    },
    onComplete: (strategy) => {
      if (pending?.request) void finish(pending, pending.request, strategy);
    },
  });

  if (!user) return null;

  async function headers(): Promise<Record<string, string>> {
    if (!user) throw new Error("Sign in to continue.");
    return { "Content-Type": "application/json", Authorization: `Bearer ${await user.getIdToken()}` };
  }

  async function finish(current: PendingJob, request: StrategyRequest, strategy: StrategyResult) {
    if (!user) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    const { uid } = user;
    const { syllabusFiles, studyMaterialFiles, previousPaperFiles, syllabusTextInput, hoursLeft, modelType } = request;
    const files = [...syllabusFiles, ...studyMaterialFiles, ...previousPaperFiles];
    const model: StudyModelPayload = modelType === "custom" ? { modelType, modelConfig: config } : { modelType };
    setStage("saving");
    setProgress(92);
    try {
      const { strategyId, created } = await createStrategy({
        uid, strategy, hoursLeft, modelType, syllabusFiles, studyMaterialFiles, previousPaperFiles,
        jobId: current.jobId,
        subjectName: syllabusFiles[0]?.name.replace(/\.[^.]+$/, "").trim() || strategy.chapters[0]?.chapterTitle || "New session",
        examDate: current.examDate || null,
      });
      if (signal.aborted) return;
      setStudyModelPayload(strategyId, model);
      if (created) {
        setStage("indexing");
        setProgress(96);
        try {
          const response = await fetch("/api/sources/index", {
            method: "POST",
            headers: await headers(),
            body: JSON.stringify({ files, syllabusTextInput, youtubeUrls: current.youtubeUrls }),
            signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
          });
          if (!response.ok) throw new Error();
          const { sources, chunks }: SourceIndexResponse = await response.json();
          if (signal.aborted) return;
          const result = await replaceIndexedChunks(uid, strategyId, chunks);
          if (!result.success) throw new Error();
          const writes = await Promise.all(sources.map((source) => upsertStudySource(uid, strategyId, source)));
          if (writes.some((write) => !write.success) || sources.some((source) => source.status === "error")) throw new Error();
          const enabled = enabledStudyFiles(files, sources);
          const signature = await getStudySignature(enabled, sources, model);
          if (signal.aborted) return;
          void precomputeTopics({
            uid, strategyId, model, hasSession: true, getAuthHeaders: headers,
            files: enabled,
            examTimeRemaining: formatExamTimeRemaining(current.examDate, hoursLeft),
          }, strategy, signature);
        } catch {
          if (signal.aborted) return;
          toast.warning("Plan saved. Some sources could not be prepared. Check Sources when you open a topic.");
        }
      }
      rememberJob(uid, null);
      setProgress(100);
      setStage("done");
      router.replace(`/dashboard?id=${encodeURIComponent(strategyId)}`);
    } catch {
      if (signal.aborted) return;
      setStage("idle");
      setError("Could not save the plan. Retry to finish saving without uploading your files again.");
    }
  }

  async function generate() {
    if (!user || stage !== "idle") return;
    setError("");
    const { uid } = user;
    const validConfig = isValidModelBaseUrl(config.baseUrl) && config.apiKey.trim() && config.modelName.trim();
    const configMessage = "Enter an HTTPS provider URL, API key and model name.";
    if (!pending) {
      if (!hasSyllabus) return setError("Add a syllabus file or paste your syllabus.");
      if (syllabusText.trim().length > MAX_TEXT_INPUT_LENGTH) return setError(`Shorten your syllabus to ${MAX_TEXT_INPUT_LENGTH.toLocaleString()} characters.`);
      if (!materials.length) return setError("Add at least one study material file.");
      if (!Number.isFinite(hoursLeft) || hoursLeft <= 0) return setError("Enter the hours you have to study.");
      if (examDate && examDate < today) return setError("Choose today or a future exam date.");
      if (youtubeUrls.includes("")) return setError("Use a full HTTPS YouTube video link for each video.");
      if (youtubeUrls.length > MAX_LINKS) return setError(`Add up to ${MAX_LINKS} YouTube videos.`);
      if (modelType === "custom" && !validConfig) return setError(configMessage);
    }

    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    let failure = "Could not upload your files. Check your connection and try again.";
    try {
      let current = pending;
      if (!current) {
        setStage("uploading");
        setProgress(0);
        const total = [...syllabusFiles, ...materials, ...papers].reduce((sum, file) => sum + file.size, 0);
        let transferred = 0;
        const onBytes = (count: number) => {
          transferred += count;
          if (!signal.aborted) setProgress(Math.round((transferred / total) * 30));
        };
        const [syllabus, study, previous] = await Promise.all([
          uploadFiles(syllabusFiles, "syllabus", `users/${uid}/syllabus`, signal, onBytes),
          uploadFiles(materials, "studyMaterial", `users/${uid}/study-material`, signal, onBytes),
          uploadFiles(papers, "previousPapers", `users/${uid}/previous-papers`, signal, onBytes),
        ]);
        if (signal.aborted) return;
        current = {
          jobId: "", examDate, youtubeUrls,
          request: {
            clientJobId: crypto.randomUUID(),
            syllabusFiles: syllabus, studyMaterialFiles: study, previousPaperFiles: previous,
            syllabusTextInput: syllabusText.trim(), hoursLeft, modelType,
          },
        };
        setPending(current);
      }

      setStage("starting");
      setProgress(30);
      failure = "Could not connect to your session. Check your connection and retry.";
      const auth = await headers();
      let request = current.request;
      if (!request) {
        const response = await fetch(`/api/generate-strategy/jobs?id=${encodeURIComponent(current.jobId)}&resume=1`, {
          headers: auth, signal, cache: "no-store",
        });
        if (response.status === 404) {
          rememberJob(uid, null);
          setPending(null);
          failure = "Your previous session has expired. Add files to start a new plan.";
        }
        if (!response.ok) throw new Error();
        const { job }: { job: { id: string; request?: StrategyRequest } } = await response.json();
        if (job.id !== current.jobId || !job.request) throw new Error();
        request = job.request;
        current = { ...current, request };
        setPending(current);
      }
      if (request.modelType === "custom" && !validConfig) {
        setStage("idle");
        setError("Re-enter your custom model details to resume. KalExam does not save your API key.");
        return;
      }

      const modelConfig = request.modelType === "custom" ? config : null;
      const validation = validateStrategyRequest({ ...request, modelConfig }, uid);
      if (validation || !request.modelType) {
        failure = validation ?? "This session cannot be recovered. Start a new plan.";
        throw new Error();
      }
      if (!current.jobId) {
        const response = await fetch("/api/generate-strategy/jobs", {
          method: "POST", headers: auth, body: JSON.stringify({ ...request, modelConfig }), signal,
        });
        const payload = await response.json();
        if (!response.ok || typeof payload.jobId !== "string" || !/^[a-zA-Z0-9_-]+$/.test(payload.jobId)) {
          if (typeof payload.error === "string") failure = payload.error;
          throw new Error();
        }
        current = { ...current, jobId: payload.jobId };
        setPending(current);
      }
      if (signal.aborted) return;
      rememberJob(uid, current);
      setStage("running");
      const run = await fetch("/api/generate-strategy/jobs/run", {
        method: "POST", headers: auth, signal,
        body: JSON.stringify({ jobId: current.jobId, request: { modelConfig } }),
      });
      if (!run.ok) throw new Error();
    } catch {
      if (signal.aborted) return;
      controller.abort();
      setStage("idle");
      setError(failure);
    }
  }

  if (stage !== "idle" || pending) {
    const percent = stage === "running" ? job?.progress ?? 35 : progress;
    return (
      <section className={`${glass.panel} mx-auto max-w-xl space-y-5 p-6 sm:mt-12 sm:p-8`}>
        <div className="flex items-center gap-3 text-orange-400">
          {stage !== "idle" ? <Loader2 className="motion-safe:animate-spin" /> : <RefreshCw />}
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            {stage !== "idle" ? "Creating your plan" : error ? "Continue your session" : "Resume your session?"}
          </h1>
        </div>
        {stage !== "idle" ? (
          <>
            <div role="status" className="flex items-center justify-between gap-2 text-sm text-neutral-300">
              <span>{job ? JOB_LABEL[job.stage] : STAGES[stage]}</span>
              <span className="tabular-nums">{percent}%</span>
            </div>
            <div role="progressbar" aria-label="Study plan generation" aria-valuenow={percent} className="h-2 overflow-hidden rounded-full bg-white/10">
              <div className="h-full bg-orange-400 motion-safe:transition-[width]" style={{ width: `${percent}%` }} />
            </div>
            <p className="text-sm text-neutral-400">
              {stage === "uploading" ? "Keep this tab open while your files upload." : "Your plan will open automatically when it’s ready."}
            </p>
          </>
        ) : (
          <form className="space-y-5" onSubmit={(event) => { event.preventDefault(); void generate(); }}>
            {error ? <p role="alert" className="text-sm text-amber-200">{error}</p> : (
              <p className="text-sm text-neutral-300">Your files are already uploaded. Pick up where you left off.</p>
            )}
            {pending?.request?.modelType === "custom" && (
              <ModelSwitcher customOnly modelType="custom" customConfig={config} onModelTypeChange={setProvider} onCustomConfigChange={setConfig} />
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" className={primary}>
                {pending?.jobId ? "Resume session" : "Retry generation"} <ArrowRight />
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="min-h-11"
                onClick={() => {
                  rememberJob(user.uid, null);
                  setPending(null);
                  setError("");
                }}
              >
                {materials.length ? "Edit details" : "Start over"}
              </Button>
            </div>
          </form>
        )}
      </section>
    );
  }

  return (
    <>
      <h1 className="text-[2rem] leading-tight font-semibold tracking-tight sm:text-4xl">New study plan</h1>
      <p className="mt-2 text-sm text-neutral-400 sm:text-base">Match your syllabus to your notes and prioritize topics for the time you have.</p>
      <form
        className="mt-7 grid items-start gap-5 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] lg:gap-6"
        onChange={() => setError("")}
        onSubmit={(event) => { event.preventDefault(); void generate(); }}
      >
        <section className={`${glass.panel} min-w-0 divide-y divide-white/10 px-5 sm:px-6`}>
          <div className="py-5">
            <h2 className="flex items-center gap-2 text-lg font-semibold"><Files className="size-5 text-orange-400" /> Study sources</h2>
            <p className="mt-1.5 text-sm text-neutral-400">
              PDF, DOCX, PPT or PPTX · {MAX_FILE_BYTES / 1024 ** 2} MB per file · {MAX_FILES_PER_CATEGORY} files per section
            </p>
          </div>

          <div className="space-y-3 py-5">
            <h3 className="font-medium">Syllabus</h3>
            <FileUploadGroup
              title="Syllabus files"
              helperText="Course outline or list of chapters"
              files={syllabusFiles}
              onChange={(files) => { setSyllabusFiles(files); setError(""); }}
            />
            <details className="group">
              <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1.5 text-sm text-neutral-300 hover:text-white">
                <ChevronDown className="size-4 group-open:rotate-180" />
                {syllabusText.trim() ? "Edit syllabus text" : "Or paste your syllabus"}
              </summary>
              <textarea
                aria-label="Syllabus text"
                value={syllabusText}
                onChange={(event) => setSyllabusText(event.target.value)}
                placeholder="Paste your chapters, units or syllabus outline…"
                rows={4}
                className={field}
              />
              <p className={syllabusText.trim().length > MAX_TEXT_INPUT_LENGTH ? "text-xs text-red-300" : "text-xs text-neutral-400"}>
                {syllabusText.trim().length.toLocaleString()} / {MAX_TEXT_INPUT_LENGTH.toLocaleString()} characters
              </p>
            </details>
          </div>

          <div className="space-y-3 py-5">
            <h3 className="font-medium">Study material</h3>
            <FileUploadGroup
              title="Study material files"
              helperText="Add at least one set of notes, slides or textbook chapters"
              files={materials}
              onChange={(files) => { setMaterials(files); setError(""); }}
            />
          </div>

          <details className="group py-4">
            <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 hover:text-orange-300">
              <span className="font-medium">Past papers &amp; YouTube</span>
              <span className="flex items-center gap-2 text-xs text-neutral-400">
                {papers.length || links.trim() ? `${papers.length + youtubeUrls.filter(Boolean).length} added` : "Optional"}
                <ChevronDown className="size-4 group-open:rotate-180" />
              </span>
            </summary>
            <div className="mt-3 space-y-5 pb-2">
              <FileUploadGroup title="Past exam papers" helperText="Past exam papers or question banks" files={papers} onChange={setPapers} />
              <div className="space-y-2">
                <label htmlFor="videos" className="block text-sm font-medium">YouTube videos</label>
                <textarea
                  id="videos"
                  value={links}
                  onChange={(event) => setLinks(event.target.value)}
                  placeholder="Paste one video link per line"
                  rows={3}
                  className={field}
                />
                <p className="text-xs text-neutral-400">Add up to {MAX_LINKS} videos for study sessions. Video processing may use Gemini, even with a custom model.</p>
              </div>
            </div>
          </details>
        </section>

        <section className={`${glass.panel} min-w-0 space-y-5 p-5 sm:p-6`}>
          <h2 className="flex items-center gap-2 text-lg font-semibold"><Clock3 className="size-5 text-orange-400" /> Plan settings</h2>
          <div className="space-y-2">
            <label htmlFor="hours" className="block text-sm font-medium">Hours available to study</label>
            <input
              id="hours"
              type="number"
              step="any"
              required
              min="0"
              value={hours ?? "6"}
              onChange={(event) => setHours(event.target.value)}
              className={field}
            />
          </div>
          <div className="min-w-0 space-y-2">
            <label htmlFor="exam-date" className="block text-sm font-medium">Exam date <span className="font-normal text-neutral-400">(optional)</span></label>
            <input
              id="exam-date"
              type="date"
              min={today}
              value={examDate}
              onChange={(event) => setExamDate(event.target.value)}
              className={field}
            />
          </div>
          <ModelSwitcher
            modelType={modelType}
            customConfig={config}
            onModelTypeChange={(value) => { setProvider(value); setError(""); }}
            onCustomConfigChange={setConfig}
          />

          <div className="space-y-4 border-t border-white/10 pt-5">
            <ul className="space-y-2 text-sm text-neutral-300" aria-live="polite">
              {[
                { ready: hasSyllabus, label: hasSyllabus ? "Syllabus added" : "Add a syllabus file or text" },
                { ready: materials.length > 0, label: materials.length ? `${materials.length} study file${materials.length === 1 ? "" : "s"} added` : "Add study material" },
              ].map(({ ready, label }) => (
                <li key={label} className="flex items-center gap-2">
                  {ready ? <CheckCircle2 className="size-4 text-orange-400" /> : <Circle className="size-4 text-neutral-500" />}
                  {label}
                </li>
              ))}
            </ul>
            {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
            <Button type="submit" className={`${primary} w-full`}>Generate study plan <ArrowRight /></Button>
          </div>
        </section>
      </form>
    </>
  );
}
