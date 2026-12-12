import {
  Timestamp,
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  runTransaction,
  startAfter,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from "firebase/firestore";

import { studyMinutes, type StrategyResult, type UploadedFile } from "@/lib/ai/types";
import { getFirebaseDb } from "@/lib/firebase";
import { FirestoreResult, toFirestoreResult } from "@/lib/firestore/error-handling";
import {
  isFallbackLikeChatPayload,
  isFallbackLikeLearnPayload,
} from "@/lib/study/fallback-detection";

/**
 * Recursively replaces every `undefined` value with `null` so that Firestore
 * never rejects the payload with "Unsupported field value: undefined".
 */
function sanitizeForFirestore<T>(value: T): T {
  if (value === undefined) return null as unknown as T;
  if (value === null) return value;
  if (Array.isArray(value)) return value.map(sanitizeForFirestore) as unknown as T;
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = sanitizeForFirestore(v);
    }
    return out as T;
  }
  return value;
}

export type StudySession = {
  userId: string;
  strategyId: string;
  subjectName: string;
  syllabusFiles: UploadedFile[];
  materialFiles: UploadedFile[];
  generatedStrategy: StrategyResult;
  chatCache: Record<
    string,
    {
      signature: string;
      schemaVersion: string;
      generatedAt: string;
      model: string;
      answer: string;
      confidence: "high" | "medium" | "low";
      usedVideoContext?: boolean;
      citations: Array<{
        sourceType: string;
        sourceName: string;
        sourceYear?: string;
        importanceLevel: string;
      }>;
    }
  >;
  studyAnswerCache: Record<
    string,
    {
      signature: string;
      schemaVersion: string;
      generatedAt: string;
      model: string;
      item: string;
      answer: {
        conceptExplanation: string;
        example: string;
        examTip: string;
        typicalExamQuestion: string;
        fullAnswer: string;
        confidence: "high" | "medium" | "low";
        citations: Array<{
          sourceType: string;
          sourceName: string;
          sourceYear?: string;
          importanceLevel: string;
        }>;
      };
    }
  >;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  progress: {
    completedTopics: number;
    totalTopics: number;
    percentage: number;
  };
  readinessScore: number;
  examReadinessTimeline: Array<{
    timestamp: string;
    score: number;
  }>;
  dashboardMetrics?: {
    todaysFocusTopic?: string | null;
    weakestTopic?: string | null;
    weakestChapter?: string | null;
    estimatedHoursRemaining: number;
    suggestedStudyPath: string[];
  };
  examDate?: string | null;
  topicProgress: Record<
    string,
    {
      status: "not_started" | "learning" | "completed";
      timeSpent: number;
      confidence: number;
      quizAttempts?: number;
      revisitCount: number;
      skippedCount: number;
      lastInteraction?: Timestamp;
      completedAt?: Timestamp;
    }
  >;
  lastOpenedAt?: Timestamp;
  deletedAt?: Timestamp;
  aiTelemetry?: {
    events: Array<{
      timestamp: string;
      taskType: string;
      modelUsed: string;
      latencyMs: number;
      cacheHit: boolean;
      fallbackTriggered: boolean;
      fallbackReason?: string;
      usedVideoContext?: boolean;
    }>;
    summary?: {
      totalCalls: number;
      cacheHits: number;
      fallbackCalls: number;
      averageLatencyMs: number;
    };
  };
};

export type AiTelemetryEvent = {
  taskType: string;
  modelUsed: string;
  latencyMs: number;
  cacheHit: boolean;
  fallbackTriggered: boolean;
  fallbackReason?: string;
  usedVideoContext?: boolean;
};

type CreateStudySessionInput = {
  userId: string;
  strategyId: string;
  subjectName: string;
  syllabusFiles: UploadedFile[];
  materialFiles: UploadedFile[];
  generatedStrategy: StrategyResult;
  examDate?: string | null;
};

function toProgress(strategy: StrategyResult): StudySession["progress"] {
  const totalTopics = strategy.topics.length;
  return {
    completedTopics: 0,
    totalTopics,
    percentage: 0,
  };
}

function toInitialTopicProgress(strategy: StrategyResult): StudySession["topicProgress"] {
  return strategy.topics.reduce<StudySession["topicProgress"]>((accumulator, topic) => {
    accumulator[topic.slug] = {
      status: "not_started",
      timeSpent: 0,
      confidence: 0,
      revisitCount: 0,
      skippedCount: 0,
    };
    return accumulator;
  }, {});
}

