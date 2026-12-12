"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import {
  ArrowRight,
  ArrowUp,
  BookOpenCheck,
  ChevronDown,
  FileText,
  FileUp,
  ListOrdered,
  NotebookPen,
  Presentation,
} from "lucide-react";

import glass from "@/app/glass.module.css";
import styles from "@/app/landing.module.css";
import { useAuth } from "@/components/AuthProvider";
import { EmberField } from "@/components/EmberField";
import { HeroSection } from "@/components/HeroSection";
import { KalExamLogo } from "@/components/KalExamLogo";
import { StudyTour } from "@/components/StudyTour";
import { Button } from "@/components/ui/button";

const steps = [
  [FileUp, "Add your material", "Start with your syllabus and notes. Add past papers or YouTube links."],
  [ListOrdered, "Set your study time", "See what to study first and how long to spend on each topic."],
  [BookOpenCheck, "Practise and review", "Ask about your notes, try exam questions and track your progress."],
] as const;

const questions = [
  ["What do I need to upload?", "Paste or upload your syllabus and add at least one study file, such as lecture slides or notes. KalExam accepts PDF, DOCX, PPT and PPTX files."],
  ["What if I only have an hour?", "Set your study time to one hour. If the topics would take longer, KalExam adjusts the minutes by priority so the plan fits. Try the 1h option in the sample plan above."],
  ["Do I need past papers?", "No. You can start with your syllabus and notes. Past papers help KalExam spot repeated questions, but no plan can predict your exam."],
  ["Can I use a YouTube lecture?", "Yes. Add the video link under Past papers & YouTube when you create your plan. You still need a syllabus and a study file."],
  ["Can I come back to a plan?", "Yes. Sign in with the same account and open your dashboard to resume a topic, check your progress or download your plan as a PDF."],
  ["How are my files used?", "KalExam stores your materials in Firebase under your account. It sends relevant content to Gemini or the model provider you choose. YouTube processing can also use Gemini. Only upload files you have permission to share."],
];

export default function KalExamLanding(): React.JSX.Element {
  const router = useRouter();
  const { user } = useAuth();
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    if (user) router.replace("/dashboard");
  }, [router, user]);

  useEffect(() => {
    const menu = nav.current;
    if (!menu) return;
    const links = Array.from(menu.querySelectorAll("a"));
    const sections = links.map(link => document.getElementById(link.hash.slice(1)));
    let active: HTMLAnchorElement | undefined;

    const highlight = () => {
      const link = menu.querySelector<HTMLAnchorElement>("a:hover, a:focus-visible") ?? active;
      const width = link?.offsetWidth;
      menu.style.setProperty("--highlight", width ? "1" : "0");
      if (width) {
        menu.style.setProperty("--left", link.offsetLeft + "px");
        menu.style.setProperty("--width", width + "px");
      }
    };

    const follow = () => {
      if (!menu.offsetWidth) return;
      const threshold = Math.min(220, innerHeight / 3);
      const index = sections.findLastIndex(section => section && section.getBoundingClientRect().top <= threshold);
      const current = links[Math.max(0, index)];
      if (active === current) return;
      active?.removeAttribute("aria-current");
      active = current;
      active.setAttribute("aria-current", "location");
      highlight();
    };

    const events = new AbortController();
    const { signal } = events;
    const observer = new ResizeObserver(() => { follow(); highlight(); });
    observer.observe(menu);
    for (const type of ["pointerover", "pointerleave", "focusin", "focusout"]) {
      menu.addEventListener(type, highlight, { signal });
    }
    window.addEventListener("scroll", follow, { passive: true, signal });
    return () => {
      observer.disconnect();
      active?.removeAttribute("aria-current");
      events.abort();
    };
  }, [user]);

  if (user) return <p role="status" className="grid min-h-dvh place-items-center text-neutral-400">Opening your dashboard…</p>;

  return (
    <div id="top" className={`${glass.scene} ${styles.landing}`}>
      <EmberField />
      <div className="mx-auto max-w-7xl px-4 pt-4 sm:px-8 sm:pt-6 lg:px-12">
        <header className={`${glass.glass} ${styles.header} flex items-center justify-between gap-2 rounded-full p-2 pl-4 sm:p-2.5 sm:pl-7`}>
          <KalExamLogo className="tracking-[-.05em] max-sm:text-lg" linked={false} />
          <nav ref={nav} aria-label="Main" className={`${styles.nav} hidden gap-1 text-sm whitespace-nowrap font-medium text-white/85 md:absolute md:left-1/2 md:flex md:-translate-x-1/2`}>
            {[
              ["#sample", "Sample plan"],
              ["#how-it-works", "How it works"],
              ["#study-preview", "Try a lesson"],
              ["#faq", "FAQ"],
            ].map(([href, title]) => (
              <a key={href} className="rounded-full px-4 py-3 transition-colors hover:text-white max-lg:first:hidden" href={href}>
                {title}
              </a>
            ))}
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
          <section id="how-it-works" aria-label="How it works" className={`${styles.steps} grid gap-7 px-2 py-10 md:grid-cols-3 md:gap-10 md:py-14 lg:gap-14 lg:px-5`}>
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
          <StudyTour />
          <section id="faq" className={`${styles.faq} grid gap-6 border-t border-white/10 px-2 py-16 md:grid-cols-[.8fr_1.2fr] md:py-24 lg:px-5`}>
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
          <section aria-labelledby="start-title" className={`${styles.closing} relative isolate flex flex-col items-center gap-7 py-16 text-center sm:py-24`}>
            <div aria-hidden className="absolute inset-y-0 left-1/2 -z-10 w-[96vw] min-w-[44rem] -translate-x-1/2 bg-[radial-gradient(ellipse_50%_90%_at_50%_110%,#fa7128_0%,#84270d_40%,transparent_100%)]" />
            <div aria-hidden className="flex items-center justify-center">
              {[FileText, NotebookPen, Presentation].map((Icon, index) => (
                <div key={index} className={`${glass.glass} -mx-1.5 grid size-16 place-items-center rounded-[1.25rem] text-orange-200 first:-rotate-12 last:rotate-12 even:z-10 even:-translate-y-2 even:text-white sm:size-20 sm:rounded-3xl`}>
                  <Icon strokeWidth={1.5} className="size-7 sm:size-9" />
                </div>
              ))}
            </div>
            <h2 id="start-title" className="text-4xl font-semibold tracking-[-.05em] text-balance sm:text-6xl">Now try it with your notes.</h2>
            <Button asChild className={`${glass.primary} h-[3.25rem] rounded-full text-base font-semibold has-[>svg]:px-6`}>
              <Link href="/auth?mode=signup&next=/upload">Build my plan <ArrowRight /></Link>
            </Button>
          </section>
        </main>
        <footer className="flex items-center justify-between border-t border-white/10 py-8">
          <KalExamLogo size="sm" />
          <a className="flex min-h-11 items-center gap-2 text-sm font-medium text-white/80 hover:text-white" href="#top">
            Back to top <ArrowUp aria-hidden className="size-4" />
          </a>
        </footer>
      </div>
    </div>
  );
}
