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
    const jobId = body.jobId?.trim();

    if (!jobId) {
      return NextResponse.json({ error: "Missing job id" }, { status: 400 });
    }

    const job = await getStrategyJob(authenticatedUid, jobId);
    if (!job) {
      return NextResponse.json({ error: "Job not found" }, { status: 404 });
    }

    if (job.status !== "running") {
      return NextResponse.json({ status: job.status, stage: job.stage });
    }

    const jobDoc = await getStrategyJobDoc(authenticatedUid, jobId);
    const requestOverride = jobDoc?.request
      ? ({
          ...jobDoc.request,
          modelConfig:
            jobDoc.request.modelType === "custom" && body.request?.modelConfig
              ? body.request.modelConfig
              : jobDoc.request.modelConfig,
        } satisfies StrategyPipelineRequest)
      : undefined;

    await runStrategyPipeline(jobId, requestOverride);
    const completed = await getStrategyJob(authenticatedUid, jobId);

    return NextResponse.json({
      status: completed?.status ?? "failed",
      stage: completed?.stage ?? "failed",
    });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }

    console.error("[api/generate-strategy/jobs/run] error:", error);
    return NextResponse.json({ error: "Unable to run strategy job" }, { status: 500 });
  }
}
