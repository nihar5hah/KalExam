"use client";

import { ArrowLeft, Clock3, Target } from "lucide-react";
import Link from "next/link";

import type { StudyPlan } from "@/components/hooks/use-study-session";

export function StudyTopicHero({ plan }: { plan: StudyPlan }): React.JSX.Element {
  const { topic, strategy, strategyId } = plan;
  const chapter = strategy.chapters.find((chapter) => chapter.topics.some((item) => item.slug === topic.slug));
  return (
    <header className="space-y-2.5">
      <div className="flex items-center gap-2 text-sm">
        <Link className="flex shrink-0 items-center gap-1.5 text-neutral-300 hover:text-orange-300"
          href={`/dashboard?id=${encodeURIComponent(strategyId)}`}>
          <ArrowLeft className="size-4" /> Plan
        </Link>
        {chapter && <>
          <span className="text-neutral-600">/</span>
          <span className="truncate text-neutral-400">Chapter {chapter.chapterNumber} · {chapter.chapterTitle}</span>
        </>}
      </div>
      <h1 className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl lg:text-4xl">{topic.title}</h1>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-neutral-400">
        <span className="inline-flex items-center gap-1.5"><Clock3 className="size-4" /> {topic.estimatedTime}</span>
        <span className="inline-flex items-center gap-1.5">
          <Target className="size-4 text-orange-400" />
          {typeof topic.examLikelihoodScore === "number"
            ? `${topic.examLikelihoodScore}% estimated exam likelihood`
            : `${topic.priority[0].toUpperCase()}${topic.priority.slice(1)} priority`}
        </span>
      </div>
    </header>
  );
}
