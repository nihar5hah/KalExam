"use client";

import {
  ArrowRight,
  BookOpen,
  Check,
  ClipboardCheck,
  FileText,
  MessagesSquare,
  RotateCw,
  X,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import glass from "@/app/glass.module.css";
import plan from "@/components/SamplePlan.module.css";
import type { QuickActionKey } from "@/components/hooks/study-types";
import { quickActions } from "@/components/hooks/use-quick-actions";
import { cn } from "@/lib/utils";

type Trace = "pre" | "in" | "post";

// [value, x, y], parents before children: the parent of node i is node (i - 1) >> 1.
const nodes = [[5, 120, 20], [3, 66, 62], [8, 174, 62], [1, 36, 104], [4, 96, 104], [7, 144, 104], [9, 204, 104]] as const;

const orders: Record<Trace, { name: string; rule: string; values: number[]; tip: string }> = {
  pre: { name: "Preorder", rule: "Visit order · Root, left, right", values: [5, 3, 1, 4, 8, 7, 9], tip: "Use preorder to copy a tree. Each parent comes before its children." },
  in: { name: "Inorder", rule: "Visit order · Left, root, right", values: [1, 3, 4, 5, 7, 8, 9], tip: "On a binary search tree, inorder lists the values in sorted order." },
  post: { name: "Postorder", rule: "Visit order · Left, right, root", values: [1, 4, 3, 7, 9, 8, 5], tip: "Use postorder to delete a tree. Children go before their parent." },
};
const traces = Object.keys(orders) as Trace[];

const answers: { action: QuickActionKey; question: string; answer: string; source: string; trace?: Trace }[] = [
  { action: "explainSimply", question: "What changes between the three orders?", answer: "The root comes first in preorder, between the two sides in inorder, and last in postorder.", source: "Lecture 6 notes, page 4" },
  { action: "example", question: "Walk me through inorder on this tree.", answer: "Start at 5 and go left to 3, then to 1. Visit 1, 3, 4 and 5. Repeat on the right to visit 7, 8, 9.", source: "Week 6 slides, slide 12", trace: "in" },
  { action: "examQuestion", question: "What could the exam ask?", answer: "“Write the postorder and explain why 5 comes last.” Visit 1, 4, 3 on the left, then 7, 9, 8 on the right. Finish at the root.", source: "2024 past paper, question 3", trace: "post" },
];

const quiz: { question: string; options: string[]; answer: number; why: string; trace: Trace }[] = [
  { question: "Which order lists this tree from smallest to largest?", options: ["Preorder", "Inorder", "Postorder"], answer: 1, trace: "in", why: "Inorder visits left, root, right, and smaller values sit on the left." },
  { question: "Which node does postorder visit last?", options: ["1", "9", "5"], answer: 2, trace: "post", why: "Postorder finishes both sides before the root, so 5 is always last." },
  { question: "Which node does preorder visit third?", options: ["1", "4", "8"], answer: 0, trace: "pre", why: "Preorder visits 5, then 3, then keeps going left to 1." },
];

const modes = [["Learn", BookOpen], ["Ask", MessagesSquare], ["Quiz", ClipboardCheck]] as const;
type Mode = typeof modes[number][0];

const ring = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--peach)";
// Views share one grid cell, so the panel keeps the height of its tallest view.
const stack = (on: boolean) => cn("col-start-1 row-start-1", on ? "animate-in fade-in motion-reduce:animate-none" : "invisible");

