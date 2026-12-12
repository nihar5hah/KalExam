"use client";

import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Circle,
  Download,
  Search,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import glass from "@/app/glass.module.css";
import { Button } from "@/components/ui/button";
import type { StrategyResult } from "@/lib/ai/types";

export function StrategyReport({
  result,
  strategyId,
  studyProgress: progress = {},
  subjectName,
  focusTopic,
}: {
  result: StrategyResult;
  strategyId: string;
  studyProgress?: Record<string, { completed: boolean }>;
  subjectName?: string;
  focusTopic?: string | null;
}): React.JSX.Element {
  const [query, setQuery] = useState("");
  const [exporting, setExporting] = useState(false);
  const chapters = [...result.chapters].sort((a, b) => a.chapterNumber - b.chapterNumber);
  const topics = chapters.flatMap((chapter) => chapter.topics);
  const remaining = topics.filter((topic) => !progress[topic.slug]?.completed);
  const completed = topics.length - remaining.length;
  const completedCount = chapters.filter((chapter) =>
    chapter.topics.length && chapter.topics.every((topic) => progress[topic.slug]?.completed),
  ).length;
  const percent = topics.length ? Math.round(completed * 100 / topics.length) : 0;
  const next = remaining.find((topic) => topic.title === focusTopic) ?? remaining[0] ?? topics[0];
  const href = (slug: string) => `/study/${encodeURIComponent(slug)}?id=${encodeURIComponent(strategyId)}`;
  const filter = query.trim().toLowerCase();
  const visible = chapters.map((chapter) => {
    if (!filter || chapter.chapterTitle.toLowerCase().includes(filter)) return chapter;
    return { ...chapter, topics: chapter.topics.filter((topic) => topic.title.toLowerCase().includes(filter)) };
  }).filter((chapter) => !filter || chapter.topics.length);

  async function downloadPdf() {
    setExporting(true);
    try {
      await buildPdf();
    } catch {
      toast.error("Could not download your plan. Try again.");
    } finally {
      setExporting(false);
    }
  }

  async function buildPdf() {
    const { jsPDF } = await import("jspdf");
    const pdf = new jsPDF({ unit: "pt", format: "a4" });

    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const margin = 44;
    const lineHeight = 16;
    let cursorY = margin;

    const ensureSpace = (requiredHeight = lineHeight) => {
      if (cursorY + requiredHeight <= pageHeight - margin) {
        return;
      }

      pdf.addPage();
      cursorY = margin;
    };

    const writeWrapped = (text: string, fontSize = 11, isBold = false) => {
      const safeText = text || "";
      pdf.setFont("helvetica", isBold ? "bold" : "normal");
      pdf.setFontSize(fontSize);
      const lines = pdf.splitTextToSize(safeText, pageWidth - margin * 2) as string[];
      for (const line of lines) {
        ensureSpace(lineHeight);
        pdf.text(line, margin, cursorY);
        cursorY += lineHeight;
      }
    };

    writeWrapped("KalExam — Study plan", 18, true);
    if (subjectName) writeWrapped(subjectName, 14, true);
    cursorY += 4;
    writeWrapped(`Model: ${result.modelUsed}`, 11, false);
    writeWrapped(`Study time: ${result.strategySummary.hoursLeft}h`, 11);
    writeWrapped(`Estimated coverage: ${result.strategySummary.estimatedCoverage}`, 11, false);
    writeWrapped(`High impact topics: ${result.strategySummary.highImpactTopics}`, 11, false);
    writeWrapped(`Chapters completed: ${completedCount}/${chapters.length}`, 11, false);
    cursorY += 8;

    for (const chapter of chapters) {
      ensureSpace(44);
      writeWrapped(
        `Chapter ${chapter.chapterNumber}: ${chapter.chapterTitle} (${chapter.priority.toUpperCase()} priority, ${chapter.estimatedTime})`,
        12,
        true,
      );
      if (chapter.weightage) {
        writeWrapped(`Weightage: ${chapter.weightage}`, 10, false);
      }
      if (typeof chapter.materialCoverage === "number") {
        writeWrapped(`Material coverage: ${chapter.materialCoverage}%`, 10, false);
      }

      chapter.topics.forEach((topic, index) => {
        const done = Boolean(progress[topic.slug]?.completed);
        writeWrapped(
          `${index + 1}. ${topic.title} (${topic.priority})${done ? " — completed" : ""}`,
          10,
          false,
        );
        writeWrapped(`   Estimated time: ${topic.estimatedTime}`, 10, false);
      });

      cursorY += 6;
    }

    const fileName = `kalexam-session-${strategyId || "report"}.pdf`;
    await pdf.save(fileName, { returnPromise: true });
  }

  return (
    <article className="min-w-0 space-y-6 text-white [overflow-wrap:anywhere]">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[2rem] leading-tight font-semibold tracking-tight sm:text-4xl">{subjectName || "Study plan"}</h1>
          <p className="mt-2 text-sm text-neutral-400">
            {result.strategySummary.hoursLeft}h of study · {chapters.length} {chapters.length === 1 ? "chapter" : "chapters"} · {result.modelUsed === "fallback-planner" ? "Basic plan" : result.modelUsed}
          </p>
          {result.modelUsed === "fallback-planner" && (
            <p className="mt-2 text-sm text-amber-200">The AI response was incomplete. Check this basic plan against your syllabus.</p>
          )}
        </div>
        <Button type="button" variant="outline" disabled={exporting} onClick={() => void downloadPdf()} className="min-h-10 rounded-xl">
          <Download /> {exporting ? "Preparing PDF…" : "Download PDF"}
        </Button>
      </header>

      {!next ? (
        <p className="rounded-2xl border border-white/10 bg-[#141414] p-6 text-neutral-300">
          This plan has no topics. <Link className="text-orange-300 underline" href="/upload">Create a new plan</Link>
        </p>
      ) : (
        <>
          <section className={`${glass.panel} grid items-center gap-6 p-5 sm:p-6 md:grid-cols-[minmax(0,1fr)_minmax(15rem,0.7fr)]`}>
            <div>
              <p className="text-sm font-medium text-orange-400">{remaining.length ? "Up next" : "All topics complete"}</p>
              <h2 className="mt-1 text-2xl font-semibold tracking-tight">{next.title}</h2>
              <p className="mt-1.5 text-sm text-neutral-400">
                {next.estimatedTime} · <span className="capitalize">{next.priority}</span> priority
              </p>
              <Button asChild className={`${glass.primary} mt-5 min-h-11 rounded-full font-semibold has-[>svg]:px-5`}>
                <Link href={href(next.slug)}>
                  {!remaining.length ? "Review topics" : completed ? "Continue studying" : "Start studying"} <ArrowRight />
                </Link>
              </Button>
            </div>
            <div className="border-t border-white/10 pt-5 md:border-t-0 md:border-l md:pt-0 md:pl-6">
              <p className="flex justify-between gap-3 text-sm">
                <span>{completed} of {topics.length} topics complete</span>
                <span className="font-medium tabular-nums text-orange-400">{percent}%</span>
              </p>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-orange-400" style={{ width: `${percent}%` }} />
              </div>
              <p className="mt-3 text-sm text-neutral-400">{completedCount} of {chapters.length} chapters complete</p>
            </div>
          </section>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <h2 className="text-xl font-semibold tracking-tight">Chapters</h2>
            <label className="flex w-full items-center gap-2 rounded-xl border border-white/10 bg-[#141414] px-3 focus-within:border-orange-400 sm:w-72">
              <Search className="size-4 shrink-0 text-neutral-400" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label="Find a chapter or topic"
                placeholder="Find a chapter or topic"
                className="h-10 min-w-0 flex-1 text-base outline-none placeholder:text-neutral-400 sm:text-sm"
              />
            </label>
          </div>

          <div className="space-y-3">
            {!visible.length && (
              <div className="rounded-2xl border border-white/10 p-5 text-sm text-neutral-300">
                No chapters or topics match.{" "}
                <button type="button" className="text-orange-300 underline" onClick={() => setQuery("")}>Clear search</button>
              </div>
            )}
            {visible.map((chapter) => {
              const start = chapter.topics.find((topic) => !progress[topic.slug]?.completed);
              const done = chapter.topics.length > 0 && !start;
              const isCurrent = chapter.topics.some((topic) => topic.slug === next.slug);
              return (
                <details
                  className="group rounded-2xl border border-white/10 bg-[#141414]"
                  key={`${chapter.chapterNumber}-${chapter.chapterTitle}`}
                  open={Boolean(filter) || isCurrent}
                >
                  <summary className="flex cursor-pointer list-none items-center gap-3 rounded-2xl p-4 hover:bg-white/[.03] sm:gap-4 sm:px-6 sm:py-5">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white/5 text-sm font-medium tabular-nums text-neutral-300">
                      {done && !filter ? <CheckCircle2 aria-label="Completed" className="size-5 text-emerald-400" /> : String(chapter.chapterNumber).padStart(2, "0")}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold sm:text-lg">{chapter.chapterTitle}</span>
                      <span className="mt-1 block text-xs text-neutral-400 sm:text-sm">
                        {chapter.estimatedTime} · <span className={chapter.priority === "high" ? "text-orange-300" : ""}>{chapter.priority} priority</span>
                        {chapter.examLikelihoodSummary && ` · ${chapter.examLikelihoodSummary.averageLikelihood}% exam likelihood`}
                      </span>
                    </span>
                    <ChevronDown className="size-5 shrink-0 text-neutral-400 group-open:rotate-180" />
                  </summary>
                  <div className="border-t border-white/10 px-4 py-1 sm:px-6">
                    {chapter.materialWarning && <p className="py-3 text-sm text-amber-200">{chapter.materialWarning}</p>}
                    {!chapter.topics.length && <p className="py-3 text-sm text-neutral-400">No topics in this chapter.</p>}
                    <ul className="divide-y divide-white/10 text-sm">
                      {chapter.topics.map((topic) => (
                        <li key={topic.slug}>
                          <Link href={href(topic.slug)} className="flex min-h-14 items-center gap-3 py-3 text-neutral-200 hover:text-orange-300">
                            {progress[topic.slug]?.completed ? (
                              <CheckCircle2 className="size-4 shrink-0 text-emerald-400" aria-label="Completed" />
                            ) : <Circle className="size-4 shrink-0 text-neutral-500" />}
                            <span className="min-w-0 flex-1">{topic.title}</span>
                            <span className="max-w-[30%] text-right text-xs text-neutral-400">{topic.estimatedTime}</span>
                            <ArrowRight className="size-4 shrink-0 text-neutral-400" />
                          </Link>
                        </li>
                      ))}
                    </ul>
                    {!filter && chapter.topics.length > 0 && (
                      <Link href={href((start ?? chapter.topics[0]).slug)} className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-orange-300 hover:text-orange-200">
                        {done ? "Review chapter" : start === chapter.topics[0] ? "Start chapter" : "Continue chapter"} <ArrowRight className="size-4" />
                      </Link>
                    )}
                  </div>
                </details>
              );
            })}
          </div>
        </>
      )}
    </article>
  );
}