function clamp(num: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, num));
}

function computeReadiness(topicProgress: StudySession["topicProgress"], totalTopics: number): number {
  const entries = Object.values(topicProgress);
  if (!entries.length || totalTopics <= 0) {
    return 0;
  }

  const completed = entries.filter((entry) => entry.status === "completed").length;
  const confidenceAvg = Math.round(
    entries.reduce((sum, entry) => sum + (entry.confidence ?? 0), 0) / entries.length,
  );
  const skippedPenalty = entries.reduce((sum, entry) => sum + (entry.skippedCount ?? 0), 0) * 2;
  const completionComponent = Math.round((completed / totalTopics) * 70);
  const confidenceComponent = Math.round((confidenceAvg / 100) * 30);

  return clamp(completionComponent + confidenceComponent - skippedPenalty, 0, 100);
}

function computeDashboardMetrics(
  strategy: StrategyResult,
  topicProgress: StudySession["topicProgress"],
): NonNullable<StudySession["dashboardMetrics"]> {
  const topics = strategy.topics;
  const byWeakness = [...topics]
    .map((topic) => {
      const progress = topicProgress[topic.slug];
      const confidence = progress?.confidence ?? 0;
      const revisit = progress?.revisitCount ?? 0;
      const skipped = progress?.skippedCount ?? 0;
      const likelihood = topic.examLikelihoodScore ?? 0;
      const score = likelihood + (100 - confidence) + revisit * 6 + skipped * 8;
      return { topic, score };
    })
    .sort((a, b) => b.score - a.score);

  const weakest = byWeakness[0]?.topic;
  const incomplete = byWeakness.map(({ topic }) => topic)
    .filter((topic) => topicProgress[topic.slug]?.status !== "completed");
  const todaysFocus = incomplete.find((topic) => topic.estimatedTime !== "Optional") ?? incomplete[0];

  const weakestChapter = strategy.chapters
    .map((chapter) => {
      const chapterConfidence = chapter.topics.reduce((sum, chapterTopic) => {
        const confidence = topicProgress[chapterTopic.slug]?.confidence ?? 0;
        return sum + confidence;
      }, 0);
      const avgConfidence = chapter.topics.length ? chapterConfidence / chapter.topics.length : 0;
      return { title: chapter.chapterTitle, avgConfidence };
    })
    .sort((a, b) => a.avgConfidence - b.avgConfidence)[0]?.title;

  const remainingMinutes = incomplete.reduce((total, topic) => total + studyMinutes(topic.estimatedTime), 0);
  const estimatedHoursRemaining = remainingMinutes / 60;

  return {
    todaysFocusTopic: todaysFocus?.title ?? null,
    weakestTopic: weakest?.title ?? null,
    weakestChapter: weakestChapter ?? null,
    estimatedHoursRemaining,
    suggestedStudyPath: incomplete.slice(0, 4).map((topic) => topic.title),
  };
}

function buildReadinessTimeline(
  current: StudySession["examReadinessTimeline"] | undefined,
  score: number,
): StudySession["examReadinessTimeline"] {
  const next = [...(current ?? []), { timestamp: new Date().toISOString(), score }];
  return next.slice(-30);
}

