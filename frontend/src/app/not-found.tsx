import Link from "next/link";

import { KalExamLogo } from "@/components/KalExamLogo";
import { Button } from "@/components/ui/button";

export default function AppNotFoundPage(): React.JSX.Element {
  return (
    <main className="grid min-h-dvh place-content-center justify-items-center gap-5 px-6 text-center">
      <KalExamLogo />
      <p className="font-mono text-sm text-orange-400">404</p>
      <h1 className="text-3xl font-semibold tracking-tight">Page not found</h1>
      <p className="text-neutral-400">Check the address or return to KalExam.</p>
      <Button asChild className="rounded-full bg-orange-400 text-black hover:bg-orange-300"><Link href="/">Go home</Link></Button>
    </main>
  );
}
