import { useEffect, useMemo, useRef, useState } from "react";

import {
  StrategyResult,
  StudyTopic,
  UploadedFile,
  normalizeStrategyResult,
} from "@/lib/ai/types";
import {
  getStrategyById,
  listRecentStrategies,
  saveStudyTopicCache,
} from "@/lib/firestore/strategies";
import {
  getStudySessionByStrategyId,
  markTopicLearningInSession,
  markTopicSkippedInSession,
  recordAiTelemetryInSession,
} from "@/lib/firestore/study-sessions";
import { FALLBACK_MESSAGE } from "@/lib/study/constants";
import { isFallbackLikeTopicPayload } from "@/lib/study/fallback-detection";

import {
  STUDY_CACHE_SCHEMA_VERSION,
  TopicStudyApiResponse,
  formatExamTimeRemaining,
  getSessionModel,
} from "./study-types";

export type UseStudySessionParams = {
  uid: string | undefined;
  strategyId: string | null;
  topicSlug: string;
  sourceTruthVersion: number;
  setModelPayload: (payload: StudyModelPayload) => void;
  showErrorToast: (context: string, rawError: unknown) => void;
  showResultToast: <T>(context: string, result: import("@/lib/firestore/error-handling").FirestoreResult<T>) => void;
  completed: boolean;
  getAuthHeaders: () => Promise<Record<string, string>>;
};

import { StudyModelPayload } from "./study-types";

