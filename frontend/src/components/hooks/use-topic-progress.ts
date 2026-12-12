import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import type { StudyPlan } from "@/components/hooks/use-study-session";
import {
  markTopicCompletedInSession,
  markTopicLearningInSession,
  markTopicSkippedInSession,
} from "@/lib/firestore/study-sessions";

export function useTopicProgress({ uid, strategyId, topic, session, stored, strategy }: StudyPlan): {
  completed: boolean;
  saving: boolean;
  completedCount: number;
  markCompleted: () => Promise<void>;
  skip: () => void;
} {
  const finished = (slug: string) => session?.topicProgress?.[slug]?.status === "completed"
    || Boolean(stored.studyProgress?.[slug]?.completed);
  const [completed, setCompleted] = useState(() => finished(topic.slug));
  const [saving, setSaving] = useState(false);
  const completedCount = strategy.topics.filter(({ slug }) => slug === topic.slug ? completed : finished(slug)).length;

  const openedAt = useRef(0);
  const done = useRef(completed);
  const learning = useRef<Promise<void> | null>(null);

  useEffect(() => {
    let active = true;
    async function start() {
      // Defer the write until React has committed this visit.
      await Promise.resolve();
      if (!active) return;
      openedAt.current = Date.now();
      if (!session || done.current) return;
      const result = await markTopicLearningInSession(uid, strategyId, topic.slug);
      if (active && !result.success) toast.warning("We couldn’t save your visit to this topic.");
    }
    learning.current = start();
    return () => { active = false; };
  }, [uid, strategyId, topic.slug, session]);

  async function markCompleted() {
    if (done.current) return;
    done.current = true;
    setSaving(true);
    try {
      await learning.current;
      const elapsed = Math.max(0, Math.round((Date.now() - openedAt.current) / 1000));
      const result = await markTopicCompletedInSession(uid, strategyId, topic.slug, elapsed);
      if (!result.success) throw new Error("Could not save completion");
      setCompleted(true);
    } catch {
      done.current = false;
      toast.error("Couldn’t mark this topic complete. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  function skip() {
    if (session && !done.current) void markTopicSkippedInSession(uid, strategyId, topic.slug);
  }

  return { completed, saving, completedCount, markCompleted, skip };
}
