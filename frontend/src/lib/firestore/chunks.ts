import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from "firebase/firestore";

import { getFirebaseDb } from "@/lib/firebase";
import type { ParsedSourceChunk } from "@/lib/parsing/types";
import type { StudySourceType } from "@/lib/firestore/sources";
import { type FirestoreResult, toFirestoreResult } from "@/lib/firestore/error-handling";

export type IndexedChunk = ParsedSourceChunk & {
  sourceId: string;
};

type IndexedChunkStored = IndexedChunk & {
  _v?: number;
};

type IndexedChunkMeta = {
  activeVersion?: number;
};

export type IndexedChunkBundle = {
  chunks: IndexedChunk[];
  sourceTypeMap: Map<string, StudySourceType>;
  enabledSourceIds: Set<string>;
  enabledSourceTitleToId: Map<string, string>;
};

export type EnabledSourceBundle = {
  enabledSourceIds: Set<string>;
  enabledSourceTitleToId: Map<string, string>;
  sourceTypeMap: Map<string, StudySourceType>;
};

function normalizeSourceTitle(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Strip undefined values from a chunk before writing to Firestore.
 * Firestore's client SDK rejects documents with undefined field values,
 * which causes the entire batch to fail silently (caught as session-cache fallback).
 * Fields like sourceYear are optional and may be undefined for YouTube/URL sources.
 */
export function sanitizeChunkForFirestore(chunk: IndexedChunkStored): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(chunk)) {
    if (value !== undefined) {
      result[key] = value;
    }
  }
  return result;
}

function indexedChunkCollection(uid: string, strategyId: string) {
  const db = getFirebaseDb();
  return collection(db, "users", uid, "strategies", strategyId, "indexedChunks");
}

function indexedChunkMetaRef(uid: string, strategyId: string) {
  const db = getFirebaseDb();
  return doc(db, "users", uid, "strategies", strategyId, "indexedChunksMeta", "current");
}

async function getActiveChunkVersion(uid: string, strategyId: string): Promise<number | undefined> {
  const metaSnapshot = await getDoc(indexedChunkMetaRef(uid, strategyId));
  if (!metaSnapshot.exists()) {
    return undefined;
  }

  const meta = metaSnapshot.data() as IndexedChunkMeta;
  return typeof meta.activeVersion === "number" ? meta.activeVersion : undefined;
}

