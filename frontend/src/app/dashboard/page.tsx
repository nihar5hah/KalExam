"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, LoaderCircle, Plus } from "lucide-react";

import glass from "@/app/glass.module.css";
import styles from "@/app/workspaceMotion.module.css";
import { useAuth } from "@/components/AuthProvider";
import { AuthenticatedNavBar } from "@/components/AuthenticatedNavBar";
import { RequireAuth } from "@/components/RequireAuth";
import { StrategyRecoveryView } from "@/components/StrategyRecoveryView";
import { StrategyReport } from "@/components/StrategyReport";
import { StrategyList, type Plan } from "@/components/dashboard/StrategyList";
import { Button } from "@/components/ui/button";
import { normalizeStrategyResult } from "@/lib/ai/types";
import { getStrategyById, listRecentStrategies, type StoredStrategy } from "@/lib/firestore/strategies";
import {
  getStudySessionByStrategyId,
  listStudySessions,
  renameStudySession,
  softDeleteStudySession,
} from "@/lib/firestore/study-sessions";

function Loading() {
  return <p role="status" className="flex items-center justify-center gap-3 py-24 text-sm text-neutral-300">
    <LoaderCircle className="size-5 animate-spin text-orange-400" /> Loading your study plans…
  </p>;
}

function storedPlan(id: string, stored: StoredStrategy): Plan {
  const strategy = normalizeStrategyResult(stored.strategy, stored.hoursLeft, stored.modelType === "custom" ? "Custom model" : "Gemini");
  return {
    id, strategy, progress: stored.studyProgress ?? {},
    name: stored.syllabusFiles?.[0]?.name?.replace(/\.[^/.]+$/, "") || strategy.chapters[0]?.chapterTitle || "Study plan",
    created: stored.createdAt?.toDate?.(),
  };
}

function Plans({ uid, id }: { uid: string; id: string }) {
  const [plans, setPlans] = useState<Plan[]>();
  const [fallback, setFallback] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        if (id) {
          if (id.includes("/")) {
            setPlans([]);
            return;
          }
          const [stored, session] = await Promise.all([getStrategyById(uid, id), getStudySessionByStrategyId(uid, id)]);
          if (!active) return;
          if (!stored || session?.data.deletedAt) {
            setPlans([]);
            return;
          }
          const plan = storedPlan(id, stored);
          const progress = { ...plan.progress };
          for (const [slug, topic] of Object.entries(session?.data.topicProgress ?? {})) {
            if (topic.status === "completed") progress[slug] = { completed: true };
          }
          setPlans([{ ...plan, session: session?.data, name: session?.data.subjectName || plan.name, progress }]);
          return;
        }

        try {
          const sessions = await listStudySessions(uid, 30);
          if (!active) return;
          setPlans(sessions.map(({ id: sessionId, data }) => ({
            id: data.strategyId, sessionId, session: data, name: data.subjectName || "Study plan",
            strategy: data.generatedStrategy, created: data.createdAt?.toDate?.(),
            progress: Object.fromEntries(Object.entries(data.topicProgress ?? {}).map(([slug, topic]) => [
              slug, { completed: topic.status === "completed" },
            ])),
          })));
        } catch (error) {
          if (!(error instanceof Error && "code" in error && error.code === "permission-denied")) throw error;
          const recent = await listRecentStrategies(uid, 30);
          if (!active) return;
          setFallback(true);
          setPlans(recent.map((item) => storedPlan(item.id, item.data)));
        }
      } catch {
        if (active) setFailed(true);
      }
    }
    void load();
    return () => { active = false; };
  }, [uid, id, retry]);

  if (failed) return (
    <div className="space-y-5 py-20 text-center">
      <p role="alert">We couldn’t load your study plans. Check your connection and try again.</p>
      <Button onClick={() => { setFailed(false); setRetry(retry + 1); }}>Try again</Button>
      {id && <Link className="ml-5 text-sm text-orange-300" href="/dashboard">Back to dashboard</Link>}
    </div>
  );
  if (!plans) return <Loading />;
  if (id) {
    const plan = plans[0];
    if (!plan) return <StrategyRecoveryView mode="strategy" title="Plan unavailable"
      message="This plan may have been removed or saved under another account." recentStrategies={[]} />;
    return (
      <>
        <Link href="/dashboard" className="mb-6 inline-flex items-center gap-2 text-sm text-neutral-400 hover:text-white">
          <ArrowLeft className="size-4" /> All study plans
        </Link>
        <StrategyReport result={plan.strategy} strategyId={plan.id} studyProgress={plan.progress}
          subjectName={plan.name} focusTopic={plan.session?.dashboardMetrics?.todaysFocusTopic} />
      </>
    );
  }

  return (
    <>
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Dashboard</h1>
        {plans.length > 0 && <Button asChild className={`${glass.primary} h-11 rounded-full font-semibold has-[>svg]:px-5`}>
          <Link href="/upload"><Plus /> New plan</Link>
        </Button>}
      </div>
      {fallback && <p role="status" className="mb-6 rounded-xl bg-orange-400/10 p-4 text-sm text-orange-200">
        Showing saved plans only. Session details, renaming and removal are unavailable.
      </p>}
      {plans.length ? (
        <StrategyList plans={plans} onChange={async (sessionId, name) => {
          if (name) await renameStudySession(uid, sessionId, name);
          else await softDeleteStudySession(uid, sessionId);
          setPlans((items) => name
            ? items?.map((plan) => plan.sessionId === sessionId ? { ...plan, name } : plan)
            : items?.filter((plan) => plan.sessionId !== sessionId));
        }} />
      ) : (
        <section className={`${glass.panel} px-6 py-14 text-center sm:py-20`}>
          <h2 className="text-2xl font-semibold tracking-tight">Create your first study plan</h2>
          <p className="mx-auto mt-3 mb-6 max-w-sm leading-relaxed text-neutral-300">Add your syllabus and notes. Choose how much time you have and get a list of topics in priority order.</p>
          <Button asChild className={`${glass.primary} h-11 rounded-full font-semibold has-[>svg]:px-5`}>
            <Link href="/upload">Start a plan <ArrowRight /></Link>
          </Button>
        </section>
      )}
    </>
  );
}

function Dashboard() {
  const { user } = useAuth();
  const id = useSearchParams().get("id") || "";
  return (
    <RequireAuth redirectTo={id ? `/dashboard?id=${encodeURIComponent(id)}` : "/dashboard"}>
      <AuthenticatedNavBar />
      <main className={`${styles.plans} mx-auto min-h-dvh max-w-6xl px-4 pt-24 pb-16 text-white sm:px-6 md:pt-28 lg:px-8`}>
        {user && <Plans key={`${user.uid}:${id}`} uid={user.uid} id={id} />}
      </main>
    </RequireAuth>
  );
}

export default function DashboardPage(): React.JSX.Element {
  return <Suspense fallback={<Loading />}><Dashboard /></Suspense>;
}
