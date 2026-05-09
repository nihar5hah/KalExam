"use client";

import { Suspense, useCallback, useState } from "react";
import { toast } from "sonner";
import dynamic from "next/dynamic";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, X } from "lucide-react";
import { cn } from "@/lib/utils";

import { AuthenticatedNavBar } from "@/components/AuthenticatedNavBar";
import { MarkdownRenderer } from "@/components/MarkdownRenderer";
import { RequireAuth } from "@/components/RequireAuth";
import { StrategyRecoveryView } from "@/components/StrategyRecoveryView";
import { StudySourcesCard } from "@/components/study/StudySourcesCard";
import { StudyTopicHero } from "@/components/study/StudyTopicHero";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { TextShimmerWave } from "@/components/ui/text-shimmer-wave";
import { useAuth } from "@/components/AuthProvider";
import { SourceCitation } from "@/lib/ai/types";
import {
  recordAiTelemetryInSession,
  recordQuizAttemptInSession,
  saveStudyAnswerCacheToSession,
  getStudyAnswerCacheFromSession,
} from "@/lib/firestore/study-sessions";
import { FALLBACK_MESSAGE } from "@/lib/study/constants";
import { isFallbackLikeLearnPayload } from "@/lib/study/fallback-detection";
import {
  ERROR_TAXONOMY,
  FirestoreResult,
  classifyFirestoreError,
} from "@/lib/firestore/error-handling";

import { useModelSelection } from "@/components/hooks/use-model-selection";
import { useStudySession } from "@/components/hooks/use-study-session";
import { useStudySources } from "@/components/hooks/use-study-sources";
import { useStudyChat } from "@/components/hooks/use-study-chat";
import { useQuickActions } from "@/components/hooks/use-quick-actions";
import { useTopicProgress } from "@/components/hooks/use-topic-progress";
import { useExamMode } from "@/components/hooks/use-exam-mode";
import {
  STUDY_CACHE_SCHEMA_VERSION,
  LearnItemApiResponse,
  MicroQuizApiResponse,
  MicroQuizQuestion,
  TopicStudyApiResponse,
  confidenceClass,
  formatExamTimeRemaining,
  getModelCacheKey,
  readSseResponse,
} from "@/components/hooks/study-types";

const DesktopStudyChatPanel = dynamic(
  () => import("@/components/study/StudyChatPanel").then((module) => module.DesktopStudyChatPanel),
  { ssr: false },
);

const MobileStudyChatPanel = dynamic(
  () => import("@/components/study/StudyChatPanel").then((module) => module.MobileStudyChatPanel),
  { ssr: false },
);

const StudyKeyExamCard = dynamic(
  () => import("@/components/study/StudyKeyExamCard").then((module) => module.StudyKeyExamCard),
  { ssr: false },
);

export default function StudyTopicPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#050505] text-white flex items-center justify-center">
          <TextShimmerWave className="text-sm [--base-color:#a3a3a3] [--base-gradient-color:#ffffff]" duration={1}>
            Loading study mode...
          </TextShimmerWave>
        </div>
      }
    >
      <StudyTopicPageContent />
    </Suspense>
  );
}

function StudyTopicPageContent() {
  const params = useParams<{ topic: string }>();
  const searchParams = useSearchParams();
  const strategyId = searchParams.get("id");
  const topicSlug = decodeURIComponent(params.topic);
  const redirectTo = strategyId ? `/study/${topicSlug}?id=${strategyId}` : `/study/${topicSlug}`;

  return (
    <RequireAuth redirectTo={redirectTo}>
      <StudyTopicContent topicSlug={topicSlug} />
    </RequireAuth>
  );
}

