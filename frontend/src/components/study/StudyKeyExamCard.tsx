"use client";

import { ChevronDown, ClipboardCheck, LoaderCircle, RotateCw } from "lucide-react";
import { useState } from "react";

import { MarkdownRenderer } from "@/components/MarkdownRenderer";
import {
  requestStudy,
  type MicroQuizApiResponse,
  type StudyContext,
  type TopicStudyApiResponse,
} from "@/components/hooks/study-types";
import { useExamMode } from "@/components/hooks/use-exam-mode";
import { Button } from "@/components/ui/button";
import type { SourceCitation } from "@/lib/ai/types";
import { recordQuizAttemptInSession } from "@/lib/firestore/study-sessions";

export function Citations({ items }: { items?: SourceCitation[] }): React.JSX.Element | null {
  if (!items?.length) return null;
  const names = [...new Set(items.map((item) =>
    `${item.sourceName}${item.sourceYear ? ` (${item.sourceYear})` : ""}`
  ))];
  return (
    <details className="text-xs leading-5 text-neutral-400">
      <summary className="cursor-pointer hover:text-white">Sources ({names.length})</summary>
      {names.map((name) => <p key={name}>{name}</p>)}
    </details>
  );
}

export function MicroQuiz({ context, slug, item }: {
  context: StudyContext;
  slug: string;
  item?: string;
}): React.JSX.Element {
  const [quiz, setQuiz] = useState<MicroQuizApiResponse>();
  const [round, setRound] = useState(0);
  const [score, setScore] = useState<number>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function generate() {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const data = await requestStudy<MicroQuizApiResponse>(context, "micro-quiz", {
        topic: item ? `${context.topic} — ${item}` : context.topic, count: 4,
        studyMode: "micro_quiz", userIntent: item ?? "generate short quiz",
      });
      if (!data.questions?.length) throw new Error("Empty quiz");
      setQuiz(data);
      setRound((value) => value + 1);
      setScore(undefined);
    } catch {
      setError("We couldn’t create this quiz. Check your sources and try again.");
    } finally {
      setPending(false);
    }
  }

  async function record(correct: number) {
    if (!quiz || pending || score !== undefined) return;
    const result = Math.round(100 * correct / quiz.questions.length);
    setError("");
    setPending(true);
    try {
      if (context.hasSession) {
        // Completion records the full visit, including time spent on quizzes.
        const saved = await recordQuizAttemptInSession(context.uid, context.strategyId, slug, { score: result });
        if (!saved.success) throw new Error("Save failed");
      }
      setScore(result);
    } catch {
      setError("We couldn’t save this attempt. Select your result again to retry.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-4">
      <Button type="button" variant="outline" disabled={pending} onClick={() => void generate()}
        className="rounded-xl border-white/15 hover:text-orange-300">
        {pending ? <LoaderCircle className="animate-spin" /> : quiz ? <RotateCw /> : <ClipboardCheck />}
        {quiz ? "New quiz" : item ? "Quiz me on this" : "Start a quick quiz"}
      </Button>
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {quiz && (
        <div className="space-y-4" key={round}>
          {quiz.questions.map((question, i) => (
            <div className="border-t border-white/10 pt-4" key={i}>
              <p className="text-sm leading-6 font-medium">{i + 1}. {question.question}</p>
              <details className="mt-1 space-y-2">
                <summary className="cursor-pointer text-sm leading-7 text-orange-300">Answer and explanation</summary>
                <MarkdownRenderer content={question.answer} />
                <MarkdownRenderer content={question.explanation} />
              </details>
            </div>
          ))}
          <Citations items={quiz.citations} />
          {score === undefined ? (
            <div className="space-y-2">
              <p className="text-sm">How many did you get right?</p>
              <div className="flex flex-wrap gap-2">
                {Array.from({ length: quiz.questions.length + 1 }, (_, n) => (
                  <Button type="button" key={n} variant="outline" disabled={pending}
                    aria-label={`${n} out of ${quiz.questions.length} correct`} onClick={() => void record(n)}>{n}</Button>
                ))}
              </div>
            </div>
          ) : <p role="status" className="text-sm text-emerald-300">{context.hasSession ? "Quiz saved" : "Quiz score"} · {score}%</p>}
        </div>
      )}
    </div>
  );
}

export function StudyKeyExamCard({ context, data, slug }: {
  context: StudyContext;
  data: TopicStudyApiResponse;
  slug: string;
}): React.JSX.Element {
  const { exam, loading, error, generate } = useExamMode(context);
  return (
    <div className="space-y-5">
      <section className="space-y-4 rounded-2xl border border-white/10 bg-[#141414] p-4 sm:p-6">
        <h2 className="text-lg font-semibold">Quick quiz</h2>
        <p className="text-sm text-neutral-400">Try each question before revealing the answer, then record your score.</p>
        <MicroQuiz context={context} slug={slug} />
      </section>
      <section className="space-y-4 rounded-2xl border border-white/10 bg-[#141414] p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Exam mode</h2>
          <Button className="rounded-xl bg-orange-400 text-black hover:bg-orange-300" disabled={loading}
            onClick={() => void generate()}>
            {loading && <LoaderCircle className="animate-spin" />}
            {exam ? "New questions" : "Generate questions"}
          </Button>
        </div>
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        {!exam && <p className="text-sm text-neutral-400">Practise likely exam questions with a time target and model answers.</p>}
        {exam && (
          <div className="space-y-4 text-sm leading-6">
            <p className="text-orange-300">AI readiness estimate · {exam.readinessScore}/100</p>
            {exam.likelyQuestions.map((question, i) => (
              <div className="border-t border-white/10 pt-4" key={question.question + i}>
                <p className="mb-1 text-xs text-neutral-400 capitalize">{question.difficulty} · {question.timeLimitMinutes} min</p>
                <p>{question.question}</p>
                <details className="mt-1">
                  <summary className="cursor-pointer text-orange-300">Model answer</summary>
                  <MarkdownRenderer content={question.expectedAnswer} />
                </details>
              </div>
            ))}
            {!!exam.weakAreas.length && <p><strong>Review next</strong> · {exam.weakAreas.join(", ")}</p>}
            <MarkdownRenderer content={exam.examTip} />
            <Citations items={exam.citations} />
          </div>
        )}
      </section>
      {!!data.typicalExamQuestions?.length && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Typical exam questions</h2>
          {data.typicalExamQuestions.map((question, i) => (
            <details key={i} className="group rounded-2xl border border-white/10 bg-[#141414]">
              <summary className="flex cursor-pointer items-center justify-between gap-3 p-4 text-sm leading-6 font-medium sm:px-6">
                {question.question}<ChevronDown className="size-4 shrink-0 group-open:rotate-180" />
              </summary>
              <div className="space-y-3 px-4 pb-5 text-sm sm:px-6">
                <p className="text-xs text-neutral-400">{question.examLikelihoodScore}% estimated likelihood · {question.examLikelihoodLabel}</p>
                {question.askedIn && <p>{question.askedIn}</p>}
                {question.originalQuestion && <details>
                  <summary className="cursor-pointer text-orange-300">Original question</summary>{question.originalQuestion}
                </details>}
                <MarkdownRenderer content={question.answer} />
                {question.simpleExplanation !== question.answer && <MarkdownRenderer content={question.simpleExplanation} />}
                <MarkdownRenderer content={question.example} />
                <MarkdownRenderer content={question.examTip} />
                <Citations items={question.sources} />
              </div>
            </details>
          ))}
        </section>
      )}
    </div>
  );
}
