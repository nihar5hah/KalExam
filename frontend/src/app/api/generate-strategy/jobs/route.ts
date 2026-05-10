import { NextResponse } from "next/server";

import { createStrategyJob, getStrategyJob, type StrategyPipelineRequest } from "@/lib/ai/strategy-orchestrator";
import { countRunningJobs, findJobByClientJobId } from "@/lib/firestore/strategy-jobs";
import { RequestAuthError, getAuthenticatedUid } from "@/lib/server/auth";

export const runtime = "nodejs";

type CreateJobRequestBody = StrategyPipelineRequest & {
  clientJobId?: string;
};

const MAX_FILES_PER_CATEGORY = 12;
const MAX_TEXT_INPUT_LENGTH = 60_000;
const ALLOWED_FILE_EXTENSIONS = new Set(["pdf", "docx", "ppt", "pptx"]);

function isValidUploadedFileUrl(rawUrl: string, uid: string): boolean {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:" || url.hostname !== "firebasestorage.googleapis.com") {
      return false;
    }

    const objectPath = decodeURIComponent(url.pathname.split("/o/")[1]?.split("/")[0] ?? "");
    return objectPath.startsWith(`users/${uid}/`);
  } catch {
    return false;
  }
}

function validateUploadedFiles(
  files: StrategyPipelineRequest["syllabusFiles"],
  uid: string,
  label: string,
): string | null {
  if (files.length > MAX_FILES_PER_CATEGORY) {
    return `Too many ${label} files. Upload ${MAX_FILES_PER_CATEGORY} or fewer.`;
  }

  for (const file of files) {
    const extension = file.extension.toLowerCase().replace(".", "");
    if (!ALLOWED_FILE_EXTENSIONS.has(extension)) {
      return `${file.name || label} has an unsupported file type.`;
    }
    if (!isValidUploadedFileUrl(file.url, uid)) {
      return `${file.name || label} is not a valid uploaded file for this account.`;
    }
  }

  return null;
}

function validateCreateJobBody(body: CreateJobRequestBody, uid: string): string | null {
  if (!body.hoursLeft || body.hoursLeft <= 0) {
    return "Hours left must be greater than zero.";
  }

  if ((body.syllabusTextInput ?? "").length > MAX_TEXT_INPUT_LENGTH) {
    return "Syllabus text is too long. Please shorten it and retry.";
  }

  const syllabusFiles = body.syllabusFiles ?? [];
  const studyMaterialFiles = body.studyMaterialFiles ?? [];
  const previousPaperFiles = body.previousPaperFiles ?? [];

  if (!syllabusFiles.length && !body.syllabusTextInput?.trim()) {
    return "Provide a syllabus file or syllabus text.";
  }
  if (!studyMaterialFiles.length) {
    return "Provide at least one study material file.";
  }

  return (
    validateUploadedFiles(syllabusFiles, uid, "syllabus") ??
    validateUploadedFiles(studyMaterialFiles, uid, "study material") ??
    validateUploadedFiles(previousPaperFiles, uid, "previous paper")
  );
}

export async function POST(request: Request) {
  try {
    const authenticatedUid = await getAuthenticatedUid(request);
    const body = (await request.json()) as CreateJobRequestBody;

    const validationError = validateCreateJobBody(body, authenticatedUid);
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
    console.error("[api/generate-strategy/jobs] POST error:", error);
    return NextResponse.json({ error: "Unable to create strategy job" }, { status: 500 });
  }
}

export async function GET(request: Request) {
  try {
    const authenticatedUid = await getAuthenticatedUid(request);
    const { searchParams } = new URL(request.url);
    const jobId = searchParams.get("id");

    if (!jobId?.trim()) {
      return NextResponse.json({ error: "Missing job id" }, { status: 400 });
    }

    const job = await getStrategyJob(authenticatedUid, jobId);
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
      },
    });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[api/generate-strategy/jobs] GET error:", error);
    return NextResponse.json({ error: "Unable to fetch job" }, { status: 500 });
  }
}
