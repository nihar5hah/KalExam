import { ArrowRight, BookOpen } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";

type RecentStrategy = {
  id: string;
  subjectName?: string;
  createdAt?: string;
  topicCount?: number;
  coverage?: string;
};

export function StrategyRecoveryView({
  title,
  message,
  recentStrategies,
  mode,
}: {
  title: string;
  message: string;
  recentStrategies: RecentStrategy[];
  mode: "strategy" | "study";
}): React.JSX.Element {
  return (
    <section className={`mx-auto max-w-2xl space-y-6 rounded-2xl border border-white/10 bg-[#141414] p-5 text-white sm:p-8 ${mode === "study" ? "my-6 w-[calc(100%-2rem)]" : "w-full"}`}>
      <div>
        <BookOpen className="mb-4 size-6 text-orange-400" />
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
        <p role="alert" className="mt-2 text-sm text-neutral-300">{message}</p>
      </div>
      <div className="flex flex-wrap gap-3">
        <Button asChild className="min-h-11 rounded-xl bg-orange-400 font-semibold text-black hover:bg-orange-300">
          <Link href="/dashboard">{mode === "study" ? "Choose another plan" : "Back to dashboard"}</Link>
        </Button>
        <Button asChild variant="outline" className="min-h-11 rounded-xl">
          <Link href="/upload">New study plan</Link>
        </Button>
      </div>
      {recentStrategies.length > 0 && (
        <div>
          <h2 className="mb-2 font-medium">Recent sessions</h2>
          <ul className="divide-y divide-white/10">
            {recentStrategies.map((item) => (
              <li key={item.id}>
                <Link
                  href={`/dashboard?id=${encodeURIComponent(item.id)}`}
                  className="flex items-center justify-between gap-3 py-3 text-sm hover:text-orange-300"
                >
                  <span className="min-w-0">
                    <span className="block truncate">{item.subjectName || `Session ${item.id.slice(-6)}`}</span>
                    <span className="mt-1 block text-xs text-neutral-400">
                      {[
                        item.createdAt,
                        typeof item.topicCount === "number" && `${item.topicCount} ${item.topicCount === 1 ? "topic" : "topics"}`,
                        item.coverage && `${item.coverage} estimated coverage`,
                      ].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <ArrowRight className="size-4 shrink-0" />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
