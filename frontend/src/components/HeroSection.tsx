"use client";

import Link from "next/link";
import { useState } from "react";
import {
  ArrowDown,
  ArrowRight,
  ChevronDown,
  Clock3,
} from "lucide-react";

import glass from "@/app/glass.module.css";
import motion from "@/app/landing.module.css";
import { Button } from "@/components/ui/button";
import styles from "@/components/SamplePlan.module.css";

export const sampleTopics = [
  ["Trees and traversal", "Trace preorder, inorder and postorder on the same binary tree.", 36, "#study-preview", "Try the lesson"],
  ["Graph algorithms", "Compare breadth-first and depth-first search on a small graph.", 30],
  ["Sorting", "Practise a merge sort and explain its time complexity.", 24],
  ["Stacks and queues", "Compare the order in which a stack and a queue return items.", 20, "#exam-mode", "Try an exam question"],
  ["Quick quiz", "Close your notes. Explain the hardest topic from memory.", 10],
] as const;

const hourOptions = [1, 2, 4];

function SamplePlan() {
  const [hours, setHours] = useState(2);

  return (
    <section
      id="sample"
      aria-labelledby="sample-title"
      className={`${styles.widget} mx-auto w-full max-w-[30rem] scroll-mt-14`}
      onPointerMove={(event) => {
        if (event.pointerType !== "mouse" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        const { left, top } = event.currentTarget.getBoundingClientRect();
        event.currentTarget.style.setProperty("--glint-x", `${event.clientX - left}px`);
        event.currentTarget.style.setProperty("--glint-y", `${event.clientY - top}px`);
      }}
      onPointerLeave={({ currentTarget }) => {
        currentTarget.style.removeProperty("--glint-x");
        currentTarget.style.removeProperty("--glint-y");
      }}
    >
      <div className={styles.head}>
        <p className={styles.eyebrow}>
          Sample study plan
          <span className={styles.total} aria-live="polite"><Clock3 aria-hidden size={14} />{hours * 60} min</span>
        </p>
        <h2 id="sample-title" className={styles.title}>Data structures</h2>
        <div className={styles.timeRow}>
          <span id="sample-time">Time available</span>
          <div role="radiogroup" aria-labelledby="sample-time" className={styles.picker}>
            <span aria-hidden className={styles.thumb} style={{ "--i": hourOptions.indexOf(hours) } as React.CSSProperties} />
            {hourOptions.map((value) => (
              <label key={value} className={styles.option}>
                <input type="radio" name="sample-hours" checked={hours === value} onChange={() => setHours(value)}
                  value={value} aria-label={value === 1 ? "1 hour" : `${value} hours`} />
                <span aria-hidden>{value}h</span>
              </label>
            ))}
          </div>
        </div>
      </div>
      <div key={hours} aria-hidden className={styles.bar}>
        {sampleTopics.map(([title, , minutes], index) => (
          <span key={title} className={styles.seg} style={{ flex: minutes, "--i": index } as React.CSSProperties} />
        ))}
      </div>
      <div className={styles.tray}>
        {sampleTopics.map(([title, detail, minutes, href, action], index) => (
          <details className={styles.topic} name="sample-topic" key={title} style={{ "--row": index } as React.CSSProperties}>
            <summary className={styles.summary}>
              <span aria-hidden className={styles.dot} style={{ "--i": index } as React.CSSProperties} />
              <span className={styles.name}>{title}</span>
              <span className={styles.minutes}>
                <span key={hours} className={styles.num}>{minutes * hours / 2}</span>min
              </span>
              <ChevronDown aria-hidden className={styles.chevron} />
            </summary>
            <div className={styles.detail}>
              <p>{detail}</p>
              {href && (
                <a href={href} className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-orange-200 hover:underline">
                  {action} <ArrowDown className="size-4" aria-hidden />
                </a>
              )}
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}

export function HeroSection(): React.JSX.Element {
  return (
    <div className={`${motion.hero} grid items-start gap-12 px-1 pt-14 pb-9 sm:gap-16 sm:pt-20 lg:grid-cols-[1.13fr_1fr] lg:gap-10 lg:px-5 lg:pt-24 lg:pb-24 xl:pt-28`}>
      <div className="text-center lg:pt-14 lg:text-left">
        <h1 className={glass.headline}>
          <strong className="block font-[650]">Exam kal hai?</strong>
          <span>We got you.</span>
        </h1>
        <p className="mx-auto mt-6 max-w-[27rem] text-base leading-[1.5] text-balance text-white/80 sm:text-xl lg:mx-0 lg:text-pretty">
          Upload your syllabus and notes. Get a study plan for the hours you have left.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3 max-[360px]:gap-2 lg:justify-start">
          <Button asChild className={`${glass.primary} h-12 rounded-full font-semibold has-[>svg]:px-4 max-[360px]:has-[>svg]:px-3 sm:h-[3.25rem] sm:text-base sm:has-[>svg]:px-6`}>
            <Link href="/auth?mode=signup&next=/upload">Build my plan <ArrowRight /></Link>
          </Button>
          <a href="#how-it-works" className={`${glass.glass} ${glass.secondary} inline-flex h-12 items-center gap-2 rounded-full px-4 text-sm font-medium max-[360px]:px-3 sm:h-[3.25rem] sm:px-6 sm:text-base`}>
            How it works <ArrowDown className="size-4" />
          </a>
        </div>
      </div>
      <SamplePlan />
    </div>
  );
}
