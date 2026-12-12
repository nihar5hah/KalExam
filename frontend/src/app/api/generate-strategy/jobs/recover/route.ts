import { NextResponse } from "next/server";

import { runStrategyPipeline } from "@/lib/ai/strategy-orchestrator";
import { getStrategyJobDoc, listStaleJobs, resetJobForRetry } from "@/lib/firestore/strategy-jobs";

export const runtime = "nodejs";
export const maxDuration = 420;

export async function POST(request: Request) {
  try {
    const secret = request.headers.get("x-worker-secret");
    const expectedSecret = process.env.WORKER_SECRET;
    if (!expectedSecret || secret !== expectedSecret) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const staleJobs = await listStaleJobs(600_000); // 10 minutes
    let recovered = 0;
    let failed = 0;

    for (const job of staleJobs) {
      const action = await resetJobForRetry(job);
      if (action === "skip") continue;
      if (action === "failed") {
        failed++;
        continue;
      }
      await runStrategyPipeline(job);
      const result = await getStrategyJobDoc(job.userId, job.jobId);
      if (result?.status === "complete") recovered++;
      if (result?.status === "failed") failed++;
    }

    return NextResponse.json({ recovered, failed });
  } catch {
    return NextResponse.json({ error: "Recovery failed" }, { status: 500 });
  }
}
