import { useEffect, useState } from "react";
import { toast } from "sonner";

import {
  STUDY_CACHE_SCHEMA_VERSION,
  getStudySignature,
  recordStudyCacheHit,
  requestStudy,
  type StudyContext,
  type TopicStudyApiResponse,
} from "@/components/hooks/study-types";
import { normalizeStrategyResult, type StrategyResult, type StudyTopic } from "@/lib/ai/types";
import { listStudySources, type StudySourceRecord } from "@/lib/firestore/sources";
import {
  getStrategyById,
  listRecentStrategies,
  saveStudyTopicCache,
  type StoredStrategy,
} from "@/lib/firestore/strategies";
import { getStudySessionByStrategyId, type StudySession } from "@/lib/firestore/study-sessions";
import { isFallbackLikeTopicPayload } from "@/lib/study/fallback-detection";

export type StudyPlan = {
  uid: string;
  strategyId: string;
  stored: StoredStrategy;
  session: StudySession | null;
  sessionId?: string;
  strategy: StrategyResult;
  topic: StudyTopic;
  sources: StudySourceRecord[];
  sourcesReadOnly: boolean;
};

type PlanState = {
  plan?: StudyPlan;
  error?: string;
  recent?: Array<{ id: string; createdAt?: string; topicCount?: number; coverage?: string }>;
};

export function useStudySession(uid: string, strategyId: string, topicSlug: string): PlanState {
  const [state, setState] = useState<PlanState>({});
  useEffect(() => {
    let active = true;

    async function load() {
      try {
        const stored = strategyId && !strategyId.includes("/") ? await getStrategyById(uid, strategyId) : null;
        if (!active) return;
        const strategy = stored && normalizeStrategyResult(stored.strategy, stored.hoursLeft, stored.modelType);
        const topic = strategy?.topics.find((item) => item.slug === topicSlug);
        if (!stored || !strategy || !topic) {
          const recent = await listRecentStrategies(uid, 5);
          if (!active) return;
          setState({
            error: stored ? "This topic is missing from the selected plan." : "Choose a recent plan to continue studying.",
            recent: recent.map(({ id, data }) => ({
              id,
              createdAt: data.createdAt?.toDate?.().toLocaleDateString(),
              topicCount: "topics" in data.strategy ? data.strategy.topics.length : undefined,
              coverage: "strategySummary" in data.strategy
                ? data.strategy.strategySummary.estimatedCoverage : data.strategy.estimatedCoverage,
            })),
          });
          return;
        }
        const [session, sources] = await Promise.all([
          getStudySessionByStrategyId(uid, strategyId),
          listStudySources(uid, strategyId),
        ]);
        if (!active) return;
        if (!sources.success && sources.code !== "firestore_permission_denied") throw new Error("Sources unavailable");
        if (session?.data.deletedAt) {
          setState({ error: "This study session has been deleted." });
          return;
        }
        setState({ plan: {
          uid, strategyId, stored, strategy, topic,
          session: session?.data ?? null, sessionId: session?.id,
          sources: sources.success ? sources.data : [], sourcesReadOnly: !sources.success,
        } });
      } catch {
        if (active) setState({ error: "We couldn’t open this plan. Check your connection and try again." });
      }
    }

    void load();
    return () => { active = false; };
  }, [strategyId, topicSlug, uid]);

  return state;
}

type LessonState = { data?: TopicStudyApiResponse; signature?: string; error?: string };

export function useLesson(plan: StudyPlan, context: StudyContext, sources: StudySourceRecord[]): LessonState {
  const [lesson, setLesson] = useState<LessonState>({});
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const { uid, strategyId, topic, stored } = plan;
      try {
        const signature = await getStudySignature(context.files, sources, context.model);
        if (signal.aborted) return;
        const cached = plan.sourcesReadOnly ? undefined : stored.studyCache?.[topic.slug];
        if (cached?.signature === signature && cached.schemaVersion === STUDY_CACHE_SCHEMA_VERSION
          && !isFallbackLikeTopicPayload(cached.content)) {
          setLesson({ data: cached.content, signature });
          recordStudyCacheHit(context, "topic_description");
          return;
        }
        const data = await requestStudy<TopicStudyApiResponse>(context, "topic", {
          priority: topic.priority, outlineOnly: false,
          studyMode: "learn", userIntent: "topic overview and exam-focused summary",
        }, signal);
        if (signal.aborted) return;
        setLesson({ data, signature });
        if (!plan.sourcesReadOnly && !data.routingMeta?.fallbackTriggered && !isFallbackLikeTopicPayload(data)) {
          try {
            await saveStudyTopicCache(uid, strategyId, topic.slug, {
              signature, schemaVersion: STUDY_CACHE_SCHEMA_VERSION, generatedAt: new Date().toISOString(), content: data,
            });
          } catch {
            if (!signal.aborted) toast.warning("These notes couldn’t be saved for your next visit.");
          }
        }
      } catch {
        if (!signal.aborted) setLesson({ error: "We couldn’t load these notes. Check your connection and try again." });
      }
    }
    void load();
    return () => controller.abort();
  }, [context, plan, sources]);
  return lesson;
}
