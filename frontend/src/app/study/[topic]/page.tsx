"use client";

import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ClipboardCheck,
  Files,
  LoaderCircle,
  MessagesSquare,
} from "lucide-react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { motion } from "framer-motion";

import glass from "@/app/glass.module.css";
import styles from "@/app/workspaceMotion.module.css";
import { useAuth } from "@/components/AuthProvider";
import { AuthenticatedNavBar } from "@/components/AuthenticatedNavBar";
import { MarkdownRenderer } from "@/components/MarkdownRenderer";
import { ModelSwitcher } from "@/components/ModelSwitcher";
import { RequireAuth } from "@/components/RequireAuth";
import { StrategyRecoveryView } from "@/components/StrategyRecoveryView";
import {
  STUDY_CACHE_SCHEMA_VERSION,
  formatExamTimeRemaining,
  getSessionModel,
  setStudyModelPayload,
  recordStudyCacheHit,
  requestStudy,
  type LearnItemApiResponse,
  type StudyContext,
  type TopicStudyApiResponse,
} from "@/components/hooks/study-types";
import { useModelSelection } from "@/components/hooks/use-model-selection";
import { useLesson, useStudySession, type StudyPlan } from "@/components/hooks/use-study-session";
import { useStudySources } from "@/components/hooks/use-study-sources";
import { useTopicProgress } from "@/components/hooks/use-topic-progress";
import { StudyChatPanel } from "@/components/study/StudyChatPanel";
import { Citations, MicroQuiz, StudyKeyExamCard } from "@/components/study/StudyKeyExamCard";
import { StudySourcesCard } from "@/components/study/StudySourcesCard";
import { StudyTopicHero } from "@/components/study/StudyTopicHero";
import { Button } from "@/components/ui/button";
import type { CustomProviderConfig, ModelType } from "@/lib/ai/types";
import type { StudySourceRecord } from "@/lib/firestore/sources";
import { getStudyAnswerCacheFromSession, saveStudyAnswerCacheToSession } from "@/lib/firestore/study-sessions";
import { isValidModelBaseUrl } from "@/lib/server/strategy-request-validation";
import { isFallbackLikeLearnPayload, isFallbackLikeTopicPayload } from "@/lib/study/fallback-detection";
import { cn } from "@/lib/utils";

const loading = (
  <p className="flex items-center justify-center gap-2 py-16 text-sm text-neutral-400" role="status">
    <LoaderCircle className="size-4 animate-spin text-orange-400" /> Opening study plan…
  </p>
);

export default function StudyTopicPage(): React.JSX.Element {
  return <Suspense fallback={loading}><StudyRoute /></Suspense>;
}

function StudyRoute() {
  const { topic } = useParams<{ topic: string }>();
  const id = useSearchParams().get("id") ?? "";
  const { user } = useAuth();
  const [retry, setRetry] = useState(0);
  const redirectTo = `/study/${topic}${id ? `?id=${encodeURIComponent(id)}` : ""}`;
  let slug = topic;
  try {
    slug = decodeURIComponent(topic);
  } catch {
    // A malformed link should open the recovery view.
  }

  return (
    <RequireAuth redirectTo={redirectTo}>
      <AuthenticatedNavBar hideNavOnMobile />
      {user && <StudyPage key={JSON.stringify([user.uid, id, slug, retry])} uid={user.uid} id={id}
        slug={slug} onRetry={() => setRetry((value) => value + 1)} />}
    </RequireAuth>
  );
}

function StudyPage({ uid, id, slug, onRetry }: { uid: string; id: string; slug: string; onRetry: () => void }) {
  const { plan, error, recent } = useStudySession(uid, id, slug);
  const [modelSelected, setModelSelected] = useState(() => Boolean(getSessionModel(id)));
  if (plan?.stored.modelType === "custom" && !modelSelected) {
    return <ChooseProvider id={id} onReady={() => setModelSelected(true)} />;
  }
  if (plan) return <Workspace plan={plan} />;
  return (
    <main className="min-h-dvh bg-[#090909] pt-16 text-white">
      {error ? <>
        <StrategyRecoveryView title="Can’t open this topic" message={error} recentStrategies={recent ?? []} mode="study" />
        {!recent && <div className="text-center"><Button variant="outline" onClick={onRetry}>Try again</Button></div>}
      </> : loading}
    </main>
  );
}

