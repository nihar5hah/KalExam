"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import {
  ArrowRight,
  BookOpenCheck,
  ChevronDown,
  FileUp,
  ListOrdered,
} from "lucide-react";

import glass from "@/app/glass.module.css";
import { useAuth } from "@/components/AuthProvider";
import { HeroSection } from "@/components/HeroSection";
import { KalExamLogo } from "@/components/KalExamLogo";
import { Button } from "@/components/ui/button";

const steps = [
  [FileUp, "Add your material", "Upload your notes and syllabus. Add past papers if you have them."],
  [ListOrdered, "Set your study time", "See what to study first, with a time estimate for each topic."],
  [BookOpenCheck, "Practise and review", "Ask about your notes, take a quick quiz and track what you’ve covered."],
] as const;

const questions = [
  ["What do I need to upload?", "Add your syllabus as text or a file, plus study material such as lecture slides or notes. KalExam accepts PDF, DOCX, PPT and PPTX files."],
  ["Do I need past papers?", "No. You can start with your syllabus and notes. Past papers help KalExam spot repeated questions, but no plan can predict your exam."],
  ["Can I come back to a plan?", "Yes. Sign in with the same account and open your dashboard to resume a topic, check your progress or download your plan as a PDF."],
  ["How are my files used?", "KalExam stores your materials in Firebase under your account. It sends relevant content to Gemini or the model provider you choose. YouTube processing can also use Gemini. Only upload files you have permission to share."],
];

export default function KalExamLanding(): React.JSX.Element {
  const router = useRouter();
  const { user } = useAuth();
  useEffect(() => {
    if (user) router.replace("/dashboard");
  }, [router, user]);

  if (user) return <p role="status" className="grid min-h-dvh place-items-center text-neutral-400">Opening your dashboard…</p>;

  return (
    <div className={glass.scene}>
      <div className="mx-auto max-w-7xl px-4 pt-4 sm:px-8 sm:pt-6 lg:px-12">
        <header className={`${glass.glass} flex items-center justify-between gap-2 rounded-full p-2 pl-4 sm:p-2.5 sm:pl-7`}>
          <KalExamLogo className="tracking-[-.05em] max-sm:text-lg" linked={false} />
          <nav aria-label="Main" className="hidden gap-1 text-sm whitespace-nowrap font-medium text-white/85 md:absolute md:left-1/2 md:flex md:-translate-x-1/2">
            <a className="rounded-full px-4 py-3 transition-colors hover:bg-white/10 hover:text-white" href="#sample">Sample plan</a>
            <a className="rounded-full px-4 py-3 transition-colors hover:bg-white/10 hover:text-white" href="#how-it-works">How it works</a>
            <a className="rounded-full px-4 py-3 transition-colors hover:bg-white/10 hover:text-white" href="#faq">FAQ</a>
          </nav>
          <div className="flex items-center gap-3 sm:gap-6">
            <Link href="/auth" className="py-3 text-sm font-medium hover:underline">Sign in</Link>
            <Button asChild className="h-11 rounded-full bg-linear-to-b from-white to-[#f1edea] px-3.5 font-semibold text-black shadow-[0_2px_10px_#0002] hover:brightness-95 sm:px-5">
              <Link href="/auth?mode=signup&next=/upload">Get started</Link>
            </Button>
          </div>
        </header>
        <main>
          <HeroSection />
          <section id="how-it-works" aria-label="How it works" className="grid gap-7 px-2 py-10 md:grid-cols-3 md:gap-10 md:py-14 lg:gap-14 lg:px-5">
            {steps.map(([Icon, title, text]) => (
              <div key={title} className="flex items-start gap-4 md:max-lg:flex-col">
                <div className={`${glass.glass} grid size-12 shrink-0 place-items-center rounded-2xl`}>
                  <Icon className="size-6 text-orange-300" strokeWidth={1.7} aria-hidden />
                </div>
                <div>
                  <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
                  <p className="mt-1 text-[15px] leading-relaxed text-neutral-300">{text}</p>
                </div>
              </div>
            ))}
          </section>
          <section id="faq" className="grid gap-6 border-t border-white/10 px-2 py-16 md:grid-cols-[.8fr_1.2fr] md:py-24 lg:px-5">
            <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">Common questions</h2>
            <div className="divide-y divide-white/10">
              {questions.map(([question, answer]) => (
                <details className="group" key={question}>
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 text-lg font-medium">
                    {question}<ChevronDown className="size-5 shrink-0 text-orange-400 group-open:rotate-180" />
                  </summary>
                  <p className="max-w-prose pb-6 leading-relaxed text-neutral-300">{answer}</p>
                </details>
              ))}
            </div>
          </section>
        </main>
        <footer className="flex items-center justify-between border-t border-white/10 py-8">
          <KalExamLogo size="sm" />
          <Link className="flex items-center gap-2 text-sm font-medium text-orange-400" href="/auth?mode=signup&next=/upload">
            Build my plan <ArrowRight className="size-4" />
          </Link>
        </footer>
      </div>
    </div>
  );
}
