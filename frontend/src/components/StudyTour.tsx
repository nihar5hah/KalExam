"use client";

import { useState } from "react";
import { Check, ChevronDown, Clock3 } from "lucide-react";

import glass from "@/app/glass.module.css";
import { sampleTopics } from "@/components/HeroSection";
import { StudyPreview } from "@/components/StudyPreview";
import styles from "@/components/StudyTour.module.css";

function SampleProgress(): React.JSX.Element {
  const [done, setDone] = useState(() => sampleTopics.map((_, i) => i < 2));
  const count = done.filter(Boolean).length;
  const next = sampleTopics.find((_, i) => !done[i]);

  return (
    <div className={`${glass.glass} ${styles.progress}`}>
      <div className="mb-4 flex items-center gap-4 max-[400px]:min-h-20" role="status">
        <div className={styles.ring} style={{ "--portion": count / done.length } as React.CSSProperties}>
          {count}/{done.length}
        </div>
        <div key={next?.[0]}>
          <p className="text-sm text-orange-200">{next ? "Up next" : "All topics complete"}</p>
          <p className="text-lg leading-tight font-semibold tracking-tight sm:text-xl">{next ? next[0] : "Ready to review"}</p>
        </div>
      </div>
      <fieldset className="divide-y divide-white/10">
        <legend className="sr-only">Mark sample topics complete</legend>
        {sampleTopics.map(([name], i) => (
          <label key={name} className="group relative flex min-h-11 cursor-pointer items-center gap-3 text-[15px]">
            <input type="checkbox" checked={done[i]} className="peer absolute inset-0 size-full cursor-pointer opacity-0"
              onChange={() => setDone(done.map((value, j) => i === j ? !value : value))} />
            <span className="grid size-5 shrink-0 place-items-center rounded-full border border-white/40 text-transparent group-hover:border-orange-300 peer-checked:border-orange-300 peer-checked:bg-orange-300 peer-checked:text-[#341804] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-white">
              <Check className="size-3.5" strokeWidth={3} aria-hidden />
            </span>
            <span className="peer-checked:text-white/60 peer-checked:line-through">{name}</span>
          </label>
        ))}
      </fieldset>
    </div>
  );
}

export function StudyTour(): React.JSX.Element {
  return (
    <>
      <section id="study-preview" aria-labelledby="lesson-title" className={styles.lesson}>
        <div className="max-w-md">
          <p className={styles.kicker}>Sample lesson</p>
          <h2 id="lesson-title" className={`${glass.headline} ${styles.title}`}>
            Try the first topic<br /> <span>in your plan.</span>
          </h2>
          <p className="mt-5 text-lg leading-relaxed text-white/75">
            Trace a binary tree, see an answer from sample notes, then test yourself with three questions.
          </p>
        </div>
        <div className="min-w-0 w-full max-w-[36rem]">
          <StudyPreview />
        </div>
      </section>
      <div className={styles.pair}>
        <section id="exam-mode" aria-labelledby="exam-title" className={styles.feature}>
          <div className={styles.copy}>
            <p className={styles.kicker}>Exam mode</p>
            <h2 id="exam-title">Practise under pressure.</h2>
            <p>Get exam questions with time targets. Try this one, then compare your answer with the model answer.</p>
          </div>
          <div className={styles.paperStack}>
            <div className={styles.paper}>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/20 pb-4 text-sm font-medium">
                <span>Data structures</span>
                <span className="flex items-center gap-1.5"><Clock3 aria-hidden className="size-4" />3 min</span>
              </div>
              <p className="mt-6 text-xs font-semibold tracking-widest uppercase">Question 01</p>
              <p className={styles.question}>A stack and a queue both receive A, B, then C. Which item comes out first in each, and why?</p>
              <details className="group">
                <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 text-sm font-semibold text-[#943909] hover:underline">
                  <span className="group-open:hidden">Show model answer</span>
                  <span className="hidden group-open:inline">Hide model answer</span>
                  <ChevronDown aria-hidden className="size-4 group-open:rotate-180" />
                </summary>
                <p className="pt-1 pb-2 text-[15px] leading-relaxed">
                  The stack returns <strong>C</strong> because the last item in comes out first. The queue returns <strong>A</strong> because the first item in comes out first.
                </p>
              </details>
            </div>
          </div>
        </section>
        <section aria-labelledby="progress-title" className={styles.feature}>
          <div className={styles.copy}>
            <p className={styles.kicker}>Saved progress</p>
            <h2 id="progress-title">Pick up where you left off.</h2>
            <p>Tick off a topic to see what’s next. Resume a saved plan from your dashboard or download it as a PDF.</p>
          </div>
          <SampleProgress />
        </section>
      </div>
    </>
  );
}