function StudyTopicContent({ topicSlug }: { topicSlug: string }) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { user } = useAuth();

  const strategyId = searchParams.get("id");
  const uid = user?.uid;

  const [lastFirestoreError, setLastFirestoreError] = useState<string | null>(null);
  const [sourceTruthVersion, setSourceTruthVersion] = useState(0);
  const [completed, setCompleted] = useState(false);

  const showErrorToast = useCallback((context: string, rawError: unknown) => {
    const classified = classifyFirestoreError(rawError);
    const entry = ERROR_TAXONOMY[classified.code];
    console.error(`[study-page] ${context} failed:`, rawError);
    setLastFirestoreError(entry.message);
    toast.error(entry.message, {
      description: entry.action,
      duration: 8000,
    });
  }, []);

  const showResultToast = useCallback(<T,>(context: string, result: FirestoreResult<T>) => {
    if (result.success) {
      return;
    }
    const entry = ERROR_TAXONOMY[result.code];
    console.error(`[study-page] ${context} failed:`, result.error);
    setLastFirestoreError(entry.message);
    toast.error(entry.message, {
      description: entry.action,
      duration: 8000,
    });
  }, []);

  const onClearLastError = useCallback(() => {
    setLastFirestoreError(null);
  }, []);

  const {
    modelPayload,
    setModelPayload,
    getAuthHeaders,
  } = useModelSelection();

  const {
    strategy,
    topic,
    studyData,
    loading,
    recoveryMessage,
    recentStrategies,
    contextFiles,
    sessionExamDate,
    topicCompletionMap: sessionTopicCompletionMap,
    setStudyData,
    topicOpenedAtRef,
    activeChapter,
    nextFlow,
    topicProgressLabel,
  } = useStudySession({
    uid,
    strategyId,
    topicSlug,
    sourceTruthVersion,
    setModelPayload,
    showErrorToast,
    showResultToast,
    completed,
    getAuthHeaders,
  });

  const {
    globalProgress,
    handleMarkCompleted,
  } = useTopicProgress({
    uid,
    strategyId,
    topic,
    strategy,
    initialCompletionMap: sessionTopicCompletionMap,
    topicOpenedAtRef,
    showErrorToast,
    showResultToast,
    completed,
    setCompleted,
  });

  const onSourceContentRefresh = useCallback((data: TopicStudyApiResponse) => {
    setStudyData(data);
  }, [setStudyData]);

  const [expandedOriginalQuestions, setExpandedOriginalQuestions] = useState<Record<string, boolean>>({});
  const [learnedItems, setLearnedItems] = useState<Record<string, { loading: boolean; content?: LearnItemApiResponse; error?: string }>>({});
  const [microQuizzes, setMicroQuizzes] = useState<Record<string, { loading: boolean; questions?: MicroQuizQuestion[]; citations?: SourceCitation[]; error?: string; attempted?: boolean; score?: number }>>({});

  const {
    chatHistory,
    asking,
    mobileChatOpen,
    chatEndRef,
    handleAsk,
    setChatHistory,
    setMobileChatOpen,
  } = useStudyChat({
    uid,
    strategyId,
    topic,
    modelPayload,
    activeChapterTitle: activeChapter?.chapterTitle,
    sessionExamDate,
    strategy,
    sourceTruthVersion,
    getAuthHeaders,
    showResultToast,
  });

  const {
    quickActions,
    runQuickAction,
    resetQuickActions,
  } = useQuickActions({
    uid,
    strategyId,
    topic,
    modelPayload,
    activeChapterTitle: activeChapter?.chapterTitle,
    sessionExamDate,
    strategy,
    getAuthHeaders,
    showResultToast,
    showErrorToast,
  });

  const {
    examMode,
    examModeLoading,
    handleExamMode,
    resetExamMode,
  } = useExamMode({
    uid,
    strategyId,
    topic,
    contextFiles,
    modelPayload,
    activeChapterTitle: activeChapter?.chapterTitle,
    sessionExamDate,
    strategy,
    getAuthHeaders,
    showResultToast,
  });

  const onResetDependents = useCallback(() => {
    setChatHistory([]);
    resetQuickActions();
    setLearnedItems({});
    setMicroQuizzes({});
    resetExamMode();
    setExpandedOriginalQuestions({});
    setMobileChatOpen(false);
    onClearLastError();
  }, [setChatHistory, resetQuickActions, setLearnedItems, setMicroQuizzes, resetExamMode, setMobileChatOpen, onClearLastError]);

  const {
    sources,
    sourceAddStatus,
    handleToggleSource,
    handleRemoveSource,
    handleAddSourceFromUrl,
  } = useStudySources({
    uid,
    strategyId,
    contextFiles,
    topic,
    sessionExamDate,
    strategy,
    modelPayload,
    getAuthHeaders,
    onSourceContentRefresh,
    onResetDependents,
    onClearLastError,
    showResultToast,
    showErrorToast,
    sourceTruthVersion,
    setSourceTruthVersion,
  });

  async function handleLearnNow(item: string, index: number) {
    if (!topic || !contextFiles.length || !uid || !strategyId) {
      return;
    }

    const key = `${item}-${index}`;
    if (learnedItems[key]?.content) {
      return;
    }

    setLearnedItems((current) => ({
      ...current,
      [key]: { loading: true },
    }));

    try {
      const signature = `${STUDY_CACHE_SCHEMA_VERSION}:${contextFiles.map((file) => file.url).join("|")}:source-truth:${sourceTruthVersion}`;
      const answerCacheKey = `${topic.slug}:${item}:source-truth:${sourceTruthVersion}`;
      const cachedLearnAnswer = await getStudyAnswerCacheFromSession(
        uid,
        strategyId,
        answerCacheKey,
        signature,
        STUDY_CACHE_SCHEMA_VERSION,
      );

      if (cachedLearnAnswer && !isFallbackLikeLearnPayload(cachedLearnAnswer)) {
        setLearnedItems((current) => ({
          ...current,
          [key]: {
            loading: false,
            content: {
              conceptExplanation: cachedLearnAnswer.conceptExplanation,
              example: cachedLearnAnswer.example,
              examTip: cachedLearnAnswer.examTip,
              typicalExamQuestion: cachedLearnAnswer.typicalExamQuestion,
              fullAnswer: cachedLearnAnswer.fullAnswer,
              confidence: cachedLearnAnswer.confidence,
              citations: cachedLearnAnswer.citations as SourceCitation[],
            },
          },
        }));
        void recordAiTelemetryInSession(uid, strategyId, {
          taskType: "learn_now_answer",
          modelUsed: cachedLearnAnswer.model ?? "cache",
          latencyMs: 0,
          cacheHit: true,
          fallbackTriggered: false,
        }).then((result) => {
          if (!result.success) {
            showResultToast("recordAiTelemetryInSession", result);
          }
        });
        return;
      }

      const examTimeRemaining = formatExamTimeRemaining(sessionExamDate, strategy?.strategySummary?.hoursLeft);
      const response = await fetch("/api/study/learn-item", {
        method: "POST",
        headers: await getAuthHeaders(),
        body: JSON.stringify({
          topic: topic.title,
          item,
          files: contextFiles,
          currentChapter: activeChapter?.chapterTitle ?? topic.chapterTitle,
          examTimeRemaining,
          studyMode: "learn_now",
          examMode: false,
          userIntent: item,
          userId: uid,
          strategyId,
          stream: true,
          ...modelPayload,
        }),
      });

      if (!response.ok) {
        setLearnedItems((current) => ({
          ...current,
          [key]: { loading: false, error: "Unable to generate this learning block." },
        }));
        return;
      }

      const isSse = response.headers.get("content-type")?.includes("text/event-stream");
      let streamedFullAnswer = "";
      let content: LearnItemApiResponse | null = null;

      if (isSse) {
        await readSseResponse<LearnItemApiResponse>(response, (event) => {
          if (event.type === "delta" && event.chunk) {
            streamedFullAnswer += event.chunk;
            setLearnedItems((current) => ({
              ...current,
              [key]: {
                loading: false,
                content: {
                  conceptExplanation: "Generating explanation...",
                  example: "Generating example...",
                  examTip: "Generating exam tip...",
                  typicalExamQuestion: "Generating exam-style question...",
                  fullAnswer: streamedFullAnswer,
                  confidence: "low",
                  citations: [],
                },
              },
            }));
            return;
          }

          if (event.type === "done" && event.payload) {
            content = event.payload;
          }
        });
      } else {
        content = (await response.json()) as LearnItemApiResponse;
      }

      const finalContent: LearnItemApiResponse =
        content ?? {
          conceptExplanation: "Not found in uploaded material.",
          example: "",
          examTip: "Focus on exam language and concise point-wise answers.",
          typicalExamQuestion: `Explain ${item} with exam relevance.`,
          fullAnswer: streamedFullAnswer || "Not found in uploaded material.",
          confidence: "low",
          citations: [],
        };

      void saveStudyAnswerCacheToSession(uid, strategyId, answerCacheKey, {
        signature,
        schemaVersion: STUDY_CACHE_SCHEMA_VERSION,
        model: finalContent.routingMeta?.modelUsed ?? getModelCacheKey(modelPayload),
        item,
        answer: {
          conceptExplanation: finalContent.conceptExplanation,
          example: finalContent.example,
          examTip: finalContent.examTip,
          typicalExamQuestion: finalContent.typicalExamQuestion,
          fullAnswer: finalContent.fullAnswer,
          confidence: finalContent.confidence,
          citations: (finalContent.citations ?? []).map((citation) => ({
            sourceType: citation.sourceType,
            sourceName: citation.sourceName,
            sourceYear: citation.sourceYear,
            importanceLevel: citation.importanceLevel,
          })),
        },
      }).then((result) => {
        if (!result.success) {
          showResultToast("saveStudyAnswerCacheToSession", result);
        }
      });
      if (finalContent.routingMeta && uid && strategyId) {
        void recordAiTelemetryInSession(uid, strategyId, {
          taskType: finalContent.routingMeta.taskType,
          modelUsed: finalContent.routingMeta.modelUsed,
          latencyMs: finalContent.routingMeta.latencyMs,
          cacheHit: false,
          fallbackTriggered: finalContent.routingMeta.fallbackTriggered,
          fallbackReason: finalContent.routingMeta.fallbackReason,
        }).then((result) => {
          if (!result.success) {
            showResultToast("recordAiTelemetryInSession", result);
          }
        });
      }
      setLearnedItems((current) => ({
        ...current,
        [key]: { loading: false, content: finalContent },
      }));
    } catch (error) {
      showErrorToast("handleLearnNow", error);
      setLearnedItems((current) => ({
        ...current,
        [key]: { loading: false, error: "Unable to generate this learning block." },
      }));
    }
  }

  async function handleGenerateMicroQuiz(key: string) {
    if (!topic || !contextFiles.length) {
      return;
    }

    setMicroQuizzes((current) => ({
      ...current,
      [key]: { loading: true },
    }));

    try {
      const examTimeRemaining = formatExamTimeRemaining(sessionExamDate, strategy?.strategySummary?.hoursLeft);
      const response = await fetch("/api/study/micro-quiz", {
        method: "POST",
        headers: await getAuthHeaders(),
        body: JSON.stringify({
          topic: topic.title,
          files: contextFiles,
          count: 4,
          currentChapter: activeChapter?.chapterTitle ?? topic.chapterTitle,
          examTimeRemaining,
          studyMode: "micro_quiz",
          examMode: false,
          userIntent: "generate short quiz",
          userId: uid,
          strategyId,
          ...modelPayload,
        }),
      });

      if (!response.ok) {
        setMicroQuizzes((current) => ({
          ...current,
          [key]: { loading: false, error: "Unable to generate quiz from uploaded material." },
        }));
        return;
      }

      const data = (await response.json()) as MicroQuizApiResponse;
      if (data.routingMeta && uid && strategyId) {
        void recordAiTelemetryInSession(uid, strategyId, {
          taskType: data.routingMeta.taskType,
          modelUsed: data.routingMeta.modelUsed,
          latencyMs: data.routingMeta.latencyMs,
          cacheHit: false,
          fallbackTriggered: data.routingMeta.fallbackTriggered,
          fallbackReason: data.routingMeta.fallbackReason,
        }).then((result) => {
          if (!result.success) {
            showResultToast("recordAiTelemetryInSession", result);
          }
        });
      }
      setMicroQuizzes((current) => ({
        ...current,
        [key]: {
          loading: false,
          questions: data.questions,
          citations: data.citations,
        },
      }));
    } catch (error) {
      showErrorToast("handleGenerateMicroQuiz", error);
      setMicroQuizzes((current) => ({
        ...current,
        [key]: { loading: false, error: "Unable to generate quiz from uploaded material." },
      }));
    }
  }

  async function handleQuizSelfAssessment(key: string, score: number) {
    if (!uid || !strategyId || !topic) {
      return;
    }

    const quizResult = await recordQuizAttemptInSession(uid, strategyId, topic.slug, {
      score,
      durationSeconds: 180,
    });
    if (!quizResult.success) {
      showResultToast("recordQuizAttemptInSession", quizResult);
    }

    setMicroQuizzes((current) => ({
      ...current,
      [key]: {
        ...current[key],
        attempted: true,
        score,
      },
    }));
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#050505] text-white flex items-center justify-center">
        <TextShimmerWave className="text-sm [--base-color:#a3a3a3] [--base-gradient-color:#ffffff]" duration={1}>
          Loading topic...
        </TextShimmerWave>
      </div>
    );
  }

  if (!topic || !studyData || !strategy) {
    return (
      <div className="min-h-screen bg-[#050505] text-white selection:bg-indigo-500/30 overflow-hidden relative">
        <AuthenticatedNavBar strategyId={strategyId} topicSlug={topicSlug} hideNavOnMobile />
        <div className="relative z-10 pt-20">
          <StrategyRecoveryView
            title="Study context missing"
            message={recoveryMessage ?? "Open a recent session or create a new one to continue studying."}
            recentStrategies={recentStrategies}
            mode="study"
          />
        </div>
      </div>
    );
  }

  const nextHref = nextFlow.nextTopicInChapter
    ? `/study/${nextFlow.nextTopicInChapter.slug}?id=${strategyId}`
    : nextFlow.nextChapterStart
      ? `/study/${nextFlow.nextChapterStart.slug}?id=${strategyId}`
      : `/dashboard?id=${strategyId}`;
  const nextLabel = nextFlow.nextTopicInChapter
    ? "Next Topic"
    : nextFlow.nextChapterStart
      ? "Next Chapter"
      : "Back to Dashboard";
  const hasNextStep = Boolean(nextFlow.nextTopicInChapter || nextFlow.nextChapterStart);

  const handleBackToDashboard = () => {
    router.push(strategyId ? `/dashboard?id=${strategyId}` : "/dashboard");
  };

  const handleMoveNext = () => {
    router.push(nextHref);
  };

  return (
    <div className="h-screen w-full max-w-full bg-[#050505] text-white selection:bg-orange-500/20 overflow-x-hidden overflow-y-hidden flex flex-col relative">
      <AuthenticatedNavBar strategyId={strategyId} topicSlug={topicSlug} hideNavOnMobile />
      <div className="h-20 flex-shrink-0 pointer-events-none" aria-hidden="true" />

      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div
          className="hidden md:block absolute -top-[10%] -left-[10%] w-[60%] h-[60%] rounded-full blur-[80px]"
          style={{ background: "radial-gradient(ellipse at center, rgba(249,115,22,0.1) 0%, transparent 70%)" }}
        />
      </div>

      <div className="relative z-10 flex-1 flex min-h-0 overflow-hidden">
        <div className="flex flex-1 min-h-0">
          <div className="flex-1 overflow-y-auto min-w-0 px-4 md:px-8 pt-6 pb-6 md:pb-10 space-y-4">
            {lastFirestoreError ? (
              <div className="rounded-2xl border border-red-400/30 bg-red-500/10 px-4 py-3 text-sm text-red-100">
                <div className="flex items-start justify-between gap-3">
                  <p className="leading-6">{lastFirestoreError}</p>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 shrink-0 rounded-full text-red-200 hover:bg-red-500/20 hover:text-red-100"
                    onClick={() => setLastFirestoreError(null)}
                    aria-label="Dismiss error"
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ) : null}

            <StudyTopicHero
              topicTitle={topic.title}
              chapterLabel={
                activeChapter
                  ? `Chapter ${activeChapter.chapterNumber}: ${activeChapter.chapterTitle}`
                  : undefined
              }
              estimatedTime={studyData.estimatedTime}
              examLikelihoodScore={studyData.examLikelihoodScore}
              examLikelihoodLabel={studyData.examLikelihoodLabel}
              onBack={handleBackToDashboard}
              onComplete={() => void handleMarkCompleted()}
              onNext={hasNextStep ? handleMoveNext : undefined}
              nextLabel={nextLabel}
              isCompleted={completed}
            />

            <StudySourcesCard
              sources={sources}
              addStatus={sourceAddStatus}
              onAddSource={handleAddSourceFromUrl}
              onToggleSource={handleToggleSource}
              onRemoveSource={handleRemoveSource}
            />

            <Card className="bg-white/5 border border-white/10 backdrop-blur-sm md:backdrop-blur-xl shadow-2xl rounded-3xl">
              <CardHeader>
                <CardTitle className="text-white text-xl">What to Learn</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {studyData.whatToLearn.length ? (
                  <ul className="space-y-2 text-neutral-200 text-sm leading-7">
                    {studyData.whatToLearn.map((item, index) => {
                      const key = `${item}-${index}`;
                      const learned = learnedItems[key];
                      const quiz = microQuizzes[key];

                      return (
                        <li key={key} className="rounded-xl bg-black/25 border border-white/10 px-3 py-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span>{item}</span>
                            <Button
                              type="button"
                              variant="outline"
                              className="rounded-full border-white/10 bg-white/5 text-white hover:bg-white/10"
                              disabled={Boolean(learned?.loading)}
                              onClick={() => void handleLearnNow(item, index)}
                            >
                              {learned?.content ? "Loaded" : learned?.loading ? "Loading..." : "Learn Now →"}
                            </Button>
                          </div>

                          {learned?.error ? <p className="mt-2 text-xs text-red-300">{learned.error}</p> : null}

                          {learned?.loading && !learned?.content ? (
                            <div className="mt-3 rounded-xl bg-black/35 border border-white/10 p-3 space-y-3 animate-pulse">
                              <div className="space-y-2">
                                <div className="h-3 w-32 rounded bg-white/10" />
                                <div className="h-3 w-full rounded bg-white/10" />
                                <div className="h-3 w-11/12 rounded bg-white/10" />
                              </div>
                              <div className="space-y-2">
                                <div className="h-3 w-24 rounded bg-white/10" />
                                <div className="h-3 w-10/12 rounded bg-white/10" />
                              </div>
                              <div className="h-3 w-20 rounded bg-white/10" />
                            </div>
                          ) : null}

                          {learned?.content ? (
                            <div className="mt-3 rounded-xl bg-black/35 border border-white/10 p-3 space-y-3">
                              <div>
                                <p className="text-xs uppercase tracking-wide text-indigo-200/80">Concept Explanation</p>
                                <MarkdownRenderer content={learned.content.conceptExplanation} />
                              </div>
                              <div>
                                <p className="text-xs uppercase tracking-wide text-indigo-200/80">Example</p>
                                <MarkdownRenderer content={learned.content.example} />
                              </div>
                              <div>
                                <p className="text-xs uppercase tracking-wide text-indigo-200/80">Exam Tip</p>
                                <MarkdownRenderer content={learned.content.examTip} />
                              </div>
                              <div>
                                <p className="text-xs uppercase tracking-wide text-indigo-200/80">Typical Exam Question</p>
                                <MarkdownRenderer content={learned.content.typicalExamQuestion} />
                              </div>
                              <div>
                                <p className="text-xs uppercase tracking-wide text-indigo-200/80">Full Answer (Exam-ready)</p>
                                <MarkdownRenderer content={learned.content.fullAnswer} />
                              </div>

                              {learned.content.citations.length ? (
                                <div className="flex flex-wrap gap-2 pt-1">
                                  {learned.content.citations.slice(0, 3).map((source, sourceIndex) => (
                                    <Badge key={`${source.sourceName}-${sourceIndex}`} className="bg-white/10 text-white border-none text-[11px] rounded-xl whitespace-normal h-auto">
                                      {source.sourceType} — {source.sourceName}
                                      {source.sourceYear ? ` (${source.sourceYear})` : ""}
                                    </Badge>
                                  ))}
                                </div>
                              ) : null}

                              <div className="pt-2 border-t border-white/10">
                                <div className="flex items-center justify-between gap-2">
                                  <p className="text-xs uppercase tracking-wide text-indigo-200/80">Micro Quiz</p>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    className="rounded-full border-white/10 bg-white/5 text-white hover:bg-white/10"
                                    disabled={Boolean(quiz?.loading)}
                                    onClick={() => void handleGenerateMicroQuiz(key)}
                                  >
                                    {quiz?.questions?.length ? "Regenerate Quiz" : quiz?.loading ? "Generating..." : "Generate 3-5 Questions"}
                                  </Button>
                                </div>

                                {quiz?.error ? <p className="mt-2 text-xs text-red-300">{quiz.error}</p> : null}

                                {quiz?.questions?.length ? (
                                  <div className="mt-3 space-y-2">
                                    {quiz.questions.map((question, questionIndex) => (
                                      <div key={`${question.question}-${questionIndex}`} className="rounded-lg bg-black/35 border border-white/10 p-3">
                                        <p className="text-sm text-white">Q{questionIndex + 1}. {question.question}</p>
                                        <p className="text-xs text-indigo-200 mt-2">Answer:</p>
                                        <MarkdownRenderer content={question.answer} />
                                        <p className="text-xs text-indigo-200 mt-2">Explanation:</p>
                                        <MarkdownRenderer content={question.explanation} />
                                      </div>
                                    ))}

                                    <div className="flex flex-wrap items-center gap-2 pt-1">
                                      <Button
                                        type="button"
                                        variant="outline"
                                        className="rounded-full border-red-400/20 bg-red-500/10 text-red-200 hover:bg-red-500/20"
                                        onClick={() => void handleQuizSelfAssessment(key, 45)}
                                      >
                                        I struggled
                                      </Button>
                                      <Button
                                        type="button"
                                        variant="outline"
                                        className="rounded-full border-emerald-400/20 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20"
                                        onClick={() => void handleQuizSelfAssessment(key, 80)}
                                      >
                                        I did well
                                      </Button>
                                      {quiz.attempted ? (
                                        <Badge className="bg-indigo-500/20 text-indigo-200 border-none">
                                          Quiz recorded: {quiz.score}%
                                        </Badge>
                                      ) : null}
                                    </div>
                                  </div>
                                ) : null}
                              </div>
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="text-neutral-300 text-sm">{FALLBACK_MESSAGE}</p>
                )}

                {studyData.typicalExamQuestions?.length ? (
                  <div className="rounded-2xl bg-black/25 border border-white/10 p-4 space-y-3">
                    <p className="text-xs uppercase tracking-wide text-indigo-200/80">Typical Exam Questions + Full Answers</p>
                    {studyData.typicalExamQuestions.map((question, index) => (
                      <div key={`${question.question}-${index}`} className="rounded-xl bg-black/30 border border-white/10 p-3 space-y-2">
                        <p className="text-sm text-white font-medium">Q: {question.question}</p>
                        <Badge className="bg-fuchsia-500/20 text-fuchsia-200 border-none">
                          🔥 Exam Likelihood: {question.examLikelihoodScore}% ({question.examLikelihoodLabel})
                        </Badge>
                        {question.askedIn ? <p className="text-xs text-indigo-200">Asked in: {question.askedIn}</p> : null}
                        {question.originalQuestion ? (
                          <div>
                            <Button
                              type="button"
                              variant="outline"
                              className="rounded-full border-white/10 bg-white/5 text-white hover:bg-white/10"
                              onClick={() => {
                                const key = `${question.question}-${index}`;
                                setExpandedOriginalQuestions((current) => ({
                                  ...current,
                                  [key]: !current[key],
                                }));
                              }}
                            >
                              View Original Question
                            </Button>
                            {expandedOriginalQuestions[`${question.question}-${index}`] ? (
                              <p className="mt-2 text-sm text-neutral-300 rounded-lg bg-black/35 border border-white/10 p-2">
                                {question.originalQuestion}
                              </p>
                            ) : null}
                          </div>
                        ) : null}
                        <p className="text-sm"><span className="text-indigo-200">Answer:</span></p>
                        <MarkdownRenderer content={question.answer} />
                        <p className="text-sm"><span className="text-indigo-200">Simple explanation:</span></p>
                        <MarkdownRenderer content={question.simpleExplanation} />
                        <p className="text-sm"><span className="text-indigo-200">Example:</span></p>
                        <MarkdownRenderer content={question.example} />
                        <p className="text-sm"><span className="text-indigo-200">Exam tip:</span></p>
                        <MarkdownRenderer content={question.examTip} />
                        {question.sources.length ? (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {question.sources.slice(0, 3).map((source, sourceIndex) => (
                              <Badge key={`${source.sourceName}-${sourceIndex}`} className="bg-white/10 text-white border-none text-[11px] rounded-xl whitespace-normal h-auto">
                                {source.sourceType} — {source.sourceName}
                                {source.sourceYear ? ` (${source.sourceYear})` : ""}
                              </Badge>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}

                {studyData.sourceRefs?.length ? (
                  <div className="rounded-2xl bg-black/25 border border-white/10 p-4">
                    <p className="text-xs uppercase tracking-wide text-indigo-200/80">Source Transparency</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {studyData.sourceRefs.slice(0, 6).map((source, index) => (
                        <Badge key={`${source.sourceName}-${index}`} className="bg-white/10 text-white border-none text-[11px] rounded-xl whitespace-normal h-auto">
                          {source.sourceType} — {source.sourceName}
                          {source.sourceYear ? ` (${source.sourceYear})` : ""}
                        </Badge>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className="pt-2">
                  <p className="text-xs uppercase tracking-wide text-indigo-200/80 mb-2">Interactive Learning Blocks</p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      className="rounded-full border-white/10 bg-white/5 text-white hover:bg-white/10"
                      onClick={() => void runQuickAction("difference")}
                      disabled={quickActions.difference.loading}
                    >
                      {quickActions.difference.loading ? "Loading..." : "Difference"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="rounded-full border-white/10 bg-white/5 text-white hover:bg-white/10"
                      onClick={() => void runQuickAction("example")}
                      disabled={quickActions.example.loading}
                    >
                      {quickActions.example.loading ? "Loading..." : "Example"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="rounded-full border-white/10 bg-white/5 text-white hover:bg-white/10"
                      onClick={() => void runQuickAction("examQuestion")}
                      disabled={quickActions.examQuestion.loading}
                    >
                      {quickActions.examQuestion.loading ? "Loading..." : "Exam Question"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="rounded-full border-white/10 bg-white/5 text-white hover:bg-white/10"
                      onClick={() => void runQuickAction("explainSimply")}
                      disabled={quickActions.explainSimply.loading}
                    >
                      {quickActions.explainSimply.loading ? "Loading..." : "Explain Simply"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="rounded-full border-white/10 bg-white/5 text-white hover:bg-white/10"
                      onClick={() => void handleExamMode()}
                      disabled={examModeLoading}
                    >
                      {examModeLoading ? "Loading..." : "Exam Mode"}
                    </Button>
                  </div>
                </div>

                {(
                  [
                    { key: "difference" as const, title: "Difference" },
                    { key: "example" as const, title: "Example" },
                    { key: "examQuestion" as const, title: "Exam Question" },
                    { key: "explainSimply" as const, title: "Explain Simply" },
                  ]
                )
                  .filter((item) => quickActions[item.key].content)
                  .map((item) => (
                    <div key={item.key} className="rounded-2xl bg-black/25 border border-white/10 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs uppercase tracking-wide text-indigo-200/80">{item.title}</p>
                      </div>
                      <p className="mt-2">{quickActions[item.key].content}</p>
                    </div>
                  ))}
              </CardContent>
            </Card>

            <StudyKeyExamCard
              keyExamPoints={studyData.keyExamPoints}
              fallbackMessage={FALLBACK_MESSAGE}
              examMode={examMode}
              confidenceClass={confidenceClass}
            />
          </div>

          <DesktopStudyChatPanel
            chatHistory={chatHistory}
            asking={asking}
            onSubmit={handleAsk}
            chatEndRef={chatEndRef}
          />
        </div>
      </div>

      {/* Desktop bottom navigation bar */}
      <div className="hidden md:flex flex-shrink-0 items-center justify-between gap-4 px-8 py-3 border-t border-white/10 bg-[#050505]/90 backdrop-blur-sm z-20">
        <Button
          type="button"
          variant="ghost"
          onClick={handleBackToDashboard}
          className="flex items-center gap-2 text-neutral-300 hover:text-white hover:bg-white/10 rounded-full px-4"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Dashboard
        </Button>
        <div className="hidden md:flex items-center gap-4">
          <div className="flex items-center gap-3">
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] text-neutral-400 tabular-nums">{globalProgress.completed}/{globalProgress.total} topics</span>
                <span className="text-[10px] text-neutral-500">{globalProgress.percent}%</span>
              </div>
              <div className="w-36 h-1 rounded-full bg-white/10 overflow-hidden">
                <div className="h-full bg-orange-500 rounded-full transition-all duration-500" style={{ width: `${globalProgress.percent}%` }} />
              </div>
            </div>
            {topicProgressLabel ? (
              <span className="text-[11px] text-neutral-400 tabular-nums border-l border-white/10 pl-4">
                {topicProgressLabel}
              </span>
            ) : null}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void handleMarkCompleted()}
            className={cn(
              "relative group flex items-center gap-2 rounded-full border px-5 py-2 text-sm font-medium transition-all duration-200",
              completed
                ? "bg-emerald-500/20 border-emerald-500/30 text-emerald-200 hover:bg-emerald-500/15"
                : "bg-orange-500/10 border-orange-500/30 text-white hover:bg-orange-500/5"
            )}
          >
            {/* top neon edge */}
            <span className={cn(
              "absolute h-px opacity-0 group-hover:opacity-100 transition-all duration-500 inset-x-0 top-0 bg-gradient-to-r w-3/4 mx-auto",
              completed
                ? "from-transparent via-emerald-500 to-transparent"
                : "from-transparent via-orange-500 to-transparent"
            )} />
            <Check className="h-4 w-4" />
            {completed ? "Completed" : "Mark Complete"}
            {/* bottom neon edge */}
            <span className={cn(
              "absolute group-hover:opacity-30 opacity-0 transition-all duration-500 inset-x-0 h-px -bottom-px bg-gradient-to-r w-3/4 mx-auto",
              completed
                ? "from-transparent via-emerald-500 to-transparent"
                : "from-transparent via-orange-500 to-transparent"
            )} />
          </button>
          {hasNextStep ? (
            <Button
              type="button"
              variant="outline"
              onClick={handleMoveNext}
              className="flex items-center gap-2 rounded-full border-white/10 bg-white/5 text-white hover:bg-white/10 px-5"
            >
              {nextLabel}
              <ArrowRight className="h-4 w-4" />
            </Button>
          ) : null}
        </div>
      </div>

      <MobileStudyChatPanel
        open={mobileChatOpen}
        chatHistory={chatHistory}
        asking={asking}
        onSubmit={handleAsk}
        onToggle={() => setMobileChatOpen((current) => !current)}
        onClose={() => setMobileChatOpen(false)}
      />
    </div>
  );
}
