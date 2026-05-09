import { useState } from "react";

import { StudyTopic, UploadedFile } from "@/lib/ai/types";
import { StrategyResult } from "@/lib/ai/types";
import { recordAiTelemetryInSession, recordQuizAttemptInSession } from "@/lib/firestore/study-sessions";

import {
  ExamModeApiResponse,
  formatExamTimeRemaining,
} from "./study-types";

export type UseExamModeParams = {
  uid: string | undefined;
  strategyId: string | null;
  topic: StudyTopic | null;
  contextFiles: UploadedFile[];
  modelPayload: import("./study-types").StudyModelPayload;
  activeChapterTitle: string | undefined;
  sessionExamDate: string | null;
  strategy: StrategyResult | null;
  getAuthHeaders: () => Promise<Record<string, string>>;
  showResultToast: <T>(context: string, result: import("@/lib/firestore/error-handling").FirestoreResult<T>) => void;
};

export function useExamMode({
  uid,
  strategyId,
  topic,
  contextFiles,
  modelPayload,
  activeChapterTitle,
  sessionExamDate,
  strategy,
  getAuthHeaders,
  showResultToast,
}: UseExamModeParams) {
  const [examMode, setExamMode] = useState<ExamModeApiResponse | null>(null);
  const [examModeLoading, setExamModeLoading] = useState(false);

  async function handleExamMode() {
    if (!topic || !contextFiles.length) {
      return;
    }

    setExamModeLoading(true);

    try {
      const examTimeRemaining = formatExamTimeRemaining(sessionExamDate, strategy?.strategySummary?.hoursLeft);
      const response = await fetch("/api/study/exam-mode", {
        method: "POST",
        headers: await getAuthHeaders(),
        body: JSON.stringify({
          topic: topic.title,
          files: contextFiles,
          currentChapter: activeChapterTitle ?? topic.chapterTitle,
          examTimeRemaining,
          studyMode: "exam_mode",
          examMode: true,
          userIntent: "generate likely exam questions",
          userId: uid,
          strategyId,
          ...modelPayload,
        }),
      });

      if (!response.ok) {
        setExamMode(null);
        return;
      }

      const data = (await response.json()) as ExamModeApiResponse;
      setExamMode(data);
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

      if (uid && strategyId && topic) {
        const quizResult = await recordQuizAttemptInSession(uid, strategyId, topic.slug, {
          score: data.readinessScore,
          durationSeconds: 120,
        });
        if (!quizResult.success) {
          showResultToast("recordQuizAttemptInSession", quizResult);
        }
      }
    } finally {
      setExamModeLoading(false);
    }
  }

  function resetExamMode() {
    setExamMode(null);
  }

  return { examMode, examModeLoading, handleExamMode, resetExamMode };
}
