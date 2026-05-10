import { useCallback, useEffect, useRef, useState } from "react";

import { StudyTopic } from "@/lib/ai/types";
import {
  getChatCacheFromSession,
  recordAiTelemetryInSession,
  saveChatCacheToSession,
} from "@/lib/firestore/study-sessions";
import { getStrategyById } from "@/lib/firestore/strategies";
import { FALLBACK_MESSAGE } from "@/lib/study/constants";
import { isFallbackLikeChatPayload } from "@/lib/study/fallback-detection";

import {
  ChatMessage,
  STUDY_CACHE_SCHEMA_VERSION,
  TopicAskApiResponse,
  getModelCacheKey,
  readSseResponse,
} from "./study-types";

export type UseStudyChatParams = {
  uid: string | undefined;
  strategyId: string | null;
  topic: StudyTopic | null;
  modelPayload: import("./study-types").StudyModelPayload;
  activeChapterTitle: string | undefined;
  sessionExamDate: string | null;
  strategy: import("@/lib/ai/types").StrategyResult | null;
  sourceTruthVersion: number;
  getAuthHeaders: () => Promise<Record<string, string>>;
  showResultToast: <T>(context: string, result: import("@/lib/firestore/error-handling").FirestoreResult<T>) => void;
};

export function useStudyChat({
  uid,
  strategyId,
  topic,
  modelPayload,
  activeChapterTitle,
  sessionExamDate,
  strategy,
  sourceTruthVersion,
  getAuthHeaders,
  showResultToast,
}: UseStudyChatParams) {
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>([]);
  const [asking, setAsking] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const [mobileChatOpen, setMobileChatOpen] = useState(false);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatHistory]);

  const handleAsk = useCallback(async (overrideQuestion?: string) => {
    const resolvedQuestion = (overrideQuestion ?? "").trim();

    if (!strategyId || !topic || !resolvedQuestion || !uid) {
      return;
    }

    const userMessage: ChatMessage = {
      id: `${Date.now()}-user`,
      role: "user",
      content: resolvedQuestion,
    };

    setChatHistory((current) => [...current, userMessage]);
    setAsking(true);

    const stored = await getStrategyById(uid, strategyId);
    if (!stored) {
      setAsking(false);
      return;
    }

    const fileSignature = `${STUDY_CACHE_SCHEMA_VERSION}:${[
      ...stored.syllabusFiles,
      ...stored.studyMaterialFiles,
      ...stored.previousPaperFiles,
    ]
      .map((file) => file.url)
      .join("|")}:source-truth:${sourceTruthVersion}`;

    const modelKey = getModelCacheKey(modelPayload);
    const cacheKey = `${topic.slug}:${resolvedQuestion}:${modelKey}:source-truth:${sourceTruthVersion}`;

    const cachedChat = await getChatCacheFromSession(
      uid,
      strategyId,
      cacheKey,
      fileSignature,
      STUDY_CACHE_SCHEMA_VERSION,
    );

    if (cachedChat && !isFallbackLikeChatPayload(cachedChat)) {
      setChatHistory((current) => [
        ...current,
        {
          id: `${Date.now()}-assistant`,
          role: "assistant",
          content: cachedChat.answer,
          confidence: cachedChat.confidence,
          citations: cachedChat.citations as import("@/lib/ai/types").SourceCitation[],
          usedVideoContext: cachedChat.usedVideoContext,
        },
      ]);
      void recordAiTelemetryInSession(uid, strategyId, {
        taskType: "chat_follow_up",
        modelUsed: cachedChat.model ?? "cache",
        latencyMs: 0,
        cacheHit: true,
        fallbackTriggered: false,
        usedVideoContext: Boolean(cachedChat.usedVideoContext),
      }).then((result) => {
        if (!result.success) {
          showResultToast("recordAiTelemetryInSession", result);
        }
      });
      setAsking(false);
      return;
    }

    try {
      const examTimeRemaining = formatExamTimeRemaining(sessionExamDate, strategy?.strategySummary?.hoursLeft);
      const response = await fetch("/api/study/ask", {
        method: "POST",
        headers: await getAuthHeaders(),
        body: JSON.stringify({
          topic: topic.title,
          question: resolvedQuestion,
          files: [...stored.syllabusFiles, ...stored.studyMaterialFiles, ...stored.previousPaperFiles],
          history: [...chatHistory, userMessage]
            .slice(-8)
            .map((message) => ({ role: message.role, content: message.content })),
          currentChapter: activeChapterTitle ?? topic.chapterTitle,
          examTimeRemaining,
          studyMode: "chat",
          examMode: false,
          userIntent: resolvedQuestion,
          userId: uid,
          strategyId,
          stream: true,
          ...modelPayload,
        }),
      });

      if (!response.ok) {
        setChatHistory((current) => [
          ...current,
          { id: `${Date.now()}-assistant`, role: "assistant", content: FALLBACK_MESSAGE, confidence: "low" },
        ]);
        return;
      }

      const isSse = response.headers.get("content-type")?.includes("text/event-stream");
      const assistantId = `${Date.now()}-assistant`;
      let streamedAnswer = "";
      let data: TopicAskApiResponse | null = null;

      setChatHistory((current) => [
        ...current,
        {
          id: assistantId,
          role: "assistant",
          content: "",
          confidence: "low",
          citations: [],
        },
      ]);

      if (isSse) {
        await readSseResponse<TopicAskApiResponse>(response, (event) => {
          if (event.type === "delta" && event.chunk) {
            streamedAnswer += event.chunk;
            setChatHistory((current) =>
              current.map((message) =>
                message.id === assistantId
                  ? {
                      ...message,
                      content: streamedAnswer,
                    }
                  : message,
              ),
            );
            return;
          }

          if (event.type === "done" && event.payload) {
            data = event.payload;
          }
        });
      } else {
        data = (await response.json()) as TopicAskApiResponse;
      }

      const finalData: TopicAskApiResponse = data ?? {
        answer: streamedAnswer || FALLBACK_MESSAGE,
        confidence: "low",
        citations: [],
        usedVideoContext: false,
      };

      const fullAnswer = finalData.answer?.trim() ? finalData.answer : streamedAnswer || FALLBACK_MESSAGE;
      setChatHistory((current) =>
        current.map((message) =>
          message.id === assistantId
            ? {
                ...message,
                content: fullAnswer,
                confidence: finalData.confidence,
                citations: finalData.citations ?? [],
                usedVideoContext: finalData.usedVideoContext,
              }
            : message,
        ),
      );

      if (finalData.routingMeta) {
        void recordAiTelemetryInSession(uid, strategyId, {
          taskType: finalData.routingMeta.taskType,
          modelUsed: finalData.routingMeta.modelUsed,
          latencyMs: finalData.routingMeta.latencyMs,
          cacheHit: false,
          fallbackTriggered: finalData.routingMeta.fallbackTriggered,
          fallbackReason: finalData.routingMeta.fallbackReason,
          usedVideoContext: Boolean(finalData.usedVideoContext),
        }).then((result) => {
          if (!result.success) {
            showResultToast("recordAiTelemetryInSession", result);
          }
        });
      }

      void saveChatCacheToSession(uid, strategyId, cacheKey, {
        signature: fileSignature,
        schemaVersion: STUDY_CACHE_SCHEMA_VERSION,
        model: modelKey,
        answer: fullAnswer,
        confidence: finalData.confidence,
        usedVideoContext: finalData.usedVideoContext,
        citations: (finalData.citations ?? []).map((citation) => ({
          sourceType: citation.sourceType,
          sourceName: citation.sourceName,
          sourceYear: citation.sourceYear,
          importanceLevel: citation.importanceLevel,
        })),
      }).then((result) => {
        if (!result.success) {
          showResultToast("saveChatCacheToSession", result);
        }
      });
    } finally {
      setAsking(false);
    }
  }, [uid, strategyId, topic, chatHistory, modelPayload, activeChapterTitle, sessionExamDate, strategy, sourceTruthVersion, getAuthHeaders, showResultToast]);

  return {
    chatHistory,
    asking,
    mobileChatOpen,
    chatEndRef,
    handleAsk,
    setChatHistory,
    setMobileChatOpen,
  };
}

function formatExamTimeRemaining(examDate: string | null, fallbackHours: number | undefined): string {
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
