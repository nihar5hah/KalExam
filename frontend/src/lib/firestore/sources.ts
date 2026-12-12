import {
  arrayRemove,
  collection,
  doc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";

import type { UploadedFile } from "@/lib/ai/types";
import { getFirebaseDb } from "@/lib/firebase";
import { type FirestoreResult, toFirestoreResult } from "@/lib/firestore/error-handling";

export type StudySourceType = "pdf" | "ppt" | "docx" | "text" | "url" | "youtube";
export type StudySourceStatus = "processing" | "indexed" | "error";

export type StudySourceRecord = {
  id: string;
  type: StudySourceType;
  title: string;
  status: StudySourceStatus;
  enabled: boolean;
  fileUrl?: string;
  youtubeUrl?: string;
  websiteUrl?: string;
  videoId?: string;
  aiGeneratedTranscript?: boolean;
  transcriptSource?: "captions" | "ai-reconstructed";
  videoLanguage?: "english" | "hindi" | "other";
  translatedToEnglish?: boolean;
  chunkCount: number;
  errorMessage?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
};

export type UpsertStudySourceInput = {
  id: string;
  type: StudySourceType;
  title: string;
  status: StudySourceStatus;
  enabled?: boolean;
  fileUrl?: string;
  youtubeUrl?: string;
  websiteUrl?: string;
  videoId?: string;
  aiGeneratedTranscript?: boolean;
  transcriptSource?: "captions" | "ai-reconstructed";
  videoLanguage?: "english" | "hindi" | "other";
  translatedToEnglish?: boolean;
  chunkCount?: number;
  errorMessage?: string;
};

function sourcesCollection(uid: string, strategyId: string) {
  const db = getFirebaseDb();
  return collection(db, "users", uid, "strategies", strategyId, "sources");
}

export async function upsertStudySource(
  uid: string,
  strategyId: string,
  source: UpsertStudySourceInput,
): Promise<FirestoreResult> {
  try {
    const db = getFirebaseDb();
    const sourceRef = doc(db, "users", uid, "strategies", strategyId, "sources", source.id);
    await setDoc(
      sourceRef,
      {
        type: source.type,
        title: source.title,
        status: source.status,
        enabled: source.enabled ?? true,
        fileUrl: source.fileUrl ?? null,
        youtubeUrl: source.youtubeUrl ?? null,
        websiteUrl: source.websiteUrl ?? null,
        videoId: source.videoId ?? null,
        aiGeneratedTranscript: source.aiGeneratedTranscript ?? false,
        transcriptSource: source.transcriptSource ?? null,
        videoLanguage: source.videoLanguage ?? null,
        translatedToEnglish: source.translatedToEnglish ?? false,
        chunkCount: source.chunkCount ?? 0,
        errorMessage: source.errorMessage ?? null,
        updatedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      },
      { merge: true },
    );

    return { success: true, data: undefined };
  } catch (error) {
    return toFirestoreResult(error, "firestore_write_failed");
  }
}

export async function listStudySources(uid: string, strategyId: string): Promise<FirestoreResult<StudySourceRecord[]>> {
  try {
    const snapshot = await getDocs(query(sourcesCollection(uid, strategyId), orderBy("createdAt", "asc")));
    const data = snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<StudySourceRecord, "id">) }));
    return { success: true, data };
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "permission-denied") {
      return { success: false, error: "Unavailable source list", code: "firestore_permission_denied" };
    }
    return toFirestoreResult(error, "firestore_read_failed");
  }
}

export async function setStudySourceEnabled(
  uid: string,
  strategyId: string,
  sourceId: string,
  enabled: boolean,
): Promise<void> {
  const db = getFirebaseDb();
  const sourceRef = doc(db, "users", uid, "strategies", strategyId, "sources", sourceId);
  await updateDoc(sourceRef, {
    enabled,
    updatedAt: serverTimestamp(),
  });
}

export async function removeStudySource(
  uid: string,
  strategyId: string,
  sourceId: string,
  file?: UploadedFile,
  sessionId?: string,
): Promise<void> {
  const db = getFirebaseDb();
  const strategy = doc(db, "users", uid, "strategies", strategyId);
  const chunks = await getDocs(query(
    collection(strategy, "indexedChunks"), where("sourceId", "==", sourceId),
  ));
  const BATCH_LIMIT = 400;
  let batch = writeBatch(db);
  for (const [index, chunk] of chunks.docs.entries()) {
    batch.delete(chunk.ref);
    // Reserve three slots for the strategy, session and source in the final batch.
    if ((index + 1) % (BATCH_LIMIT - 3) === 0) {
      await batch.commit();
      batch = writeBatch(db);
    }
  }

  // Keep the strategy and session in sync so reopening cannot re-index a removed file.
  if (file) {
    const field = {
      syllabus: "syllabusFiles", studyMaterial: "studyMaterialFiles", previousPapers: "previousPaperFiles",
    }[file.category];
    batch.update(strategy, { [field]: arrayRemove(file), updatedAt: serverTimestamp() });
    if (sessionId && file.category !== "previousPapers") {
      batch.update(doc(db, "users", uid, "studySessions", sessionId), {
        [file.category === "syllabus" ? "syllabusFiles" : "materialFiles"]: arrayRemove(file),
        updatedAt: serverTimestamp(),
      });
    }
  }
  batch.delete(doc(strategy, "sources", sourceId));
  await batch.commit();
}