function ChooseProvider({ id, onReady }: { id: string; onReady: () => void }) {
  const [modelType, setModelType] = useState<ModelType>("custom");
  const [config, setConfig] = useState<CustomProviderConfig>({ baseUrl: "", modelName: "", apiKey: "" });
  const [error, setError] = useState("");
  return (
    <main className="mx-auto max-w-lg px-4 pt-24 pb-12 text-white">
      <Link href={`/dashboard?id=${encodeURIComponent(id)}`} className="text-sm text-neutral-400 hover:text-white">← Back to plan</Link>
      <form className="mt-5 space-y-5 rounded-2xl border border-white/10 bg-[#141414] p-5 sm:p-7"
        onSubmit={(event) => {
          event.preventDefault();
          if (modelType === "custom") {
            if (!isValidModelBaseUrl(config.baseUrl) || !config.apiKey.trim() || !config.modelName.trim()) {
              setError("Enter a public HTTPS address, model name and key.");
              return;
            }
            setStudyModelPayload(id, { modelType, modelConfig: config });
          } else {
            setStudyModelPayload(id, { modelType });
          }
          onReady();
        }}>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Choose a provider to continue</h1>
          <p className="mt-2 text-sm leading-6 text-neutral-400">
            You created this plan with a custom model. Re-enter its settings or use Gemini for this visit.
          </p>
        </div>
        <ModelSwitcher modelType={modelType} customConfig={config} onCustomConfigChange={setConfig}
          onModelTypeChange={(value) => { setModelType(value); setError(""); }} />
        {error && <p className="text-sm text-red-300" role="alert">{error}</p>}
        <Button type="submit" className="h-11 w-full rounded-xl bg-orange-400 text-black hover:bg-orange-300">
          {modelType === "custom" ? "Continue with custom model" : "Continue with Gemini"}
        </Button>
      </form>
    </main>
  );
}

const sections = [
  { name: "Learn", icon: BookOpen },
  { name: "Practice", icon: ClipboardCheck },
  { name: "Sources", icon: Files },
  { name: "Chat", icon: MessagesSquare },
] as const;
type Section = typeof sections[number]["name"];

