import { useCallback, useEffect, useMemo, useState } from "react";
import { MutableRefObject } from "react";

import { StudyTopic } from "@/lib/ai/types";
import {
  StrategyResult,
} from "@/lib/ai/types";
import { markTopicCompleted } from "@/lib/firestore/strategies";
import { markTopicCompletedInSession } from "@/lib/firestore/study-sessions";

export type UseTopicProgressParams = {
  uid: string | undefined;
  strategyId: string | null;
  topic: StudyTopic | null;
  strategy: StrategyResult | null;
  initialCompletionMap: Record<string, boolean>;
  topicOpenedAtRef: MutableRefObject<number | null>;
  showErrorToast: (context: string, rawError: unknown) => void;
  showResultToast: <T>(context: string, result: import("@/lib/firestore/error-handling").FirestoreResult<T>) => void;
  completed: boolean;
  setCompleted: (value: boolean | ((prev: boolean) => boolean)) => void;
};

export function useTopicProgress({
  uid,
  strategyId,
  topic,
  strategy,
  initialCompletionMap,
  topicOpenedAtRef,
  showErrorToast,
  showResultToast,
  completed,
  setCompleted,
}: UseTopicProgressParams) {
  const [topicCompletionMap, setTopicCompletionMap] = useState<Record<string, boolean>>(initialCompletionMap);

  // Sync with initialCompletionMap when it changes (e.g., on strategy/topic change)
  useEffect(() => {
    setTopicCompletionMap(initialCompletionMap);
  }, [initialCompletionMap]);

  useEffect(() => {
    if (!topic) {
      setCompleted(false);
      return;
    }

    setCompleted(Boolean(topicCompletionMap[topic.slug]));
  }, [topic, topicCompletionMap, setCompleted]);

  const globalProgress = useMemo(() => {
    if (!strategy) return { completed: 0, total: 0, percent: 0 };
    const total = strategy.topics.length;
    const completedCount = Object.values(topicCompletionMap).filter(Boolean).length;
    return {
      completed: completedCount,
      total,
      percent: total ? Math.round((completedCount / total) * 100) : 0,
    };
  }, [strategy, topicCompletionMap]);

  const handleMarkCompleted = useCallback(async () => {
    if (!uid || !strategyId || !topic) return;

    try {
      const openedAt = topicOpenedAtRef.current ?? Date.now();
      const elapsedSeconds = Math.max(0, Math.round((Date.now() - openedAt) / 1000));

      const [, sessionResult] = await Promise.all([
        markTopicCompleted(uid, strategyId, topic.slug),
        markTopicCompletedInSession(uid, strategyId, topic.slug, elapsedSeconds, 80),
      ]);

      if (sessionResult && !sessionResult.success) {
        showResultToast("markTopicCompletedInSession", sessionResult);
        return;
      }

      setCompleted(true);
      setTopicCompletionMap((current) => ({
        ...current,
        [topic.slug]: true,
      }));
    } catch (error) {
      showErrorToast("handleMarkCompleted", error);
    }
  }, [uid, strategyId, topic, setCompleted, showErrorToast, showResultToast, topicOpenedAtRef]);

  return {
    completed,
    topicCompletionMap,
    globalProgress,
    handleMarkCompleted,
    setTopicCompletionMap,
  };
}
