import { NextResponse } from "next/server";

import { createStrategyJob, getStrategyJob, type StrategyPipelineRequest } from "@/lib/ai/strategy-orchestrator";
import { countRunningJobs, findJobByClientJobId } from "@/lib/firestore/strategy-jobs";
import { RequestAuthError, getAuthenticatedUid } from "@/lib/server/auth";
import { validateStrategyRequest } from "@/lib/server/strategy-request-validation";

export const runtime = "nodejs";

type CreateJobRequestBody = StrategyPipelineRequest & {
  clientJobId?: string;
};

export async function POST(request: Request) {
  try {
    const authenticatedUid = await getAuthenticatedUid(request);
    const body = (await request.json()) as CreateJobRequestBody;

    const validationError = validateStrategyRequest(body, authenticatedUid);
    if (validationError) {
      return NextResponse.json({ error: validationError }, { status: 400 });
    }

    const clientJobId = body.clientJobId?.trim();
    if (clientJobId) {
      const existing = await findJobByClientJobId(authenticatedUid, clientJobId);
      if (existing && existing.status !== "failed") {
        return NextResponse.json({
          jobId: existing.jobId,
          status: existing.status,
          stage: existing.stage,
          progress: existing.progress,
        });
      }
    }

    // Rate limiting: max 3 concurrent running jobs per user
    const runningCount = await countRunningJobs(authenticatedUid);
    if (runningCount >= 3) {
      return NextResponse.json(
        { error: "Too many concurrent jobs. Please wait for existing jobs to complete." },
        { status: 429 },
      );
    }

    const job = await createStrategyJob(authenticatedUid, {
      hoursLeft: body.hoursLeft,
      syllabusFiles: body.syllabusFiles ?? [],
      syllabusTextInput: body.syllabusTextInput ?? "",
      studyMaterialFiles: body.studyMaterialFiles ?? [],
      previousPaperFiles: body.previousPaperFiles ?? [],
      modelType: body.modelType,
      modelConfig: body.modelConfig ?? null,
      clientJobId,
    });

    return NextResponse.json({
      jobId: job.id,
      status: job.status,
      stage: job.stage,
      progress: job.progress,
    });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof SyntaxError) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    return NextResponse.json({ error: "Unable to create strategy job" }, { status: 500 });
  }
}

export async function GET(request: Request) {
  try {
    const authenticatedUid = await getAuthenticatedUid(request);
    const { searchParams } = new URL(request.url);
    const jobId = searchParams.get("id");

    if (!jobId?.trim() || jobId.includes("/")) {
      return NextResponse.json({ error: "Missing job id" }, { status: 400 });
    }

    const job = await getStrategyJob(authenticatedUid, jobId, searchParams.get("resume") === "1");
    if (!job) {
      return NextResponse.json({ error: "Job not found" }, { status: 404 });
    }

    return NextResponse.json({
      job: {
        id: job.id,
        status: job.status,
        stage: job.stage,
        progress: job.progress,
        error: job.error,
        strategy: job.result,
        updatedAt: job.updatedAt,
        request: job.request,
      },
    });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unable to fetch job" }, { status: 500 });
  }
}