function Workspace({ plan }: { plan: StudyPlan }) {
  const { uid, strategyId, strategy, topic, session } = plan;
  const { modelPayload, getAuthHeaders } = useModelSelection(strategyId);
  const { completed, saving, completedCount, markCompleted, skip } = useTopicProgress(plan);
  const sources = useStudySources(plan, getAuthHeaders);
  const [section, setSection] = useState<Section>("Learn");
  const [retry, setRetry] = useState(0);
  const total = strategy.topics.length;
  const currentIndex = strategy.topics.findIndex((item) => item.slug === topic.slug);
  const next = strategy.topics[currentIndex + 1];
  const active = sources.sources.filter((source) => source.enabled && source.status === "indexed");
  const context = useMemo<StudyContext>(() => ({
    uid, strategyId, topic: topic.title, currentChapter: topic.chapterTitle, files: sources.files,
    model: modelPayload, hasSession: Boolean(session) && !plan.sourcesReadOnly, getAuthHeaders,
    examTimeRemaining: formatExamTimeRemaining(session?.examDate ?? null, strategy.strategySummary.hoursLeft),
  }), [uid, strategyId, topic, sources.files, modelPayload, session, getAuthHeaders, strategy, plan.sourcesReadOnly]);
  const sourcesOnly = !active.length && !plan.sourcesReadOnly;
  const current = sourcesOnly ? "Sources" : section;
  const nextHref = next
    ? `/study/${encodeURIComponent(next.slug)}?id=${encodeURIComponent(strategyId)}`
    : `/dashboard?id=${encodeURIComponent(strategyId)}`;

  return (
    <main className="flex h-dvh min-h-0 flex-col overflow-hidden pt-16 text-white [overflow-wrap:anywhere] [&_pre]:overflow-x-auto [&_table]:block [&_table]:overflow-x-auto">
      <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col px-4 sm:px-6 lg:px-8">
        <div className="shrink-0 space-y-4 pt-5 sm:pt-7 [@media(max-height:500px)]:space-y-0 [@media(max-height:500px)]:pt-0">
          <div className={cn("max-h-[25dvh] overflow-y-auto [@media(max-height:500px)]:hidden", current === "Chat" && "max-lg:hidden")}>
            <StudyTopicHero plan={plan} />
          </div>
          <nav aria-label="Study sections" className={cn(glass.tabs, styles.tabs, "flex justify-between gap-1 sm:justify-start")}>
            {sections.map(({ name, icon: Icon }) => (
              <button type="button" key={name} disabled={sourcesOnly && name !== "Sources"}
                className={cn(
                  "flex h-11 items-center gap-2 rounded-full px-2 text-sm font-medium text-neutral-300 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-50 sm:px-4",
                  name === "Chat" && "lg:hidden",
                  current === "Chat" && name === "Learn" && "lg:bg-white/10 lg:text-white",
                )}
                aria-pressed={current === name} onClick={() => setSection(name)}>
                {current === name && <motion.span aria-hidden layoutId="study-pill" className={styles.pill} />}
                <Icon className="hidden size-4 sm:block" />{name}
                {name === "Sources" && !plan.sourcesReadOnly && <span className="hidden text-xs tabular-nums sm:inline">{active.length}</span>}
              </button>
            ))}
          </nav>
        </div>

        <div className={`${styles.study} flex min-h-0 flex-1 gap-6 py-3 sm:py-5 lg:gap-8`}>
          <div className={cn("min-h-0 min-w-0 flex-1 overflow-y-auto", current !== "Sources" && "hidden")}>
            {plan.sourcesReadOnly ? (
              <p className="text-sm leading-6 text-neutral-400">
                Source controls are unavailable for this plan. The server checks which sources are enabled for each request.
              </p>
            ) : <StudySourcesCard state={sources} />}
          </div>
          {!sourcesOnly && <Lesson key={`${sources.revision}:${retry}`} plan={plan} context={context}
            sources={sources.sources} section={current} onRetry={() => setRetry((value) => value + 1)}
            onSources={() => setSection("Sources")} />}
        </div>
      </div>

      <footer className={cn("border-t border-white/10 bg-[#111] pb-safe", current === "Chat" && "max-lg:hidden")}>
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 py-3 sm:px-6 lg:px-8">
          <div className="hidden min-w-0 items-center gap-4 sm:flex">
            <div className="w-36 shrink-0">
              <p className="mb-1.5 flex justify-between text-xs text-neutral-400 tabular-nums">
                <span>{completedCount}/{total} topics</span><span>{Math.round(completedCount / total * 100)}%</span>
              </p>
              <div className="h-1 overflow-hidden rounded-full bg-white/10">
                <div className={`${styles.progress} h-full rounded-full bg-orange-400`} style={{ width: `${completedCount / total * 100}%` }} />
              </div>
            </div>
            {next && <span className="hidden truncate border-l border-white/10 pl-4 text-sm text-neutral-400 lg:block">Up next · {next.title}</span>}
          </div>
          <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:shrink-0">
            <Button type="button" variant={completed ? "outline" : "default"} disabled={completed || saving}
              className={cn("h-11 rounded-full px-2 sm:px-3 max-sm:has-[>svg]:px-2", completed ? "text-emerald-300 disabled:opacity-100" : glass.primary)}
              onClick={() => void markCompleted()}>
              {saving ? <LoaderCircle className="animate-spin" /> : <Check className={completed ? styles.done : undefined} />}
              {completed ? "Completed" : saving ? "Saving…" : "Mark complete"}
            </Button>
            <Button asChild variant={completed ? "default" : "outline"}
              className={cn("h-11 rounded-full px-2 sm:px-3 max-sm:has-[>svg]:px-2", completed && glass.primary)}>
              <Link href={nextHref} onNavigate={(event) => {
                if (saving) event.preventDefault();
                else if (next) skip();
              }} aria-disabled={saving}>
                {!next ? "Back to plan" : !completed ? "Skip for now" : next.chapterNumber === topic.chapterNumber ? "Next topic" : "Next chapter"}
                <ArrowRight className="size-4" />
              </Link>
            </Button>
          </div>
        </div>
      </footer>
    </main>
  );
}