export function initialStudySession(input: CreateStudySessionInput) {
  const initialTopicProgress = toInitialTopicProgress(input.generatedStrategy);
  return {
    userId: input.userId,
    strategyId: input.strategyId,
    subjectName: input.subjectName,
    syllabusFiles: input.syllabusFiles,
    materialFiles: input.materialFiles,
    generatedStrategy: input.generatedStrategy,
    chatCache: {},
    studyAnswerCache: {},
    progress: toProgress(input.generatedStrategy),
    readinessScore: 0,
    examReadinessTimeline: [{ timestamp: new Date().toISOString(), score: 0 }],
    dashboardMetrics: computeDashboardMetrics(input.generatedStrategy, initialTopicProgress),
    examDate: input.examDate ?? null,
    topicProgress: initialTopicProgress,
    lastOpenedAt: null,
    deletedAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

export async function listStudySessions(userId: string, maxItems = 20): Promise<Array<{ id: string; data: StudySession }>> {
  const db = getFirebaseDb();
  const sessionCollection = collection(db, "users", userId, "studySessions");
  const items: Array<{ id: string; data: StudySession }> = [];
  let sessionsQuery = query(sessionCollection, orderBy("updatedAt", "desc"), limit(maxItems));
  while (items.length < maxItems) {
    const { docs } = await getDocs(sessionsQuery);
    for (const item of docs) {
      const data = item.data() as StudySession;
      if (!data.deletedAt) items.push({ id: item.id, data });
      if (items.length === maxItems) break;
    }
    if (docs.length < maxItems) break;
    sessionsQuery = query(sessionCollection, orderBy("updatedAt", "desc"), startAfter(docs[docs.length - 1]), limit(maxItems));
  }
  return items;
}

export async function renameStudySession(userId: string, sessionId: string, subjectName: string) {
  const db = getFirebaseDb();
  const sessionRef = doc(db, "users", userId, "studySessions", sessionId);
  await updateDoc(sessionRef, {
    subjectName,
    updatedAt: serverTimestamp(),
  });
}

export async function softDeleteStudySession(userId: string, sessionId: string) {
  const db = getFirebaseDb();
  const sessionRef = doc(db, "users", userId, "studySessions", sessionId);
  await updateDoc(sessionRef, {
    deletedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

async function findSession(userId: string, strategyId: string) {
  const sessions = collection(getFirebaseDb(), "users", userId, "studySessions");
  try {
    const snapshot = await getDocs(query(sessions, where("strategyId", "==", strategyId), limit(1)));
    return snapshot.docs[0] ?? null;
  } catch (error) {
    // Legacy deployments may only grant access to strategies.
    if (error instanceof Error && "code" in error && error.code === "permission-denied") return null;
    throw error;
  }
}

async function getSessionRefByStrategyId(userId: string, strategyId: string) {
  return (await findSession(userId, strategyId))?.ref ?? null;
}

export async function getStudySessionByStrategyId(
  userId: string,
  strategyId: string,
): Promise<{ id: string; data: StudySession } | null> {
  const snapshot = await findSession(userId, strategyId);
  return snapshot ? { id: snapshot.id, data: snapshot.data() as StudySession } : null;
}

type TopicEvent =
  | { type: "open" | "skip" }
  | { type: "complete"; durationSeconds: number; confidence: number }
  | { type: "quiz"; durationSeconds?: number; score: number };

async function updateTopicProgress(
  userId: string,
  strategyId: string,
  topicSlug: string,
  event: TopicEvent,
): Promise<FirestoreResult> {
  try {
    const db = getFirebaseDb();
    const sessionRef = await getSessionRefByStrategyId(userId, strategyId);
    if (!sessionRef && event.type !== "complete") {
      return { success: false, error: "Study session not found.", code: "firestore_not_found" };
    }

    await runTransaction(db, async (transaction) => {
      const data = sessionRef ? (await transaction.get(sessionRef)).data() as StudySession | undefined : null;
      const now = serverTimestamp();
      // Older plans only have a strategy. For newer ones both views must agree after every write.
      if (event.type === "complete") {
        transaction.update(doc(db, "users", userId, "strategies", strategyId), {
          [`studyProgress.${topicSlug}.completed`]: true,
          [`studyProgress.${topicSlug}.completedAt`]: now,
          updatedAt: now,
        });
      }
      if (!sessionRef || !data) return;

      const strategy = data.generatedStrategy;
      const current = data.topicProgress?.[topicSlug];
      const next = {
        status: current?.status ?? "not_started",
        timeSpent: current?.timeSpent ?? 0,
        confidence: current?.confidence ?? 0,
        revisitCount: current?.revisitCount ?? 0,
        skippedCount: current?.skippedCount ?? 0,
      };
      if (event.type === "open" && current?.lastInteraction) next.revisitCount++;
      if (event.type === "skip" && next.status !== "completed") next.skippedCount++;
      if (event.type !== "skip" && next.status !== "completed") next.status = "learning";
      if (event.type === "complete" || event.type === "quiz") {
        next.timeSpent += Math.max(0, Math.round(event.durationSeconds ?? 0));
        if (event.type === "quiz") {
          const score = current?.quizAttempts ? next.confidence * 0.6 + event.score * 0.4 : event.score;
          next.confidence = clamp(Math.round(score), 0, 100);
        } else if (!current?.quizAttempts && !next.confidence) {
          next.confidence = clamp(Math.round(event.confidence), 0, 100);
        }
      }
      if (event.type === "complete") next.status = "completed";

      const topicProgress = { ...data.topicProgress, [topicSlug]: next };
      const totalTopics = strategy.topics.length;
      const completedTopics = strategy.topics.filter((topic) => topicProgress[topic.slug]?.status === "completed").length;
      const readiness = computeReadiness(topicProgress, totalTopics);
      transaction.update(sessionRef, {
        [`topicProgress.${topicSlug}`]: {
          ...current, ...next, lastInteraction: now,
          ...(event.type === "complete" ? { completedAt: now } : {}),
          ...(event.type === "quiz" ? { quizAttempts: (current?.quizAttempts ?? 0) + 1 } : {}),
        },
        lastOpenedAt: now,
        progress: { completedTopics, totalTopics, percentage: totalTopics ? Math.round(completedTopics * 100 / totalTopics) : 0 },
        readinessScore: readiness,
        examReadinessTimeline: buildReadinessTimeline(data.examReadinessTimeline, readiness),
        dashboardMetrics: computeDashboardMetrics(strategy, topicProgress),
        updatedAt: now,
      });
    });
    return { success: true, data: undefined };
  } catch (error) {
    return toFirestoreResult(error, "firestore_write_failed");
  }
}

export function markTopicLearningInSession(userId: string, strategyId: string, topicSlug: string): Promise<FirestoreResult> {
  return updateTopicProgress(userId, strategyId, topicSlug, { type: "open" });
}

export function markTopicSkippedInSession(userId: string, strategyId: string, topicSlug: string): Promise<FirestoreResult> {
  return updateTopicProgress(userId, strategyId, topicSlug, { type: "skip" });
}

export function markTopicCompletedInSession(
  userId: string,
  strategyId: string,
  topicSlug: string,
  durationSeconds = 0,
  confidence = 75,
): Promise<FirestoreResult> {
  return updateTopicProgress(userId, strategyId, topicSlug, { type: "complete", durationSeconds, confidence });
}

export function recordQuizAttemptInSession(
  userId: string,
  strategyId: string,
  topicSlug: string,
  payload: { score: number; durationSeconds?: number },
): Promise<FirestoreResult> {
  return updateTopicProgress(userId, strategyId, topicSlug, { type: "quiz", ...payload });
}

// Keep punctuation, Unicode and long question suffixes distinct without using them as field paths.
export async function normalizeCacheKey(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input.trim()));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function getChatCacheFromSession(
  userId: string,
  strategyId: string,
  cacheKey: string,
  signature: string,
  schemaVersion: string,
) {
  const data = (await findSession(userId, strategyId))?.data() as StudySession | undefined;
  const key = await normalizeCacheKey(cacheKey);
  const entry = data?.chatCache?.[key];

  if (!entry) {
    return null;
  }

  if (entry.signature !== signature || entry.schemaVersion !== schemaVersion) {
    return null;
  }

  if (isFallbackLikeChatPayload({ answer: entry.answer })) {
    return null;
  }

  return {
    answer: entry.answer,
    confidence: entry.confidence,
    usedVideoContext: entry.usedVideoContext,
    citations: entry.citations,
    model: entry.model,
  };
}

export async function saveChatCacheToSession(
  userId: string,
  strategyId: string,
  cacheKey: string,
  payload: {
    signature: string;
    schemaVersion: string;
    model: string;
    answer: string;
    confidence: "high" | "medium" | "low";
    usedVideoContext?: boolean;
    citations: Array<{
      sourceType: string;
      sourceName: string;
      sourceYear?: string;
      importanceLevel: string;
    }>;
  },
): Promise<FirestoreResult> {
  if (isFallbackLikeChatPayload({ answer: payload.answer })) {
    return { success: true, data: undefined };
  }

  try {
    const sessionRef = await getSessionRefByStrategyId(userId, strategyId);
    if (!sessionRef) {
      return { success: false, error: "Study session not found.", code: "firestore_not_found" };
    }

    const key = await normalizeCacheKey(cacheKey);

    await updateDoc(sessionRef, {
      [`chatCache.${key}`]: sanitizeForFirestore({
        signature: payload.signature,
        schemaVersion: payload.schemaVersion,
        generatedAt: new Date().toISOString(),
        model: payload.model,
        answer: payload.answer,
        confidence: payload.confidence,
        usedVideoContext: payload.usedVideoContext ?? false,
        citations: payload.citations,
      }),
      updatedAt: serverTimestamp(),
    });

    return { success: true, data: undefined };
  } catch (error) {
    return toFirestoreResult(error, "firestore_write_failed");
  }
}

export async function getStudyAnswerCacheFromSession(
  userId: string,
  strategyId: string,
  cacheKey: string,
  signature: string,
  schemaVersion: string,
) {
  const data = (await findSession(userId, strategyId))?.data() as StudySession | undefined;
  const key = await normalizeCacheKey(cacheKey);
  const entry = data?.studyAnswerCache?.[key];

  if (!entry) {
    return null;
  }

  if (entry.signature !== signature || entry.schemaVersion !== schemaVersion) {
    return null;
  }

  return {
    ...entry.answer,
    model: entry.model,
  };
}

export async function saveStudyAnswerCacheToSession(
  userId: string,
  strategyId: string,
  cacheKey: string,
  payload: {
    signature: string;
    schemaVersion: string;
    model: string;
    item: string;
    answer: {
      conceptExplanation: string;
      example: string;
      examTip: string;
      typicalExamQuestion: string;
      fullAnswer: string;
      confidence: "high" | "medium" | "low";
      citations: Array<{
        sourceType: string;
        sourceName: string;
        sourceYear?: string;
        importanceLevel: string;
      }>;
    };
  },
): Promise<FirestoreResult> {
  if (isFallbackLikeChatPayload({ answer: payload.answer })) {
    return { success: true, data: undefined };
  }

  if (isFallbackLikeLearnPayload(payload.answer)) {
    return { success: true, data: undefined };
  }

  try {
    const sessionRef = await getSessionRefByStrategyId(userId, strategyId);
    if (!sessionRef) {
      return { success: false, error: "Study session not found.", code: "firestore_not_found" };
    }

    const key = await normalizeCacheKey(cacheKey);
    await updateDoc(sessionRef, {
      [`studyAnswerCache.${key}`]: sanitizeForFirestore({
        signature: payload.signature,
        schemaVersion: payload.schemaVersion,
        generatedAt: new Date().toISOString(),
        model: payload.model,
        item: payload.item,
        answer: payload.answer,
      }),
      updatedAt: serverTimestamp(),
    });

    return { success: true, data: undefined };
  } catch (error) {
    return toFirestoreResult(error, "firestore_write_failed");
  }
}

export async function recordAiTelemetryInSession(
  userId: string,
  strategyId: string,
  event: AiTelemetryEvent,
): Promise<FirestoreResult> {
  try {
    const snapshot = await findSession(userId, strategyId);
    if (!snapshot) {
      return { success: false, error: "Study session not found.", code: "firestore_not_found" };
    }

    const data = snapshot.data() as StudySession;
    const existingEvents = data?.aiTelemetry?.events ?? [];

    const nextEvents = [
      ...existingEvents,
      {
        timestamp: new Date().toISOString(),
        taskType: event.taskType,
        modelUsed: event.modelUsed,
        latencyMs: Math.max(0, Math.round(event.latencyMs)),
        cacheHit: Boolean(event.cacheHit),
        fallbackTriggered: Boolean(event.fallbackTriggered),
        fallbackReason: event.fallbackReason,
        usedVideoContext: event.usedVideoContext,
      },
    ].slice(-150);

    const totalCalls = nextEvents.length;
    const cacheHits = nextEvents.filter((item) => item.cacheHit).length;
    const fallbackCalls = nextEvents.filter((item) => item.fallbackTriggered).length;
    const averageLatencyMs = totalCalls
      ? Math.round(nextEvents.reduce((sum, item) => sum + (item.latencyMs || 0), 0) / totalCalls)
      : 0;

    await updateDoc(snapshot.ref, {
      aiTelemetry: sanitizeForFirestore({
        events: nextEvents,
        summary: {
          totalCalls,
          cacheHits,
          fallbackCalls,
          averageLatencyMs,
        },
      }),
      updatedAt: serverTimestamp(),
    });

    return { success: true, data: undefined };
  } catch (error) {
    return toFirestoreResult(error, "firestore_write_failed");
  }
}
