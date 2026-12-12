import { FieldValue, Timestamp } from "firebase-admin/firestore";

import { StrategyResult, UploadedFile } from "@/lib/ai/types";
import { getAdminFirestore } from "@/lib/firebase-admin";

export type StrategyJobStage =
  | "queued"
  | "extracting_text"
  | "analyzing_chapters"
  | "generating_strategy"
  | "preparing_study_content"
  | "complete"
  | "failed";

export type StrategyJobStatus = "running" | "complete" | "failed";

export type StrategyPipelineRequest = {
  hoursLeft: number;
  syllabusFiles: UploadedFile[];
  syllabusTextInput?: string;
  studyMaterialFiles: UploadedFile[];
  previousPaperFiles: UploadedFile[];
  modelType?: "gemini" | "custom";
  modelConfig?: {
    baseUrl?: string;
    apiKey?: string;
    modelName?: string;
  } | null;
};

export type StrategyJobDoc = {
  jobId: string;
  userId: string;
  status: StrategyJobStatus;
  stage: StrategyJobStage;
  progress: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  completedAt?: Timestamp;
  failedAt?: Timestamp;
  strategy?: StrategyResult;
  error?: string;
  errorCode?: string;
  retryCount: number;
  maxRetries: number;
  clientJobId?: string;
  request?: StrategyPipelineRequest;
  leaseExpiresAt?: Timestamp;
};

function jobDocRef(userId: string, jobId: string) {
  const db = getAdminFirestore();
  return db.collection("users").doc(userId).collection("strategyJobs").doc(jobId);
}

export async function createStrategyJobDoc(input: {
  jobId: string;
  userId: string;
  stage: StrategyJobStage;
  progress: number;
  clientJobId?: string;
  request?: StrategyPipelineRequest;
}): Promise<void> {
  const ref = jobDocRef(input.userId, input.jobId);

  const now = FieldValue.serverTimestamp();

  await ref.set({
    jobId: input.jobId,
    userId: input.userId,
    status: "running" as const,
    stage: input.stage,
    progress: input.progress,
    retryCount: 0,
    maxRetries: 2,
    clientJobId: input.clientJobId ?? null,
    request: input.request ? JSON.parse(JSON.stringify(input.request)) : null,
    createdAt: now,
    updatedAt: now,
  });
}

export async function getStrategyJobDoc(
  userId: string,
  jobId: string,
): Promise<StrategyJobDoc | null> {
  const ref = jobDocRef(userId, jobId);
  const snapshot = await ref.get();

  if (!snapshot.exists) {
    return null;
  }

  const data = snapshot.data() as StrategyJobDoc;
  if (data.userId !== userId) {
    return null;
  }

  return data;
}

export async function updateStrategyJobDoc(
  userId: string,
  jobId: string,
  patch: Partial<
    Pick<
      StrategyJobDoc,
      "status" | "stage" | "progress" | "error" | "errorCode" | "strategy" | "completedAt" | "failedAt" | "retryCount"
    >
  >,
): Promise<void> {
  const ref = jobDocRef(userId, jobId);
  const update: Record<string, unknown> = { ...patch, updatedAt: FieldValue.serverTimestamp() };

  // Remove undefined values so Firestore doesn't reject them
  for (const key of Object.keys(update)) {
    if (update[key] === undefined) {
      delete update[key];
    }
  }

  await ref.update(update);
}

export async function completeStrategyJob(
  userId: string,
  jobId: string,
  strategy: StrategyResult,
): Promise<void> {
  const ref = jobDocRef(userId, jobId);
  const now = FieldValue.serverTimestamp();

  await ref.update({
    status: "complete",
    stage: "complete",
    progress: 100,
    // Omit optional undefined fields at the same JSON boundary used by the client.
    strategy: JSON.parse(JSON.stringify(strategy)),
    completedAt: now,
    updatedAt: now,
    error: FieldValue.delete(),
    errorCode: FieldValue.delete(),
    failedAt: FieldValue.delete(),
    leaseExpiresAt: FieldValue.delete(),
  });
}

