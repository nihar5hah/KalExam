import {
  Timestamp,
  runTransaction,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from "firebase/firestore";

import type {
  ModelType,
  SourceCitation,
  StrategyResult,
  StrategyResultV1,
  StudyQuestionCard,
  UploadedFile,
} from "@/lib/ai/types";
import { getFirebaseDb } from "@/lib/firebase";
import { initialStudySession } from "@/lib/firestore/study-sessions";
import { isFallbackLikeTopicPayload } from "@/lib/study/fallback-detection";

export type StoredStrategy = {
  strategy: StrategyResult | StrategyResultV1;
  createdAt: Timestamp;
  hoursLeft: number;
  modelType: ModelType;
  syllabusFiles: UploadedFile[];
  studyMaterialFiles: UploadedFile[];
  previousPaperFiles: UploadedFile[];
  studyCache?: Record<
    string,
    {
      signature: string;
      schemaVersion?: string;
      generatedAt: string;
      content: {
        whatToLearn: string[];
        explanation: {
          concept: string;
          simpleExplanation: string;
          example: string;
          examTip: string;
        };
        keyDefinitions?: string[];
        differences?: Array<{
          conceptA: string;
          conceptB: string;
          definition: string;
          role: string;
          example: string;
          examImportance: string;
        }>;
        examplesFromMaterial?: string[];
        examTips?: string[];
        typicalExamQuestions?: StudyQuestionCard[];
        keyExamPoints: string[];
        confidence: "high" | "medium" | "low";
        estimatedTime: string;
        examLikelihoodScore?: number;
        examLikelihoodLabel?: "VERY LIKELY" | "HIGH" | "MEDIUM" | "LOW";
        sourceRefs?: SourceCitation[];
        materialCoverage?: number;
        lowMaterialConfidence?: boolean;
      };
    }
  >;
  studyProgress?: Record<
    string,
    {
      completed: boolean;
      completedAt?: Timestamp;
    }
  >;
};

type CreateStrategyInput = {
  uid: string;
  jobId: string;
  subjectName: string;
  examDate: string | null;
  strategy: StrategyResult;
  hoursLeft: number;
  modelType: ModelType;
  syllabusFiles: UploadedFile[];
  studyMaterialFiles: UploadedFile[];
  previousPaperFiles: UploadedFile[];
};

export async function createStrategy(input: CreateStrategyInput): Promise<{ strategyId: string; created: boolean }> {
  const db = getFirebaseDb();
  const { uid, jobId, subjectName, examDate, ...plan } = input;
  const strategyRef = doc(db, "users", uid, "strategies", jobId);
  const sessionRef = doc(db, "users", uid, "studySessions", jobId);
  // A poll retry or a second tab may finish the same job. Never reset a student's progress.
  const created = await runTransaction(db, async (transaction) => {
    if ((await transaction.get(strategyRef)).exists()) return false;
    const now = serverTimestamp();
    transaction.set(strategyRef, { ...plan, createdAt: now, updatedAt: now });
    transaction.set(sessionRef, initialStudySession({
      userId: uid,
      strategyId: jobId,
      subjectName,
      examDate,
      generatedStrategy: plan.strategy,
      syllabusFiles: plan.syllabusFiles,
      materialFiles: plan.studyMaterialFiles,
    }));
    return true;
  });
  return { strategyId: jobId, created };
}

export async function getStrategyById(uid: string, strategyId: string): Promise<StoredStrategy | null> {
  const db = getFirebaseDb();
  const strategyDocRef = doc(db, "users", uid, "strategies", strategyId);
  const snapshot = await getDoc(strategyDocRef);

  if (!snapshot.exists()) {
    return null;
  }

  return snapshot.data() as StoredStrategy;
}

export async function listRecentStrategies(uid: string, maxItems = 5): Promise<Array<{ id: string; data: StoredStrategy }>> {
  const db = getFirebaseDb();
  const strategiesRef = collection(db, "users", uid, "strategies");
  const recentQuery = query(strategiesRef, orderBy("createdAt", "desc"), limit(maxItems));
  const snapshot = await getDocs(recentQuery);

  return snapshot.docs.map((item) => ({
    id: item.id,
    data: item.data() as StoredStrategy,
  }));
}

export async function saveStudyTopicCache(
  uid: string,
  strategyId: string,
  topicSlug: string,
  cacheEntry: NonNullable<StoredStrategy["studyCache"]>[string]
) {
  if (isFallbackLikeTopicPayload(cacheEntry.content)) {
    return;
  }

  const db = getFirebaseDb();
  const strategyDocRef = doc(db, "users", uid, "strategies", strategyId);

  await updateDoc(strategyDocRef, {
    [`studyCache.${topicSlug}`]: cacheEntry,
  });
}
