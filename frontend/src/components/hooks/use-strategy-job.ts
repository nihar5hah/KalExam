"use client";

import { useEffect, useRef, useState } from "react";

import type { StrategyResult } from "@/lib/ai/types";

export type StrategyJobStage =
  | "queued"
  | "extracting_text"
  | "analyzing_chapters"
  | "generating_strategy"
  | "preparing_study_content"
  | "complete"
  | "failed";

export type StrategyJob = {
  id: string;
  status: "running" | "complete" | "failed";
  stage: StrategyJobStage;
  progress: number;
  error?: string;
  strategy?: StrategyResult;
  updatedAt: number;
};

type UseStrategyJobParams = {
  jobId: string | null;
  getIdToken: () => Promise<string>;
  onComplete: (strategy: StrategyResult) => void;
  onFailed?: (error: string, terminal: boolean) => void;
};

export function useStrategyJob({ jobId, ...callbacks }: UseStrategyJobParams): StrategyJob | null {
  const [job, setJob] = useState<StrategyJob | null>(null);
  const handlers = useRef(callbacks);

  useEffect(() => {
    handlers.current = callbacks;
  });

  useEffect(() => {
    setJob(null);
    if (!jobId) return;

    const controller = new AbortController();
    const { signal } = controller;
    const endpoint = `/api/generate-strategy/jobs?id=${encodeURIComponent(jobId)}`;
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;

    function stop() {
      controller.abort();
      clearTimeout(timer);
      clearTimeout(deadline);
    }

    function fail(message: string, terminal = false) {
      stop();
      handlers.current.onFailed?.(message, terminal);
    }

    // The run route can take 420 seconds. Keep the same job available for retry.
    const deadline = setTimeout(() => fail("This is taking longer than expected. Check the session again."), 450_000);

    async function poll() {
      let current: StrategyJob;
      try {
        const token = await handlers.current.getIdToken();
        if (signal.aborted) return;
        const response = await fetch(endpoint, {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
          signal,
        });
        if (signal.aborted) return;
        if (response.status === 404) return fail("This session has expired. Start a new one.", true);
        if (!response.ok) throw new Error();
        current = (await response.json()).job;
        if (current?.id !== jobId) throw new Error();
      } catch {
        if (signal.aborted) return;
        if (++failures >= 5) return fail("Could not check the session. Check your connection and retry.");
        timer = setTimeout(poll, 1_200 * failures);
        return;
      }

      if (signal.aborted) return;
      failures = 0;
      setJob(current);
      if (current.status === "failed" || current.stage === "failed") {
        return fail(current.error || "Could not create your study plan.", true);
      }
      if (current.status === "complete" || current.stage === "complete") {
        if (!Array.isArray(current.strategy?.chapters) || !current.strategy.chapters.length ||
            !Array.isArray(current.strategy.topics) || !current.strategy.topics.length) {
          return fail("No study plan was returned. Try generating again.", true);
        }
        stop();
        handlers.current.onComplete(current.strategy);
        return;
      }

      // Wait for each response. A slow poll must never overwrite a newer result.
      timer = setTimeout(poll, 1_200);
    }

    void poll();
    return stop;
  }, [jobId]);

  return job?.id === jobId ? job : null;
}
