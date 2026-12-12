import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { enabledStudyFiles, type SourceIndexResponse } from "@/components/hooks/study-types";
import type { StudyPlan } from "@/components/hooks/use-study-session";
import type { UploadedFile } from "@/lib/ai/types";
import { appendIndexedChunks } from "@/lib/firestore/chunks";
import {
  removeStudySource,
  setStudySourceEnabled,
  upsertStudySource,
  type StudySourceRecord,
} from "@/lib/firestore/sources";

export type StudySources = {
  sources: StudySourceRecord[];
  files: UploadedFile[];
  busy: boolean;
  revision: number;
  error: string;
  add: (raw: string) => Promise<boolean>;
  toggle: (source: StudySourceRecord) => Promise<void>;
  remove: (source: StudySourceRecord) => Promise<void>;
  retry?: () => void;
};

export function useStudySources(
  plan: StudyPlan,
  getAuthHeaders: () => Promise<Record<string, string>>,
): StudySources {
  const { uid, strategyId, stored, sessionId } = plan;
  const originals = useMemo(() => [
    ...(stored.syllabusFiles ?? []), ...(stored.studyMaterialFiles ?? []), ...(stored.previousPaperFiles ?? []),
  ], [stored]);
  const [sources, setSources] = useState(plan.sources);
  const files = useMemo(() => enabledStudyFiles(originals, sources), [originals, sources]);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [needsIndex, setNeedsIndex] = useState(!plan.sourcesReadOnly && !plan.sources.length && originals.length > 0);

  function update(next: StudySourceRecord[]) {
    setSources(next);
    setRevision((value) => value + 1);
    setError("");
  }

  const index = useCallback(async (uploads: UploadedFile[], text = "") => {
    let url: URL | null = null;
    if (/^https?:/i.test(text)) url = new URL(text);
    const video = url && /(^|\.)(youtube\.com|youtu\.be)$/i.test(url.hostname);
    const response = await fetch("/api/sources/index", {
      method: "POST",
      headers: await getAuthHeaders(),
      signal: AbortSignal.timeout(90_000),
      body: JSON.stringify({
        files: uploads,
        syllabusTextInput: url ? "" : text,
        youtubeUrls: video ? [text] : [],
        websiteUrls: url && !video ? [text] : [],
      }),
    });
    if (!response.ok) throw new Error("Source processing failed");
    const payload: SourceIndexResponse = await response.json();
    if (!payload.chunks?.length || !payload.sources.length) throw new Error("No usable content");
    return payload;
  }, [getAuthHeaders]);

  const persist = useCallback(async (payload: SourceIndexResponse) => {
    const result = await appendIndexedChunks(uid, strategyId, payload.chunks);
    if (!result.success) throw new Error("Unable to save source content");
    for (const source of payload.sources) {
      const saved = await upsertStudySource(uid, strategyId, source);
      if (!saved.success) throw new Error("Unable to save source");
    }
  }, [uid, strategyId]);

  const backfill = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const payload = await index(originals);
      await persist(payload);
      setNeedsIndex(false);
      update(payload.sources);
    } catch {
      setError("We couldn’t index your original files. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }, [index, originals, persist]);

  useEffect(() => {
    if (!needsIndex) return;
    const timer = window.setTimeout(() => void backfill(), 0);
    return () => window.clearTimeout(timer);
  }, [needsIndex, backfill]);

  async function add(raw: string) {
    if (busy || !raw.trim()) return false;
    if (/^http:/i.test(raw.trim())) {
      setError("Use an HTTPS link or paste the text directly.");
      return false;
    }
    setBusy(true);
    setError("");
    try {
      const payload = await index([], raw.trim());
      if (sources.some((source) => payload.sources.some((item) => item.id === source.id))) {
        setError("This source is already in your plan.");
        return false;
      }
      await persist(payload);
      update([...sources, ...payload.sources]);
      toast.success("Source added to your plan");
      return true;
    } catch {
      setError("We couldn’t add this source. Check the link or paste the text directly.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function toggle(source: StudySourceRecord) {
    if (busy) return;
    setBusy(true);
    try {
      await setStudySourceEnabled(uid, strategyId, source.id, !source.enabled);
      update(sources.map((item) => item.id === source.id ? { ...item, enabled: !source.enabled } : item));
    } catch {
      setError("We couldn’t update this source. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(source: StudySourceRecord) {
    if (busy) return;
    setBusy(true);
    try {
      const file = originals.find((item) => item.url === source.fileUrl);
      await removeStudySource(uid, strategyId, source.id, file, sessionId);
      update(sources.filter((item) => item.id !== source.id));
      toast.success("Source removed from your plan");
    } catch {
      setError("We couldn’t remove this source. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return {
    sources, files: plan.sourcesReadOnly ? originals : files,
    busy, revision, error, add, toggle, remove, retry: needsIndex ? backfill : undefined,
  };
}
