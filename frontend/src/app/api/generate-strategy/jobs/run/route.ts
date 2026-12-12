import { NextResponse } from "next/server";

import {
  getStrategyJob,
  runStrategyPipeline,
  type StrategyPipelineRequest,
} from "@/lib/ai/strategy-orchestrator";
import { getStrategyJobDoc } from "@/lib/firestore/strategy-jobs";
import { RequestAuthError, getAuthenticatedUid } from "@/lib/server/auth";

export const runtime = "nodejs";
export const maxDuration = 420;

type RunJobRequest = {
  jobId?: string;
  request?: StrategyPipelineRequest;
};

export async function POST(request: Request) {
  try {
    const authenticatedUid = await getAuthenticatedUid(request);
    const body = (await request.json()) as RunJobRequest;
    const jobId = typeof body?.jobId === "string" ? body.jobId.trim() : "";

    if (!jobId || jobId.includes("/")) {
      return NextResponse.json({ error: "Missing job id" }, { status: 400 });
    }

    const job = await getStrategyJobDoc(authenticatedUid, jobId);
    if (!job) {
      return NextResponse.json({ error: "Job not found" }, { status: 404 });
    }

    if (job.status !== "running") {
      return NextResponse.json({ status: job.status, stage: job.stage });
    }

    await runStrategyPipeline(job, body.request?.modelConfig);
    const completed = await getStrategyJob(authenticatedUid, jobId);

    return NextResponse.json({
      status: completed?.status ?? "failed",
      stage: completed?.stage ?? "failed",
    });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }

    if (error instanceof SyntaxError) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    return NextResponse.json({ error: "Unable to run strategy job" }, { status: 500 });
  }
}
