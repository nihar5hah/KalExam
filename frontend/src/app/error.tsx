"use client";

import Link from "next/link";
import { RefreshCw } from "lucide-react";

import { KalExamLogo } from "@/components/KalExamLogo";
import { Button } from "@/components/ui/button";

export default function PageError({ reset }: { error: Error & { digest?: string }; reset: () => void }): React.JSX.Element {
  return (
    <main className="grid min-h-dvh place-content-center gap-5 px-6 text-center">
      <div><KalExamLogo /></div>
      <h1 className="text-3xl font-semibold tracking-tight">This page couldn’t load</h1>
      <div className="flex flex-wrap justify-center gap-3">
        <Button onClick={reset} className="bg-orange-400 text-black hover:bg-orange-300"><RefreshCw /> Try again</Button>
        <Button asChild variant="outline"><Link href="/dashboard">Dashboard</Link></Button>
      </div>
    </main>
  );
}