function Lesson({ plan, context, sources, section, onRetry, onSources }: {
  plan: StudyPlan;
  context: StudyContext;
  sources: StudySourceRecord[];
  section: Section;
  onRetry: () => void;
  onSources: () => void;
}) {
  const { data, signature, error } = useLesson(plan, context, sources);
  if (!data || !signature) {
    if (section === "Sources") return null;
    return (
      <div className="min-w-0 flex-1 space-y-4 overflow-y-auto pt-4" role="status">
        {error ? <>
          <p className="text-sm text-red-300">{error}</p>
          <Button type="button" variant="outline" onClick={onRetry}>Try again</Button>
        </> : <>
          <p className="flex items-center gap-2 text-sm text-neutral-400">
            <LoaderCircle className="size-4 animate-spin text-orange-400" /> Preparing notes from your sources…
          </p>
          <div className="h-36 animate-pulse rounded-2xl bg-white/5" />
        </>}
      </div>
    );
  }
  return (
    <>
      <article className={cn("min-w-0 flex-1 space-y-6 overflow-y-auto overscroll-contain pr-1",
        (section === "Practice" || section === "Sources") && "hidden", section === "Chat" && "max-lg:hidden")}>
        {isFallbackLikeTopicPayload(data) ? (
          <div className="space-y-3 rounded-2xl border border-orange-400/20 bg-orange-400/5 p-5">
            <h2 className="font-semibold">{data.routingMeta?.modelUsed === "fallback"
              ? "The study assistant couldn’t prepare this lesson."
              : "We couldn’t find enough material for this topic."}</h2>
            <p className="text-sm text-neutral-400">Retry the lesson or check which sources are active.</p>
            <div className="flex gap-2">
              <Button variant="outline" onClick={onSources}>Review sources</Button>
              <Button variant="ghost" onClick={onRetry}>Try again</Button>
            </div>
          </div>
        ) : <Notes data={data} context={context} slug={plan.topic.slug} signature={signature} />}
      </article>
      <div className={cn("min-w-0 flex-1 overflow-y-auto overscroll-contain pr-1", section !== "Practice" && "hidden")}>
        <StudyKeyExamCard context={context} data={data} slug={plan.topic.slug} />
      </div>
      <StudyChatPanel context={context} signature={signature} open={section === "Chat"} />
    </>
  );
}

