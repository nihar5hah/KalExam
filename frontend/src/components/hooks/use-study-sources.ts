import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { StudyTopic, UploadedFile } from "@/lib/ai/types";
import {
  StudySourceRecord,
  listStudySources,
  removeStudySource,
  setStudySourceEnabled,
  upsertStudySource,
} from "@/lib/firestore/sources";
import { appendIndexedChunks, replaceIndexedChunks } from "@/lib/firestore/chunks";
import { StrategyResult } from "@/lib/ai/types";

import {
  SourceAddStatus,
  SourceIndexLifecycle,
  SourceIndexResponse,
  TopicStudyApiResponse,
  formatExamTimeRemaining,
  humanizeSourceError,
  isPermissionError,
  mergeSessionSources,
  readSourceIndexError,
  syncSourceChunkCounts,
} from "./study-types";

export type UseStudySourcesParams = {
  uid: string | undefined;
  strategyId: string | null;
  contextFiles: UploadedFile[];
  topic: StudyTopic | null;
  sessionExamDate: string | null;
  strategy: StrategyResult | null;
  modelPayload: import("./study-types").StudyModelPayload;
  getAuthHeaders: () => Promise<Record<string, string>>;
  onSourceContentRefresh: (data: TopicStudyApiResponse) => void;
  onResetDependents: () => void;
  onClearLastError: () => void;
  showResultToast: <T>(context: string, result: import("@/lib/firestore/error-handling").FirestoreResult<T>) => void;
  showErrorToast: (context: string, rawError: unknown) => void;
  sourceTruthVersion: number;
  setSourceTruthVersion: (value: number | ((prev: number) => number)) => void;
};

