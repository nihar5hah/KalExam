"use client";

import { useCallback, useEffect, useRef, useState } from "react";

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
  strategy?: unknown;
  updatedAt: number;
};

export type UseStrategyJobReturn = {
  job: StrategyJob | null;
  isPolling: boolean;
  error: string | null;
  retry: () => Promise<void>;
};

type UseStrategyJobParams = {
  jobId: string | null;
  getIdToken: () => Promise<string>;
  onComplete?: (strategy: unknown) => void;
  onFailed?: (error: string) => void;
};

export function useStrategyJob({
  jobId,
  getIdToken,
  onComplete,
  onFailed,
}: UseStrategyJobParams): UseStrategyJobReturn {
  const [job, setJob] = useState<StrategyJob | null>(null);
  const [isPolling, setIsPolling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const getIdTokenRef = useRef(getIdToken);
  const onCompleteRef = useRef(onComplete);
  const onFailedRef = useRef(onFailed);

  useEffect(() => {
    getIdTokenRef.current = getIdToken;
    onCompleteRef.current = onComplete;
    onFailedRef.current = onFailed;
  }, [getIdToken, onComplete, onFailed]);

  const stopPolling = useCallback(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    setIsPolling(false);
  }, []);

  const startPolling = useCallback(async () => {
    if (!jobId) {
      return;
    }
    stopPolling();
    setError(null);
    setIsPolling(true);

    let lastMovementAt = Date.now();
    let previousStage: StrategyJobStage | null = null;
    let previousProgress = -1;
    let previousUpdatedAt = -1;
    let attempts = 0;

    const poll = async () => {
      attempts += 1;
      if (attempts > 180) {
        stopPolling();
        setError("Session generation timed out. Please try again.");
        return;
      }

      try {
        const token = await getIdTokenRef.current();
        const response = await fetch(`/api/generate-strategy/jobs?id=${encodeURIComponent(jobId)}`, {
          headers: {
            Authorization: `Bearer ${token}`,
          },
          cache: "no-store",
        });

        if (!response.ok) {
          throw new Error("Unable to fetch session job status");
        }

        const data = (await response.json()) as { job: StrategyJob };
        const currentJob = data.job;

        if (
          currentJob.stage !== previousStage ||
          currentJob.progress !== previousProgress ||
          currentJob.updatedAt !== previousUpdatedAt
        ) {
          lastMovementAt = Date.now();
          previousStage = currentJob.stage;
          previousProgress = currentJob.progress;
          previousUpdatedAt = currentJob.updatedAt;
        }

        if (Date.now() - lastMovementAt > 390_000) {
          stopPolling();
          setError("Session generation stalled. Please retry.");
          return;
        }

        setJob(currentJob);

        if (currentJob.status === "failed" || currentJob.stage === "failed") {
          stopPolling();
          const err = currentJob.error || "Session generation job failed.";
          setError(err);
          onFailedRef.current?.(err);
          return;
        }

        if (currentJob.status === "complete" || currentJob.stage === "complete") {
          stopPolling();
          if (!currentJob.strategy) {
            setError("Session job completed without content payload.");
            return;
          }
          onCompleteRef.current?.(currentJob.strategy);
          return;
        }
      } catch (err) {
        // Continue polling on transient errors
        console.error("[useStrategyJob] poll error:", err);
      }
    };

    // Initial poll
    await poll();

    // Set up interval
    intervalRef.current = setInterval(() => {
      void poll();
    }, 1200);
  }, [jobId, stopPolling]);

  const retry = useCallback(async () => {
    stopPolling();
    setJob(null);
    setError(null);
    await startPolling();
  }, [startPolling, stopPolling]);

  useEffect(() => {
    if (jobId) {
      void startPolling();
    }
    return () => stopPolling();
  }, [jobId, startPolling, stopPolling]);

  return { job, isPolling, error, retry };
}
