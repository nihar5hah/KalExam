import { useState } from "react";

import { StudyTopic } from "@/lib/ai/types";
import { getStrategyById } from "@/lib/firestore/strategies";
import { recordAiTelemetryInSession } from "@/lib/firestore/study-sessions";
import { FALLBACK_MESSAGE } from "@/lib/study/constants";

import {
  QuickActionKey,
  QuickActionState,
  TopicAskApiResponse,
  formatExamTimeRemaining,
} from "./study-types";

export type UseQuickActionsParams = {
  uid: string | undefined;
  strategyId: string | null;
  topic: StudyTopic | null;
  modelPayload: import("./study-types").StudyModelPayload;
  activeChapterTitle: string | undefined;
  sessionExamDate: string | null;
  strategy: import("@/lib/ai/types").StrategyResult | null;
  getAuthHeaders: () => Promise<Record<string, string>>;
  showResultToast: <T>(context: string, result: import("@/lib/firestore/error-handling").FirestoreResult<T>) => void;
  showErrorToast: (context: string, rawError: unknown) => void;
};

export function useQuickActions({
  uid,
  strategyId,
  topic,
  modelPayload,
  activeChapterTitle,
  sessionExamDate,
  strategy,
  getAuthHeaders,
  showResultToast,
  showErrorToast,
}: UseQuickActionsParams) {
  const [quickActions, setQuickActions] = useState<QuickActionState>({
    difference: { loading: false, content: "" },
    example: { loading: false, content: "" },
    examQuestion: { loading: false, content: "" },
    explainSimply: { loading: false, content: "" },
  });

  async function runQuickAction(action: QuickActionKey) {
    if (!strategyId || !topic || !uid) {
      return;
    }

    const actionPrompt: Record<QuickActionKey, string> = {
      difference: `What is the most exam-relevant difference in ${topic.title}?`,
      example: `Give one concise example for ${topic.title} that helps in exams.`,
      examQuestion: `Generate one likely exam question from ${topic.title} with a short ideal answer outline.`,
      explainSimply: `Explain ${topic.title} in very simple revision-note style for last-minute prep.`,
    };

    setQuickActions((current) => ({
      ...current,
      [action]: {
        ...current[action],
        loading: true,
      },
    }));

    const stored = await getStrategyById(uid, strategyId);
    if (!stored) {
      setQuickActions((current) => ({
        ...current,
        [action]: { ...current[action], loading: false, content: FALLBACK_MESSAGE, confidence: "low" },
      }));
      return;
    }

    try {
      const examTimeRemaining = formatExamTimeRemaining(sessionExamDate, strategy?.strategySummary?.hoursLeft);
      const response = await fetch("/api/study/ask", {
        method: "POST",
        headers: await getAuthHeaders(),
        body: JSON.stringify({
          topic: topic.title,
          question: actionPrompt[action],
          files: [...stored.syllabusFiles, ...stored.studyMaterialFiles, ...stored.previousPaperFiles],
          history: [],
          currentChapter: activeChapterTitle ?? topic.chapterTitle,
          examTimeRemaining,
          studyMode: "quick_action",
          examMode: false,
          userIntent: action,
          userId: uid,
          strategyId,
          ...modelPayload,
        }),
      });

      if (!response.ok) {
        setQuickActions((current) => ({
          ...current,
          [action]: { ...current[action], loading: false, content: FALLBACK_MESSAGE, confidence: "low" },
        }));
        return;
      }

      const data = (await response.json()) as TopicAskApiResponse;
      if (data.routingMeta) {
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
      setQuickActions((current) => ({
        ...current,
        [action]: {
          loading: false,
          content: data.answer,
          confidence: data.confidence,
        },
      }));
    } catch (error) {
      showErrorToast("runQuickAction", error);
      setQuickActions((current) => ({
        ...current,
        [action]: { ...current[action], loading: false, content: FALLBACK_MESSAGE, confidence: "low" },
      }));
    }
  }

  function resetQuickActions() {
    setQuickActions({
      difference: { loading: false, content: "" },
      example: { loading: false, content: "" },
      examQuestion: { loading: false, content: "" },
      explainSimply: { loading: false, content: "" },
    });
  }

  return { quickActions, runQuickAction, resetQuickActions };
}