export function useStudySources({
  uid,
  strategyId,
  contextFiles,
  topic,
  sessionExamDate,
  strategy,
  modelPayload,
  getAuthHeaders,
  onSourceContentRefresh,
  onResetDependents,
  onClearLastError,
  showResultToast,
  showErrorToast,
  sourceTruthVersion,
  setSourceTruthVersion,
}: UseStudySourcesParams) {
  const [sources, setSources] = useState<StudySourceRecord[]>([]);
  const [sourceAddStatus, setSourceAddStatus] = useState<SourceAddStatus>("idle");
  const sourcesBackfillAttemptedRef = useRef(false);
  const [, setSourceIndexLifecycle] = useState<SourceIndexLifecycle>("idle");

  const setIndexLifecycle = useCallback((state: SourceIndexLifecycle) => {
    setSourceIndexLifecycle(state);
    console.info("[sources:index-lifecycle]", state);
  }, []);

  useEffect(() => {
    async function loadSources() {
      if (!uid || !strategyId) {
        return;
      }

      const result = await listStudySources(uid, strategyId);
      if (result.success) {
        onClearLastError();
        setSources(mergeSessionSources(result.data, contextFiles));
      } else {
        showResultToast("listStudySources", result);
        setSources(mergeSessionSources([], contextFiles));
      }
    }

    void loadSources();
  }, [contextFiles, strategyId, uid, showResultToast, onClearLastError]);

  useEffect(() => {
    async function backfillSources() {
      if (!uid || !strategyId) {
        return;
      }
      if (sourcesBackfillAttemptedRef.current) {
        return;
      }
      if (sources.length > 0) {
        sourcesBackfillAttemptedRef.current = true;
        return;
      }
      if (!contextFiles.length) {
        return;
      }

      sourcesBackfillAttemptedRef.current = true;

      // Fetch existing Firestore sources to preserve YouTube URLs during backfill
      const existingResult = await listStudySources(uid, strategyId);
      if (!existingResult.success) {
        showResultToast("listStudySources (backfill)", existingResult);
      }
      const existingSources = existingResult.success ? existingResult.data : [];
      const existingYoutubeUrls = existingSources
        .filter((s) => s.type === "youtube" && s.youtubeUrl && s.status !== "error")
        .map((s) => s.youtubeUrl!);

      const toastId = toast.loading("Indexing your uploaded files…");
      let attempts = 0;
      const maxRetries = 1;
      let indexed = false;
      let lastErrorMessage = "Could not index uploaded files";

      while (!indexed && attempts <= maxRetries) {
        attempts += 1;

        if (attempts > 1) {
          toast.message("Could not index files. Retrying automatically…", { id: toastId });
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }

        try {
          setIndexLifecycle("preparing");
          setIndexLifecycle("parsing");
          const response = await fetch("/api/sources/index", {
            method: "POST",
            headers: await getAuthHeaders(),
            body: JSON.stringify({
              files: contextFiles,
              syllabusTextInput: "",
              youtubeUrls: existingYoutubeUrls,
              websiteUrls: [],
            }),
          });

          if (!response.ok) {
            throw new Error(await readSourceIndexError(response));
          }

          const payload = (await response.json()) as SourceIndexResponse;
          setIndexLifecycle("chunking");

          if (!payload.chunks.length) {
            throw new Error("Parser produced zero chunks");
          }

          setIndexLifecycle("saving");
          let writeFailed = false;
          for (const source of payload.sources) {
            const upsertResult = await upsertStudySource(uid, strategyId, {
              id: source.id,
              type: source.type,
              title: source.title,
              status: source.status,
              enabled: source.enabled,
              fileUrl: source.fileUrl,
              youtubeUrl: source.youtubeUrl,
              websiteUrl: source.websiteUrl,
              videoId: source.videoId,
              aiGeneratedTranscript: source.aiGeneratedTranscript,
              transcriptSource: source.transcriptSource,
              videoLanguage: source.videoLanguage,
              translatedToEnglish: source.translatedToEnglish,
              chunkCount: source.chunkCount,
              errorMessage: source.errorMessage,
            });
            if (!upsertResult.success) {
              writeFailed = true;
              showResultToast("upsertStudySource (backfill)", upsertResult);
            }
          }

          if (writeFailed) {
            throw new Error("Could not save source metadata during backfill");
          }

          setIndexLifecycle("indexing");
          const chunkResult = await replaceIndexedChunks(
            uid,
            strategyId,
            payload.chunks.map((chunk) => ({
              sourceId: chunk.sourceId,
              text: chunk.text,
              sourceType: chunk.sourceType,
              sourceName: chunk.sourceName,
              sourceYear: chunk.sourceYear,
              section: chunk.section,
            })),
          );

          if (!chunkResult.success) {
            if (chunkResult.code === "firestore_permission_denied") {
              throw new Error(chunkResult.error);
            }
            toast.warning("Index writes failed — using direct file parsing fallback", {
              id: toastId,
              description: "Uploaded files remain usable, but source toggles may be limited until indexing succeeds.",
            });
          }

          try {
            await syncSourceChunkCounts(uid, strategyId, payload.sources, payload.chunks);
          } catch (syncError) {
            const syncMessage = syncError instanceof Error ? syncError.message : "Chunk count sync failed";
            if (isPermissionError(syncMessage)) {
              throw new Error(syncMessage);
            }
          }

          setIndexLifecycle("completed");
          const loadedResult = await listStudySources(uid, strategyId);
          if (!loadedResult.success) {
            showResultToast("listStudySources (backfill complete)", loadedResult);
            throw new Error(loadedResult.error);
          }
          const merged = mergeSessionSources(loadedResult.data, contextFiles);
          onClearLastError();
          setSources(merged);
          toast.success("Sources indexed", {
            id: toastId,
            description: `${merged.length} source${merged.length === 1 ? "" : "s"} ready`,
          });
          indexed = true;
        } catch (error) {
          lastErrorMessage = error instanceof Error ? error.message : "Could not index uploaded files";
          setIndexLifecycle("failed");
        }
      }

      if (!indexed) {
        toast.error("Could not index files. Retrying automatically…", {
          id: toastId,
          description: `${humanizeSourceError(lastErrorMessage)} Using direct file parsing fallback. Study session still works.`,
        });
        setSources(mergeSessionSources([], contextFiles));
      }
    }

    void backfillSources();
  }, [contextFiles, getAuthHeaders, setIndexLifecycle, sources.length, strategyId, uid, showResultToast, onClearLastError]);

  const handleToggleSource = useCallback(async (sourceId: string, enabled: boolean) => {
    if (!uid || !strategyId || !topic) {
      return;
    }

    setSources((current) =>
      current.map((item) => (item.id === sourceId ? { ...item, enabled } : item)),
    );

    try {
      await setStudySourceEnabled(uid, strategyId, sourceId, enabled);
      setSourceTruthVersion((current) => current + 1);
      onResetDependents();

      if (contextFiles.length) {
        const examTimeRemaining = formatExamTimeRemaining(sessionExamDate, strategy?.strategySummary?.hoursLeft);
        const refreshed = await fetch("/api/study/topic", {
          method: "POST",
          headers: await getAuthHeaders(),
          body: JSON.stringify({
            topic: topic.title,
            priority: topic.priority,
            outlineOnly: false,
            files: contextFiles,
            currentChapter: topic.chapterTitle,
            examTimeRemaining,
            studyMode: "learn",
            examMode: false,
            userIntent: "topic overview and exam-focused summary",
            userId: uid,
            strategyId,
            ...modelPayload,
          }),
        });

        if (refreshed.ok) {
          const refreshedData = (await refreshed.json()) as TopicStudyApiResponse;
          onSourceContentRefresh(refreshedData);
        }
      }

      toast.info("Sources updated — all content refreshed.");
    } catch (error) {
      showErrorToast("setStudySourceEnabled", error);
      setSources((current) =>
        current.map((item) => (item.id === sourceId ? { ...item, enabled: !enabled } : item)),
      );
    }
  }, [uid, strategyId, topic, contextFiles, sessionExamDate, strategy, modelPayload, getAuthHeaders, setSourceTruthVersion, showErrorToast, onResetDependents, onSourceContentRefresh]);

  const handleRemoveSource = useCallback(async (sourceId: string) => {
    if (!uid || !strategyId) {
      return;
    }

    setSources((prev) => {
      const previous = prev;
      void (async () => {
        try {
          await removeStudySource(uid, strategyId, sourceId);
        } catch (error) {
          showErrorToast("removeStudySource", error);
          setSources(previous);
        }
      })();
      return prev.filter((item) => item.id !== sourceId);
    });
  }, [uid, strategyId, showErrorToast]);

  const handleAddSourceFromUrl = useCallback(async (url: string, attempt = 0) => {
    if (!uid || !strategyId) {
      return;
    }

    const raw = url.trim();
    if (!raw) {
      return;
    }

    const isHttp = raw.startsWith("http://") || raw.startsWith("https://");
    const isYouTube = isHttp && (raw.includes("youtube.com") || raw.includes("youtu.be"));
    const youtubeProgressToastId = isYouTube ? toast.loading("Fetching transcript…") : undefined;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);

    setSourceAddStatus("validating");
    try {
      setSourceAddStatus(isYouTube ? "fetching-transcript" : "fetching");
      if (youtubeProgressToastId) {
        toast.message("Fetching transcript…", { id: youtubeProgressToastId });
      }
      const response = await fetch("/api/sources/index", {
        method: "POST",
        headers: await getAuthHeaders(),
        signal: controller.signal,
        body: JSON.stringify({
          files: [],
          syllabusTextInput: isHttp ? "" : raw,
          youtubeUrls: isYouTube ? [raw] : [],
          websiteUrls: isHttp && !isYouTube ? [raw] : [],
        }),
      });

      clearTimeout(timeout);

      if (!response.ok) {
        const msg = humanizeSourceError(await readSourceIndexError(response));
        if (attempt < 1) {
          toast.message("Could not index files. Retrying automatically…", { description: msg });
          await new Promise((resolve) => setTimeout(resolve, 2000));
          return handleAddSourceFromUrl(raw, attempt + 1);
        }
        toast.error("Could not add source", { description: msg });
        setSourceAddStatus("failed");
        setTimeout(() => setSourceAddStatus("idle"), 3000);
        return;
      }

      setSourceAddStatus(isYouTube ? "fetching-metadata" : "extracting");
      if (youtubeProgressToastId) {
        toast.message("Analyzing video structure…", { id: youtubeProgressToastId });
      }
      setSourceAddStatus("indexing");
      if (youtubeProgressToastId) {
        toast.message("Indexing…", { id: youtubeProgressToastId });
      }
      const payload = (await response.json()) as SourceIndexResponse;

      const usedAiReconstruction = payload.sources.some(
        (source) => source.type === "youtube" && source.status === "indexed" &&
          (source.transcriptSource === "ai-reconstructed" || source.aiGeneratedTranscript),
      );
      if (isYouTube && usedAiReconstruction) {
        setSourceAddStatus("ai-reconstruction");
        if (youtubeProgressToastId) {
          toast.message("Building study notes from video…", { id: youtubeProgressToastId });
        }
      }

      setSourceAddStatus("chunking");

      if (!payload.chunks.length) {
        throw new Error("Parser produced zero chunks");
      }

      // Warn about any individual source errors
      for (const source of payload.sources) {
        if (source.status === "error" && source.errorMessage) {
          toast.warning(source.title || "Source error", { description: source.errorMessage });
        }
      }

      const goodSources = payload.sources.filter((s) => s.status !== "error");
      if (!goodSources.length) {
        if (attempt < 1) {
          toast.message("Could not index files. Retrying automatically…");
          await new Promise((resolve) => setTimeout(resolve, 2000));
          return handleAddSourceFromUrl(raw, attempt + 1);
        }
        setSourceAddStatus("failed");
        setTimeout(() => setSourceAddStatus("idle"), 3000);
        return;
      }

      if (isYouTube && usedAiReconstruction) {
        toast.message("Video has no captions — generating AI study version…", {
          id: youtubeProgressToastId,
        });
      }

      let writeFailed = false;
      for (const source of payload.sources) {
        const upsertResult = await upsertStudySource(uid, strategyId, {
          id: source.id,
          type: source.type,
          title: source.title,
          status: source.status,
          enabled: source.enabled,
          fileUrl: source.fileUrl,
          youtubeUrl: source.youtubeUrl,
          websiteUrl: source.websiteUrl,
          videoId: source.videoId,
          aiGeneratedTranscript: source.aiGeneratedTranscript,
          transcriptSource: source.transcriptSource,
          videoLanguage: source.videoLanguage,
          translatedToEnglish: source.translatedToEnglish,
          chunkCount: source.chunkCount,
          errorMessage: source.errorMessage,
        });
        if (!upsertResult.success) {
          writeFailed = true;
          showResultToast("upsertStudySource (add source)", upsertResult);
        }
      }

      if (writeFailed) {
        toast.error("Could not save source data", {
          id: youtubeProgressToastId,
          description: "Some source metadata could not be saved. Please retry.",
        });
        setSourceAddStatus("failed");
        setTimeout(() => setSourceAddStatus("idle"), 3000);
        return;
      }

      const chunkResult = await appendIndexedChunks(
        uid,
        strategyId,
        payload.chunks.map((chunk) => ({
          sourceId: chunk.sourceId,
          text: chunk.text,
          sourceType: chunk.sourceType,
          sourceName: chunk.sourceName,
          sourceYear: chunk.sourceYear,
          section: chunk.section,
        })),
      );

      if (!chunkResult.success) {
        if (chunkResult.code === "firestore_permission_denied") {
          toast.error("Could not save source data", {
            id: youtubeProgressToastId,
            description: humanizeSourceError(chunkResult.error),
          });
          setSourceAddStatus("failed");
          setTimeout(() => setSourceAddStatus("idle"), 3000);
          return;
        }

        toast.error("Could not save source index", {
          id: youtubeProgressToastId,
          description: "The source was parsed but could not be saved for retrieval. Please retry.",
        });
        setSourceAddStatus("failed");
        setTimeout(() => setSourceAddStatus("idle"), 3000);
        return;
      }

      try {
        await syncSourceChunkCounts(uid, strategyId, payload.sources, payload.chunks);
      } catch (syncError) {
        const syncMessage = syncError instanceof Error ? syncError.message : "Chunk count sync failed";
        if (isPermissionError(syncMessage)) {
          toast.error("Could not save source data", {
            id: youtubeProgressToastId,
            description: humanizeSourceError(syncMessage),
          });
          setSourceAddStatus("failed");
          setTimeout(() => setSourceAddStatus("idle"), 3000);
          return;
        }
      }

      const refreshed = await listStudySources(uid, strategyId);
      if (!refreshed.success) {
        showResultToast("listStudySources (add source)", refreshed);
        setSourceAddStatus("failed");
        setTimeout(() => setSourceAddStatus("idle"), 3000);
        return;
      }
      setSources(mergeSessionSources(refreshed.data, contextFiles));
      setSourceTruthVersion((current) => current + 1);
      onResetDependents();
      onClearLastError();
      setSourceAddStatus("completed");
      toast.success("Source added", {
        id: youtubeProgressToastId,
        description: goodSources[0]?.title ?? "Ready to use in your study session",
      });
      setTimeout(() => setSourceAddStatus("idle"), 2000);
    } catch (err) {
      clearTimeout(timeout);
      const isAbort = err instanceof Error && err.name === "AbortError";
      if (attempt < 1) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        return handleAddSourceFromUrl(raw, attempt + 1);
      }
      toast.error(
        isYouTube ? "Could not process this video" : "Could not add source",
        {
          id: youtubeProgressToastId,
          description: isAbort
            ? "Building study notes from video took too long. Please retry."
            : (isYouTube
              ? "All processing methods failed for this video. Please try a different URL."
              : err instanceof Error
                ? humanizeSourceError(err.message)
                : "Could not process this source right now. Please retry."),
        },
      );
      setSourceAddStatus("failed");
      setTimeout(() => setSourceAddStatus("idle"), 3000);
    }
  }, [
    contextFiles,
    strategyId,
    uid,
    getAuthHeaders,
    showResultToast,
    onResetDependents,
    onClearLastError,
    setSourceTruthVersion,
  ]);

  return {
    sources,
    sourceAddStatus,
    sourceTruthVersion,
    handleToggleSource,
    handleRemoveSource,
    handleAddSourceFromUrl,
  };
}
