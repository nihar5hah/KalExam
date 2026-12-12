"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  CalendarDays,
  ChevronDown,
  Clock3,
  Pencil,
  Search,
  Trash2,
} from "lucide-react";

import glass from "@/app/glass.module.css";
import { formatExamTimeRemaining } from "@/components/hooks/study-types";
import { Button } from "@/components/ui/button";
import type { StrategyResult } from "@/lib/ai/types";
import type { StudySession } from "@/lib/firestore/study-sessions";

export type Plan = {
  id: string;
  sessionId?: string;
  session?: StudySession;
  strategy: StrategyResult;
  name: string;
  created?: Date;
  progress: Record<string, { completed: boolean }>;
};

function planUrl(plan: Plan) {
  return `/dashboard?id=${encodeURIComponent(plan.id)}`;
}

function ContinuePlan({ plan }: { plan: Plan }) {
  const { session, strategy, progress, name } = plan;
  const remaining = strategy.topics.filter(({ slug }) => !progress[slug]?.completed);
  const total = strategy.topics.length;
  const completed = total - remaining.length;
  const metrics = session?.dashboardMetrics;
  const next = remaining.find((topic) => topic.title === metrics?.todaysFocusTopic) ?? remaining[0];
  const trend = session?.examReadinessTimeline?.slice(-10).map(({ score }) => score) ?? [];
  const percent = total ? Math.round(completed * 100 / total) : 0;
  return (
    <section className={`${glass.panel} overflow-hidden`}>
      <div className="grid md:grid-cols-[1.35fr_1fr]">
        <div className="min-w-0 space-y-4 p-5 sm:p-8">
          <p className="flex items-center gap-2 text-sm font-medium text-orange-300"><BookOpen className="size-4" />{next ? "Up next" : total ? "Review your plan" : "Study plan"}</p>
          <div>
            <h2 className="text-2xl font-semibold tracking-tight wrap-anywhere sm:text-3xl">{next?.title || name}</h2>
            <p className="mt-2 text-sm text-neutral-300 wrap-anywhere">{next ? name : total ? "All topics covered" : "No topics available"}
              {next?.estimatedTime && <span className="ml-3 inline-flex items-center gap-1.5 text-neutral-400"><Clock3 className="size-3.5" />{next.estimatedTime}</span>}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 pt-2">
            <Button asChild className={`${glass.primary} h-11 rounded-full font-semibold has-[>svg]:px-5`}>
              <Link href={next ? `/study/${encodeURIComponent(next.slug)}?id=${encodeURIComponent(plan.id)}` : planUrl(plan)}>
                {next ? completed ? "Continue studying" : "Start studying" : "Review plan"} <ArrowRight />
              </Link>
            </Button>
            {next && <Link href={planUrl(plan)} className="text-sm font-medium text-neutral-300 hover:text-white">View full plan</Link>}
          </div>
        </div>
        <div className="flex flex-col justify-center gap-5 border-t border-white/10 p-5 sm:p-8 md:border-t-0 md:border-l">
          <div>
            <div className="mb-2 flex items-baseline justify-between gap-2 text-sm text-neutral-300">
              <span>{completed} of {total} topics complete</span><strong className="text-lg text-white">{percent}%</strong>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-orange-400" style={{ width: `${percent}%` }} /></div>
          </div>
          <dl className="flex flex-wrap justify-between gap-4">
            {session && <div>
              <dt className="text-sm text-neutral-400">Readiness</dt>
              <dd className="mt-1 flex items-center gap-3 text-xl font-medium">{session.readinessScore ?? 0}%
                {trend.length > 1 && <svg width="72" height="28" viewBox="-1 -2 74 32" aria-label="Recent readiness scores" role="img">
                  <title>{`${trend.join("% → ")}%`}</title>
                  <polyline points={trend.map((score, i) => `${i * 72 / (trend.length - 1)},${28 - score * .28}`).join(" ")}
                    stroke="currentColor" strokeWidth="2" strokeLinejoin="round" fill="none" className="text-orange-400" />
                </svg>}
              </dd>
            </div>}
            <div>
              <dt className="text-sm text-neutral-400">{session?.examDate ? "Exam" : "Study budget"}</dt>
              <dd className="mt-1 flex items-center gap-2 text-xl font-medium"><CalendarDays className="size-4 text-orange-400" />
                {session?.examDate ? formatExamTimeRemaining(session.examDate, undefined) : `${strategy.strategySummary.hoursLeft}h`}
              </dd>
            </div>
          </dl>
        </div>
      </div>
      {metrics && trend.length > 1 && (
        <details className="group border-t border-white/10 px-5 text-sm sm:px-8">
          <summary className="flex items-center justify-between py-4 font-medium text-neutral-300">Study insights<ChevronDown className="size-4 group-open:rotate-180" /></summary>
          <div className="grid gap-5 pb-6 text-neutral-300 wrap-anywhere sm:grid-cols-3">
            <p><span className="mb-1 block text-neutral-400">Review topic</span>{metrics.weakestTopic || "—"}</p>
            <p><span className="mb-1 block text-neutral-400">Review chapter</span>{metrics.weakestChapter || "—"}</p>
            <p><span className="mb-1 block text-neutral-400">Estimated time left</span>{Math.round(metrics.estimatedHoursRemaining * 60)} min</p>
            {!!metrics.suggestedStudyPath?.length && <p className="sm:col-span-3">{metrics.suggestedStudyPath.join(" → ")}</p>}
          </div>
        </details>
      )}
    </section>
  );
}