export async function findJobByClientJobId(
  userId: string,
  clientJobId: string,
): Promise<StrategyJobDoc | null> {
  const db = getAdminFirestore();
  const snapshot = await db
    .collection("users")
    .doc(userId)
    .collection("strategyJobs")
    .where("clientJobId", "==", clientJobId)
    .limit(1)
    .get();

  if (snapshot.empty) {
    return null;
  }

  return snapshot.docs[0].data() as StrategyJobDoc;
}

export async function listStaleJobs(maxAgeMs: number): Promise<StrategyJobDoc[]> {
  const db = getAdminFirestore();
  const cutoff = Timestamp.fromMillis(Date.now() - maxAgeMs);

  const snapshot = await db
    .collectionGroup("strategyJobs")
    .where("status", "==", "running")
    .where("updatedAt", "<", cutoff)
    .limit(100)
    .get();

  return snapshot.docs.map((doc) => doc.data() as StrategyJobDoc);
}

export async function markJobFailed(
  userId: string,
  jobId: string,
  error: string,
  errorCode?: string,
): Promise<void> {
  const ref = jobDocRef(userId, jobId);
  const now = FieldValue.serverTimestamp();

  await ref.update({
    status: "failed",
    stage: "failed",
    progress: 100,
    error,
    errorCode: errorCode ?? null,
    failedAt: now,
    updatedAt: now,
    leaseExpiresAt: FieldValue.delete(),
  });
}

export async function resetJobForRetry(stale: StrategyJobDoc): Promise<"skip" | "retry" | "failed"> {
  const ref = jobDocRef(stale.userId, stale.jobId);
  return getAdminFirestore().runTransaction(async (transaction) => {
    const job = (await transaction.get(ref)).data() as StrategyJobDoc | undefined;
    // A browser or another worker may have resumed the job since the stale query.
    if (!job || job.status !== "running" || !job.updatedAt.isEqual(stale.updatedAt)
      || (job.leaseExpiresAt?.toMillis() ?? 0) > Date.now()) return "skip";

    const now = FieldValue.serverTimestamp();
    if (job.retryCount >= job.maxRetries || job.request?.modelType === "custom") {
      const custom = job.request?.modelType === "custom";
      transaction.update(ref, {
        status: "failed", stage: "failed", progress: 100,
        error: custom ? "Re-enter your custom model details to restart this plan." : "Generation timed out. Try again.",
        errorCode: custom ? "redacted_custom_model_key" : "stale_timeout",
        failedAt: now, updatedAt: now, leaseExpiresAt: FieldValue.delete(),
      });
      return "failed";
    }

    transaction.update(ref, {
      stage: "queued",
      progress: 35,
      retryCount: job.retryCount + 1,
      updatedAt: now,
      leaseExpiresAt: FieldValue.delete(),
    });
    return "retry";
  });
}

export async function claimStrategyJobRun(
  userId: string,
  jobId: string,
  leaseMs: number,
): Promise<boolean> {
  const db = getAdminFirestore();
  const ref = jobDocRef(userId, jobId);
  const nowMs = Date.now();
  const leaseExpiresAt = Timestamp.fromMillis(nowMs + leaseMs);

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) {
      return false;
    }

    const job = snapshot.data() as StrategyJobDoc;
    if (job.status !== "running") {
      return false;
    }

    const existingLeaseMs = job.leaseExpiresAt?.toMillis?.() ?? 0;
    if (existingLeaseMs > nowMs) {
      return false;
    }

    transaction.update(ref, {
      leaseExpiresAt,
      updatedAt: FieldValue.serverTimestamp(),
    });
    return true;
  });
}

export async function countRunningJobs(userId: string): Promise<number> {
  const db = getAdminFirestore();
  const snapshot = await db
    .collection("users")
    .doc(userId)
    .collection("strategyJobs")
    .where("status", "==", "running")
    .count()
    .get();

  return snapshot.data().count;
}