export function useStudySession({
  uid,
  strategyId,
  topicSlug,
  sourceTruthVersion,
  setModelPayload,
  showErrorToast,
  showResultToast,
  completed,
  getAuthHeaders,
}: UseStudySessionParams) {
  const [strategy, setStrategy] = useState<StrategyResult | null>(null);
  const [topic, setTopic] = useState<StudyTopic | null>(null);
  const [studyData, setStudyData] = useState<TopicStudyApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [recoveryMessage, setRecoveryMessage] = useState<string | null>(null);
  const [recentStrategies, setRecentStrategies] = useState<Array<{ id: string; createdAt?: string; topicCount?: number; coverage?: string }>>([]);
  const [contextFiles, setContextFiles] = useState<UploadedFile[]>([]);
  const topicOpenedAtRef = useRef<number | null>(null);
  const [sessionExamDate, setSessionExamDate] = useState<string | null>(null);
  const [topicCompletionMap, setTopicCompletionMap] = useState<Record<string, boolean>>({});

  function mapRecentStrategies(items: Awaited<ReturnType<typeof listRecentStrategies>>) {
    return items.map((item) => {
      const created = item.data.createdAt?.toDate?.();
      return {
        id: item.id,
        createdAt: created ? created.toLocaleDateString() : undefined,
        topicCount: "topics" in item.data.strategy ? item.data.strategy.topics.length : undefined,
        coverage:
          "strategySummary" in item.data.strategy
            ? item.data.strategy.strategySummary.estimatedCoverage
            : item.data.strategy.estimatedCoverage,
      };
    });
  }

  useEffect(() => {
    async function load() {
      if (!uid) {
        return;
      }

      if (!strategyId) {
        const recent = await listRecentStrategies(uid, 5);
        setRecentStrategies(mapRecentStrategies(recent));
        setRecoveryMessage("Study context is missing. Open a recent session or create a new one.");
        setLoading(false);
        return;
      }

      const stored = await getStrategyById(uid, strategyId);
      if (!stored) {
        const recent = await listRecentStrategies(uid, 5);
        setRecentStrategies(mapRecentStrategies(recent));
        setRecoveryMessage("This session could not be found. Open a recent session or create a new one.");
        setLoading(false);
        return;
      }

      const modelLabel = stored.modelType === "custom" ? "Custom Model" : "Gemini";
      const normalized = normalizeStrategyResult(stored.strategy, stored.hoursLeft, modelLabel);
      const selectedTopic = normalized.topics.find((item) => item.slug === topicSlug);

      if (!selectedTopic) {
        const recent = await listRecentStrategies(uid, 5);
        setRecentStrategies(mapRecentStrategies(recent));
        setRecoveryMessage("This topic is not available in the selected session.");
        setLoading(false);
        return;
      }

      const resolvedModel = getSessionModel(strategyId, stored.modelType);
      setModelPayload(resolvedModel);
      setStrategy(normalized);
      setTopic(selectedTopic);
      setRecoveryMessage(null);

      const initialTopicCompletion = normalized.topics.reduce<Record<string, boolean>>((accumulator, item) => {
        accumulator[item.slug] = Boolean(stored.studyProgress?.[item.slug]?.completed);
        return accumulator;
      }, {});

      const session = await getStudySessionByStrategyId(uid, strategyId);
      if (session) {
        setSessionExamDate(session.data.examDate ?? null);

        for (const [slug, progress] of Object.entries(session.data.topicProgress ?? {})) {
          initialTopicCompletion[slug] = progress?.status === "completed";
        }
      }

      setTopicCompletionMap(initialTopicCompletion);

      const allFiles = [
        ...stored.syllabusFiles,
        ...stored.studyMaterialFiles,
        ...stored.previousPaperFiles,
      ];
      setContextFiles(allFiles);

      const cacheEntry = stored.studyCache?.[topicSlug];
      const expectedSignature = `${STUDY_CACHE_SCHEMA_VERSION}:${selectedTopic.slug}:${allFiles.map((file) => file.url).join("|")}:source-truth:${sourceTruthVersion}`;
      const cached =
        cacheEntry &&
        cacheEntry.signature === expectedSignature &&
        cacheEntry.schemaVersion === STUDY_CACHE_SCHEMA_VERSION &&
        !isFallbackLikeTopicPayload(cacheEntry.content)
          ? cacheEntry.content
          : null;

      if (cached) {
        setStudyData(cached);
        void recordAiTelemetryInSession(uid, strategyId, {
          taskType: "topic_description",
          modelUsed: "cache",
          latencyMs: 0,
          cacheHit: true,
          fallbackTriggered: false,
        }).then((result) => {
          if (!result.success) {
            showResultToast("recordAiTelemetryInSession", result);
          }
        });
        setLoading(false);
        return;
      }

      const strategyHoursLeft =
        "strategySummary" in stored.strategy
          ? stored.strategy.strategySummary?.hoursLeft
          : undefined;
      const examTimeRemaining = formatExamTimeRemaining(
        session?.data.examDate ?? null,
        strategyHoursLeft,
      );

      const response = await fetch("/api/study/topic", {
        method: "POST",
        headers: await getAuthHeaders(),
        body: JSON.stringify({
          topic: selectedTopic.title,
          priority: selectedTopic.priority,
          outlineOnly: false,
          files: allFiles,
          currentChapter: selectedTopic.chapterTitle,
          examTimeRemaining,
          studyMode: "learn",
          examMode: false,
          userIntent: "topic overview and exam-focused summary",
          userId: uid,
          strategyId,
          ...resolvedModel,
        }),
      });

      if (!response.ok) {
        setStudyData({
          whatToLearn: [],
          explanation: {
            concept: selectedTopic.title,
            simpleExplanation: FALLBACK_MESSAGE,
            example: "No matching example found.",
            examTip: "Upload more topic-relevant material.",
          },
          keyExamPoints: [],
          confidence: "low",
          estimatedTime: selectedTopic.estimatedTime,
          sourceRefs: [],
          materialCoverage: 0,
          lowMaterialConfidence: true,
        });
        setLoading(false);
        return;
      }

      const apiData = (await response.json()) as TopicStudyApiResponse;
      setStudyData(apiData);
      if (apiData.routingMeta) {
        void recordAiTelemetryInSession(uid, strategyId, {
          taskType: apiData.routingMeta.taskType,
          modelUsed: apiData.routingMeta.modelUsed,
          latencyMs: apiData.routingMeta.latencyMs,
          cacheHit: false,
          fallbackTriggered: apiData.routingMeta.fallbackTriggered,
          fallbackReason: apiData.routingMeta.fallbackReason,
        }).then((result) => {
          if (!result.success) {
            showResultToast("recordAiTelemetryInSession", result);
          }
        });
      }
      setLoading(false);

      try {
        await saveStudyTopicCache(uid, strategyId, topicSlug, {
          signature: expectedSignature,
          schemaVersion: STUDY_CACHE_SCHEMA_VERSION,
          generatedAt: new Date().toISOString(),
          content: apiData,
        });
      } catch (error) {
        showErrorToast("saveStudyTopicCache", error);
      }
    }

    void load();
  }, [strategyId, topicSlug, uid, getAuthHeaders, sourceTruthVersion, setModelPayload, showErrorToast, showResultToast]);

  useEffect(() => {
    if (!uid || !strategyId || !topic) {
      return;
    }

    topicOpenedAtRef.current = Date.now();
    void markTopicLearningInSession(uid, strategyId, topic.slug).then((result) => {
      if (!result.success) {
        showResultToast("markTopicLearningInSession", result);
      }
    });
  }, [topic, strategyId, uid, showResultToast]);

  useEffect(() => {
    return () => {
      if (!uid || !strategyId || !topic || completed) {
        return;
      }

      const openedAt = topicOpenedAtRef.current;
      if (!openedAt) {
        return;
      }

      const elapsedSeconds = Math.max(0, Math.round((Date.now() - openedAt) / 1000));
      if (elapsedSeconds <= 40) {
        void markTopicSkippedInSession(uid, strategyId, topic.slug).then((result) => {
          if (!result.success) {
            showResultToast("markTopicSkippedInSession", result);
          }
        });
      }
    };
  }, [completed, strategyId, topic, uid, showResultToast]);

  const activeChapter = useMemo(() => {
    if (!strategy || !topic) {
      return null;
    }

    return (
      strategy.chapters.find((chapter) =>
        chapter.topics.some((chapterTopic) => chapterTopic.slug === topic.slug)
      ) ?? null
    );
  }, [strategy, topic]);

  const nextFlow = useMemo(() => {
    if (!strategy || !topic || !activeChapter) {
      return {
        nextTopicInChapter: null as StudyTopic | null,
        nextChapterStart: null as StudyTopic | null,
      };
    }

    const chapterTopics = activeChapter.topics;
    const topicIndex = chapterTopics.findIndex((item) => item.slug === topic.slug);
    const nextTopicInChapter = topicIndex >= 0 ? chapterTopics[topicIndex + 1] ?? null : null;

    const sortedChapters = [...strategy.chapters].sort((a, b) => a.chapterNumber - b.chapterNumber);
    const currentChapterIndex = sortedChapters.findIndex((item) => item.chapterNumber === activeChapter.chapterNumber);
    const nextChapterStart =
      currentChapterIndex >= 0
        ? sortedChapters
            .slice(currentChapterIndex + 1)
            .find((chapter) => chapter.topics.length > 0)
            ?.topics[0] ?? null
        : null;

    return { nextTopicInChapter, nextChapterStart };
  }, [activeChapter, strategy, topic]);

  const topicProgressLabel = useMemo(() => {
    if (!activeChapter || !topic) {
      return null;
    }

    const chapterTopics = activeChapter.topics;
    const index = chapterTopics.findIndex((item) => item.slug === topic.slug);
    if (index < 0) {
      return null;
    }

    return `Topic ${index + 1} / ${chapterTopics.length}`;
  }, [activeChapter, topic]);

  return {
    strategy,
    topic,
    studyData,
    loading,
    recoveryMessage,
    recentStrategies,
    contextFiles,
    sessionExamDate,
    topicCompletionMap,
    setStudyData,
    topicOpenedAtRef,
    activeChapter,
    nextFlow,
    topicProgressLabel,
  };
}