function Notes({ data, context, slug, signature }: {
  data: TopicStudyApiResponse;
  context: StudyContext;
  slug: string;
  signature: string;
}) {
  return (
    <>
      <section className="space-y-3 rounded-2xl border border-white/10 bg-[#141414] p-4 sm:p-6">
        <h2 className="text-lg font-semibold tracking-tight">Overview</h2>
        <MarkdownRenderer content={data.explanation.simpleExplanation} />
        {data.explanation.example && <div className="space-y-1">
          <h3 className="text-sm font-medium text-orange-300">Example</h3>
          <MarkdownRenderer content={data.explanation.example} />
        </div>}
        {data.explanation.examTip && <div className="border-l-2 border-orange-400 pl-3">
          <h3 className="mb-1 text-sm font-medium text-orange-300">Exam tip</h3>
          <MarkdownRenderer content={data.explanation.examTip} />
        </div>}
        <Citations items={data.sourceRefs} />
      </section>
      {!!data.whatToLearn.length && <section>
        <h2 className="mb-3 text-lg font-semibold tracking-tight">What to learn</h2>
        <ol className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-[#141414]">
          {data.whatToLearn.map((item, i) => (
            <LearnItem key={i} item={item} index={i} context={context} slug={slug} signature={signature} />
          ))}
        </ol>
      </section>}
      {!!data.keyExamPoints.length && <section>
        <h2 className="mb-3 text-lg font-semibold tracking-tight">Key exam points</h2>
        <ul className="list-disc space-y-2 pl-5 marker:text-orange-400">
          {data.keyExamPoints.map((point, i) => <li key={i}><MarkdownRenderer content={point} /></li>)}
        </ul>
      </section>}
    </>
  );
}

function LearnItem({ item, index, context, slug, signature }: {
  item: string;
  index: number;
  context: StudyContext;
  slug: string;
  signature: string;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [partial, setPartial] = useState("");
  const [answer, setAnswer] = useState<LearnItemApiResponse>();
  const [error, setError] = useState("");
  const { uid, strategyId, hasSession } = context;

  async function learn() {
    if (answer || pending) return;
    setPending(true);
    setError("");
    setPartial("");
    try {
      const key = `${slug}:${item}`;
      if (hasSession) {
        let cached = null;
        try {
          cached = await getStudyAnswerCacheFromSession(uid, strategyId, key, signature, STUDY_CACHE_SCHEMA_VERSION);
        } catch {
          // A cache read failure should not block a new explanation.
        }
        if (cached && !isFallbackLikeLearnPayload(cached)) {
          setAnswer({ ...cached, citations: cached.citations as LearnItemApiResponse["citations"] });
          recordStudyCacheHit(context, "learn_now_answer", cached.model);
          return;
        }
      }
      const data = await requestStudy<LearnItemApiResponse>(context, "learn-item", {
        item, studyMode: "learn_now", userIntent: item,
      }, undefined, (chunk) => setPartial((value) => value + chunk));
      if (!data.fullAnswer?.trim() || isFallbackLikeLearnPayload(data)) throw new Error("Missing explanation");
      setAnswer(data);
      if (hasSession && !data.routingMeta?.fallbackTriggered) {
        void saveStudyAnswerCacheToSession(uid, strategyId, key, {
          signature, schemaVersion: STUDY_CACHE_SCHEMA_VERSION, item,
          model: data.routingMeta?.modelUsed ?? context.model.modelType, answer: data,
        });
      }
    } catch {
      setError("We couldn’t prepare an explanation. Check your sources and try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <li className="px-4 sm:px-6">
      <button type="button" className="flex w-full items-center gap-3 py-4 text-left text-sm leading-6 font-medium hover:text-orange-300"
        aria-expanded={open} onClick={() => {
          setOpen(!open);
          if (!open) void learn();
        }}>
        <span className="font-mono text-xs text-orange-400">{String(index + 1).padStart(2, "0")}</span>
        <span className="flex-1">{item}</span>
        <ChevronDown className={cn("size-4 shrink-0 text-neutral-400 transition-transform", open && "rotate-180")} />
      </button>
      <div hidden={!open} className="space-y-4 pb-5">
        {pending && <div role="status" className="text-sm text-neutral-400">
          {partial ? <MarkdownRenderer content={partial} /> : "Preparing explanation…"}
        </div>}
        {error && <>
          <p role="alert" className="text-sm text-red-300">{error}</p>
          <Button variant="outline" onClick={() => void learn()}>Try again</Button>
        </>}
        {answer && <>
          {[
            ["Concept", answer.conceptExplanation], ["Example", answer.example], ["Exam tip", answer.examTip],
            ["Typical question", answer.typicalExamQuestion], ["Full answer", answer.fullAnswer],
          ].map(([title, text]) => text && (
            <div key={title} className="space-y-1">
              <h3 className="text-sm font-medium text-orange-300">{title}</h3>
              <MarkdownRenderer content={text} />
            </div>
          ))}
          <Citations items={answer.citations} />
          <MicroQuiz context={context} slug={slug} item={item} />
        </>}
      </div>
    </li>
  );
}