export function StrategyList({ plans, onChange }: {
  plans: Plan[];
  onChange: (sessionId: string, name?: string) => Promise<void>;
}): React.JSX.Element {
  const [query, setQuery] = useState("");
  const [action, setAction] = useState<{ plan: Plan; rename: boolean }>();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const filtered = plans.filter((plan) => plan.name.toLowerCase().includes(query.toLowerCase().trim()));

  function manage(plan: Plan, rename: boolean) {
    setAction({ plan, rename });
    setName(plan.name);
    setError("");
    dialog.current?.showModal();
    if (rename) requestAnimationFrame(() => dialog.current?.querySelector("input")?.select());
  }

  async function save() {
    if (!action?.plan.sessionId || busy || (action.rename && !name.trim())) return;
    setBusy(true);
    setError("");
    try {
      await onChange(action.plan.sessionId, action.rename ? name.trim() : undefined);
      dialog.current?.close();
    } catch {
      setError("Your change wasn’t saved. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ContinuePlan plan={plans[0]} />
      <section className="mt-10">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
          <h2 className="text-xl font-semibold tracking-tight">Recent plans <span className="ml-1 text-base text-neutral-400">{plans.length}</span></h2>
          {(plans.length > 1 || query) && <label className="flex w-full items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 focus-within:border-orange-400 sm:w-60">
            <Search className="size-4 text-neutral-400" aria-hidden />
            <input type="search" aria-label="Search recent plans" value={query} onChange={(e) => setQuery(e.target.value)}
              placeholder="Search plans" className="h-10 w-full min-w-0 text-sm focus-visible:outline-none" />
          </label>}
        </div>
        <ul className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-[#141414]">
          {filtered.map((plan) => {
            const total = plan.strategy.topics.length;
            const done = plan.strategy.topics.filter(({ slug }) => plan.progress[slug]?.completed).length;
            return (
              <li key={plan.id} className="flex items-center gap-2 px-3 sm:px-6">
                <Link href={planUrl(plan)} className="group flex min-w-0 flex-1 flex-col gap-2 py-5 sm:flex-row sm:items-center sm:justify-between sm:pr-8">
                  <div className="min-w-0">
                    <h3 className="truncate font-semibold group-hover:text-orange-300">{plan.name}</h3>
                    <p className="mt-1 text-xs text-neutral-400">
                      {plan.created?.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}
                      {plan.created && " · "}{plan.strategy.chapters.length} {plan.strategy.chapters.length === 1 ? "chapter" : "chapters"} · {plan.strategy.strategySummary.hoursLeft}h
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-4 text-xs text-neutral-300">
                    <span>{done} / {total} topics</span>
                    <div className="h-1.5 w-20 overflow-hidden rounded-full bg-white/10 sm:w-28">
                      <div className="h-full bg-orange-400" style={{ width: `${total ? done * 100 / total : 0}%` }} />
                    </div>
                    <ArrowRight className="hidden size-4 group-hover:text-orange-300 sm:block" />
                  </div>
                </Link>
                {plan.sessionId && <div className="flex shrink-0">
                  <button aria-label={`Rename ${plan.name}`} title="Rename" onClick={() => manage(plan, true)} className="grid size-10 place-items-center rounded-lg text-neutral-400 hover:bg-white/5 hover:text-white"><Pencil size={16} /></button>
                  <button aria-label={`Remove ${plan.name}`} title="Remove" onClick={() => manage(plan, false)} className="grid size-10 place-items-center rounded-lg text-neutral-400 hover:bg-red-400/10 hover:text-red-300"><Trash2 size={16} /></button>
                </div>}
              </li>
            );
          })}
          {!filtered.length && <li className="p-8 text-center text-sm text-neutral-400">No matching plans. Try another name.</li>}
        </ul>
      </section>
      <dialog ref={dialog} aria-labelledby="manage-plan" onCancel={(event) => { if (busy) event.preventDefault(); }}
        className="fixed inset-0 m-auto w-[min(25rem,90%)] rounded-2xl border border-white/10 bg-[#181818] p-6 text-white backdrop:bg-black/70">
        <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="space-y-5">
          <h2 id="manage-plan" className="text-xl font-semibold">{action?.rename ? "Rename plan" : "Remove plan?"}</h2>
          {action?.rename ? (
            <input aria-label="Plan name" autoFocus required maxLength={120} value={name} onChange={(e) => setName(e.target.value)}
              className="h-11 w-full rounded-lg border border-white/15 bg-black/30 px-3" />
          ) : <p className="text-sm leading-relaxed text-neutral-300 wrap-anywhere">You’ll lose access to “{name}” from your dashboard. Uploaded files will remain in storage.</p>}
          {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
          <div className="flex justify-end gap-3">
            <Button type="button" variant="ghost" disabled={busy} onClick={() => dialog.current?.close()}>Cancel</Button>
            <Button type="submit" disabled={busy || (action?.rename && !name.trim())} className={action?.rename ? "bg-orange-400 text-black hover:bg-orange-300" : "bg-red-600 text-white hover:bg-red-500"}>
              {busy ? "Saving…" : action?.rename ? "Save name" : "Remove plan"}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
