import { NextResponse } from "next/server";

import { runStrategyPipeline } from "@/lib/ai/strategy-orchestrator";
import { listStaleJobs, markJobFailed, resetJobForRetry } from "@/lib/firestore/strategy-jobs";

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
      if (job.retryCount < job.maxRetries) {
        await resetJobForRetry(job.userId, job.jobId);
        await runStrategyPipeline(job.jobId);
        recovered += 1;
      } else {
        await markJobFailed(job.userId, job.jobId, "Job stalled and exhausted retries", "stale_timeout");
        failed += 1;
      }
    }

    return NextResponse.json({ recovered, failed });
  } catch (error) {
    console.error("[api/jobs/recover] error:", error);
    return NextResponse.json({ error: "Recovery failed" }, { status: 500 });
  }
}