function Tree({ trace }: { trace?: Trace }): React.JSX.Element {
  const values = trace ? orders[trace].values : [];
  return (
    <svg viewBox="0 0 240 124" role="img" className="block h-40 w-full py-2 @max-xs:h-32"
      aria-label="Binary search tree: 5 at the root, 3 and 8 below it, 1 and 4 under 3, 7 and 9 under 8">
      {nodes.slice(1).map(([value, x, y], i) => (
        <line key={value} pathLength="1" x1={nodes[i >> 1][1]} y1={nodes[i >> 1][2]} x2={x} y2={y} strokeWidth={1.5} className="stroke-white/25" />
      ))}
      {nodes.map(([value, x, y], i) => {
        const step = values.indexOf(value);
        // Put the step badge on the side away from the parent's edge.
        const bx = x + (i && x < nodes[(i - 1) >> 1][1] ? -13 : 13);
        return (
          <g key={value}>
            <circle cx={x} cy={y} r={15} className={cn("fill-[#40312e] stroke-white/35 transition-[stroke] duration-300", trace && "stroke-[#ffe1c7]/70")} />
            <text x={x} y={y} dy=".35em" textAnchor="middle" className="fill-white text-[13px] font-semibold">{value}</text>
            {step >= 0 && (
              <g key={trace} style={{ animationDelay: `${step * 80}ms` }}
                className="origin-center animate-in fade-in zoom-in-50 fill-mode-backwards [transform-box:fill-box] motion-reduce:animate-none">
                <circle cx={bx} cy={y - 12} r={8} className="fill-orange-400" />
                <text x={bx} y={y - 12} dy=".35em" textAnchor="middle" className="fill-[#261000] text-[10px] font-bold">{step + 1}</text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function StudyPreview(): React.JSX.Element {
  const name = useId();
  const [mode, setMode] = useState<Mode>("Learn");
  const [order, setOrder] = useState<Trace>("pre");
  const [asked, setAsked] = useState(0);
  const [step, setStep] = useState(0);
  const [picks, setPicks] = useState<number[]>([]);
  const focusRef = useRef<HTMLParagraphElement>(null);
  const picked = picks[step];
  const score = picks.filter((pick, i) => pick === quiz[i].answer).length;
  const quizTrace = picked === undefined ? undefined : quiz[step].trace;
  const trace = mode === "Learn" ? order : mode === "Ask" ? answers[asked].trace : quizTrace;

  useEffect(() => {
    focusRef.current?.focus({ preventScroll: true });
  }, [step]);

  function go(next: number): void {
    if (!next) setPicks([]);
    setStep(next);
  }

  return (
    <div className={cn(plan.widget, "@container grid w-full gap-3")}>
      <div role="radiogroup" aria-label="Study view" className={plan.picker} style={{ gridTemplateColumns: "repeat(3, 1fr)" }}>
        <span aria-hidden className={plan.thumb}
          style={{ "--i": modes.findIndex(([value]) => value === mode), width: "calc((100% - 6px) / 3)" } as React.CSSProperties} />
        {modes.map(([value, Icon]) => (
          <label key={value} className={cn(plan.option, "[&:has(:checked)_svg]:text-[#ffb567]")}>
            <input type="radio" name={name} value={value} checked={mode === value} onChange={() => setMode(value)} />
            <span className="flex items-center gap-1.5"><Icon aria-hidden className="size-4" />{value}</span>
          </label>
        ))}
      </div>

      <div className={plan.tray}>
        <Tree trace={trace} />
        <div className="mx-2.5 grid border-t border-white/10 px-1 pt-3 pb-2.5 text-sm leading-5 @max-xs:mx-1.5 @max-xs:px-0.5 @max-xs:text-[13px]">
          <div className={stack(mode === "Learn")}>
            <div className={cn(glass.tabs, "grid grid-cols-3 gap-1")}>
              {traces.map((key) => (
                <button key={key} type="button" aria-pressed={order === key} onClick={() => setOrder(key)}
                  className={cn("h-11 rounded-full font-medium text-white/70 transition-colors hover:bg-white/5 hover:text-white", ring)}>
                  {orders[key].name}
                </button>
              ))}
            </div>
            <div className="mt-3 grid">
              {traces.map((key) => (
                <div key={key} className={stack(order === key)}>
                  <p className="text-white/70">{orders[key].rule}</p>
                  <ol aria-label={`${orders[key].name} visit order`} className="mt-2 flex gap-1 font-semibold tabular-nums">
                    {orders[key].values.map((value) => (
                      <li key={value} className="grid size-6.5 place-items-center rounded-lg bg-white/10">{value}</li>
                    ))}
                  </ol>
                  <p className="mt-3 border-l-2 border-orange-400 pl-3 text-white/85">
                    <span className="font-medium text-orange-300">Exam tip · </span>{orders[key].tip}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className={stack(mode === "Ask")}>
            <div className="flex flex-wrap gap-1">
              {answers.map(({ action }, i) => (
                <button key={action} type="button" aria-pressed={asked === i} onClick={() => setAsked(i)}
                  className={cn("min-h-10 rounded-full border border-white/15 px-2.5 text-[13px] text-white/80 transition-colors hover:border-orange-400/60 aria-pressed:border-orange-400/60 aria-pressed:bg-orange-400/10 aria-pressed:text-orange-200", ring)}>
                  {quickActions[action].title}
                </button>
              ))}
            </div>
            <div className="mt-3 grid">
              {answers.map(({ action, question, answer, source }, i) => (
                <div key={action} className={cn(stack(asked === i), "space-y-2")}>
                  <p className="ml-auto w-fit max-w-[90%] rounded-2xl rounded-br-sm bg-white/10 px-3.5 py-2">{question}</p>
                  <p className="text-white/90">{answer}</p>
                  <p className="flex items-center gap-1.5 text-xs text-white/60">
                    <FileText aria-hidden className="size-3.5 shrink-0" />Source · {source}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className={cn(stack(mode === "Quiz"), "grid")}>
            {quiz.map((item, i) => {
              const pick = i === step ? picked : undefined;
              const right = pick === item.answer;
              return (
                <div key={item.question} className={stack(step === i)}>
                  <p ref={mode === "Quiz" && i === step ? focusRef : undefined} tabIndex={-1} className="font-medium text-white outline-none">{item.question}</p>
                  <div className="mt-3 grid grid-cols-3 gap-1.5">
                    {item.options.map((option, n) => (
                      <button key={option} type="button" aria-pressed={pick === n} aria-disabled={pick !== undefined}
                        onClick={() => { if (pick === undefined) setPicks([...picks, n]); }}
                        className={cn("h-11 rounded-xl border border-white/15 bg-white/5 px-1 font-medium transition-colors", ring,
                          pick === undefined ? "hover:border-orange-400/60 hover:bg-white/10" : "cursor-default",
                          pick !== undefined && n === item.answer && "border-emerald-300/60 bg-emerald-300/10 text-emerald-200",
                          pick === n && !right && "border-red-300/60 bg-red-300/10 text-red-200")}>
                        {option}
                      </button>
                    ))}
                  </div>
                  <p className={cn("mt-3 text-white/80", pick === undefined && "invisible")}>
                    <span className={cn("font-semibold", right ? "text-emerald-300" : "text-red-300")}>
                      {right ? <Check aria-hidden className="mr-1 inline size-4 align-[-3px]" /> : <X aria-hidden className="mr-1 inline size-4 align-[-3px]" />}
                      {right ? "Correct." : "Not quite."}
                    </span> {item.why}
                  </p>
                  <div className="mt-3 flex items-center justify-between gap-2">
                    <span className="text-xs text-white/55 tabular-nums">{i + 1} of {quiz.length}</span>
                    <button type="button" onClick={() => go(i + 1)}
                      className={cn(glass.primary, "inline-flex h-11 items-center gap-1.5 rounded-full px-4 font-semibold", ring, pick === undefined && "invisible")}>
                      {i === quiz.length - 1 ? "See score" : "Next question"}<ArrowRight aria-hidden className="size-4" />
                    </button>
                  </div>
                </div>
              );
            })}
            <div className={stack(step === quiz.length)}>
              <p ref={mode === "Quiz" && step === quiz.length ? focusRef : undefined} tabIndex={-1} className="text-lg font-semibold outline-none">
                You got {score} of {quiz.length} right
              </p>
              <p className="mt-1.5 text-white/70">KalExam builds quizzes from your notes and saves your scores in your study plan.</p>
              <button type="button" onClick={() => go(0)}
                className={cn(glass.glass, glass.secondary, "mt-4 inline-flex h-11 items-center gap-1.5 rounded-full px-4 font-medium", ring)}>
                <RotateCw aria-hidden className="size-4" />Try again
              </button>
            </div>
            <p aria-live="polite" className="sr-only">
              {picked === undefined ? "" : `${picked === quiz[step].answer ? "Correct." : "Not quite."} ${quiz[step].why}`}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