async function setActiveChunkVersion(
  uid: string,
  strategyId: string,
  activeVersion: number,
  chunkCount: number,
): Promise<void> {
  await setDoc(
    indexedChunkMetaRef(uid, strategyId),
    {
      activeVersion,
      chunkCount,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
}

export function getEnabledSourceIds(
  sources: Array<{ id: string; enabled?: boolean }>,
): Set<string> {
  return new Set(
    sources
      .filter((source) => source.enabled !== false)
      .map((source) => source.id),
  );
}

const BATCH_LIMIT = 400;

async function writeChunks(uid: string, strategyId: string, chunks: IndexedChunk[], version?: number) {
  const db = getFirebaseDb();
  const collectionRef = indexedChunkCollection(uid, strategyId);
  const offsets = new Map<string, number>();
  for (let index = 0; index < chunks.length; index += BATCH_LIMIT) {
    const batch = writeBatch(db);
    for (const chunk of chunks.slice(index, index + BATCH_LIMIT)) {
      // Retries of an entire source overwrite their own partial writes.
      const offset = offsets.get(chunk.sourceId) ?? 0;
      offsets.set(chunk.sourceId, offset + 1);
      const id = `${version ?? "legacy"}_${chunk.sourceId}_${offset}`;
      batch.set(doc(collectionRef, id), sanitizeChunkForFirestore({ ...chunk, _v: version }));
    }
    await batch.commit();
  }
}

export async function replaceIndexedChunks(
  uid: string,
  strategyId: string,
  chunks: IndexedChunk[],
): Promise<FirestoreResult> {
  if (!chunks.length) {
    return { success: true, data: undefined };
  }

  let activeVersion: number | undefined;
  try {
    activeVersion = await getActiveChunkVersion(uid, strategyId);
    // A failed attempt must never share a version with its retry. Readers expect numbers.
    const candidate = Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);
    const nextVersion = candidate === activeVersion ? candidate + 1 : candidate;
    await writeChunks(uid, strategyId, chunks, nextVersion);
    await setActiveChunkVersion(uid, strategyId, nextVersion, chunks.length);
  } catch (error) {
    return toFirestoreResult(error, "firestore_write_failed");
  }

  try {
    const db = getFirebaseDb();
    const chunkCollection = indexedChunkCollection(uid, strategyId);
    // Only clean the previous version. Another tab could be preparing its own replacement.
    const existing = await getDocs(activeVersion === undefined
      ? chunkCollection : query(chunkCollection, where("_v", "==", activeVersion)));
    const oldRefs = existing.docs.filter((item) => item.data()._v === activeVersion);

    for (let index = 0; index < oldRefs.length; index += BATCH_LIMIT) {
      const batch = writeBatch(db);
      const slice = oldRefs.slice(index, index + BATCH_LIMIT);
      for (const item of slice) {
        batch.delete(item.ref);
      }
      await batch.commit();
    }
  } catch {
    // The new index is already active. Its metadata still needs to be saved by the caller.
  }
  return { success: true, data: undefined };
}

export async function getIndexedChunks(
  uid: string,
  strategyId: string,
): Promise<FirestoreResult<IndexedChunkBundle>> {
  try {
    const db = getFirebaseDb();
    const sourceCollection = collection(db, "users", uid, "strategies", strategyId, "sources");
    const sourcesSnapshot = await getDocs(sourceCollection);

    const sourceTypeMap = new Map<string, StudySourceType>();
    const enabledSourceTitleToId = new Map<string, string>();
    const sourceRecords: Array<{ id: string; enabled?: boolean }> = [];
    sourcesSnapshot.docs.forEach((item) => {
      const data = item.data() as { enabled?: boolean; type?: StudySourceType; title?: string };
      sourceRecords.push({ id: item.id, enabled: data.enabled });
      sourceTypeMap.set(item.id, data.type ?? "text");
      if (data.enabled !== false && data.title?.trim()) {
        enabledSourceTitleToId.set(normalizeSourceTitle(data.title), item.id);
      }
    });

    const enabledSourceIds = getEnabledSourceIds(sourceRecords);

    if (!enabledSourceIds.size) {
      return {
        success: true,
        data: {
          chunks: [],
          sourceTypeMap,
          enabledSourceIds,
          enabledSourceTitleToId,
        },
      };
    }

    const activeVersion = await getActiveChunkVersion(uid, strategyId);
    const chunkCollection = indexedChunkCollection(uid, strategyId);
    const chunkSnapshots = [];
    const enabledIdsList = [...enabledSourceIds];
    const FIRESTORE_IN_LIMIT = 10;
    for (let index = 0; index < enabledIdsList.length; index += FIRESTORE_IN_LIMIT) {
      const batchIds = enabledIdsList.slice(index, index + FIRESTORE_IN_LIMIT);
      chunkSnapshots.push(getDocs(query(chunkCollection, where("sourceId", "in", batchIds))));
    }

    const chunkResults = await Promise.all(chunkSnapshots);

    const chunks = chunkResults
      .flatMap((snapshot) => snapshot.docs)
      .map((item) => item.data() as IndexedChunkStored)
      .filter((chunk) => {
        const versionMatches =
          typeof activeVersion === "number"
            ? chunk._v === activeVersion
            : typeof chunk._v !== "number";
        return versionMatches && enabledSourceIds.has(chunk.sourceId);
      })
      .map((chunk) => ({
        sourceId: chunk.sourceId,
        text: chunk.text,
        sourceType: chunk.sourceType,
        sourceName: chunk.sourceName,
        sourceYear: chunk.sourceYear,
        section: chunk.section,
      }));

    return {
      success: true,
      data: {
        chunks,
        sourceTypeMap,
        enabledSourceIds,
        enabledSourceTitleToId,
      },
    };
  } catch (error) {
    return toFirestoreResult(error, "firestore_read_failed");
  }
}

export async function getEnabledSourceBundle(
  uid: string,
  strategyId: string,
): Promise<EnabledSourceBundle> {
  const db = getFirebaseDb();
  const sourceCollection = collection(db, "users", uid, "strategies", strategyId, "sources");
  const sourcesSnapshot = await getDocs(sourceCollection);

  const sourceTypeMap = new Map<string, StudySourceType>();
  const enabledSourceIds = new Set<string>();
  const enabledSourceTitleToId = new Map<string, string>();

  sourcesSnapshot.docs.forEach((item) => {
    const data = item.data() as { enabled?: boolean; type?: StudySourceType; title?: string };
    sourceTypeMap.set(item.id, data.type ?? "text");
    if (data.enabled !== false) {
      enabledSourceIds.add(item.id);
      if (data.title?.trim()) {
        enabledSourceTitleToId.set(normalizeSourceTitle(data.title), item.id);
      }
    }
  });

  return {
    enabledSourceIds,
    enabledSourceTitleToId,
    sourceTypeMap,
  };
}

export async function appendIndexedChunks(
  uid: string,
  strategyId: string,
  chunks: IndexedChunk[],
): Promise<FirestoreResult> {
  if (!chunks.length) {
    return { success: true, data: undefined };
  }

  try {
    const activeVersion = await getActiveChunkVersion(uid, strategyId);
    await writeChunks(uid, strategyId, chunks, activeVersion);
    return { success: true, data: undefined };
  } catch (error) {
    return toFirestoreResult(error, "firestore_write_failed");
  }
}
