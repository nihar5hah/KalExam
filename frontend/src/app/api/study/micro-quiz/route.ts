import { NextResponse } from "next/server";

import type { UploadedFile } from "@/lib/ai/types";
import { resolveModelConfig } from "@/lib/ai/modelRouter";
import { validateStudyContext } from "@/lib/server/strategy-request-validation";
import { RequestAuthError, getAuthenticatedUid } from "@/lib/server/auth";
import { buildMicroQuizContent } from "@/lib/study/rag";

export const runtime = "nodejs";

type MicroQuizRequest = {
  topic?: string;
  files?: UploadedFile[];
  count?: number;
  modelType?: "gemini" | "custom";
  modelConfig?: {
    baseUrl?: string;
    apiKey?: string;
    modelName?: string;
  } | null;
  currentChapter?: string;
  examTimeRemaining?: string;
  studyMode?: string;
  examMode?: boolean;
  userIntent?: string;
  userId?: string;
  strategyId?: string;
};

export async function POST(request: Request) {
  try {
    const authenticatedUid = await getAuthenticatedUid(request);
    const debugRetrieval = new URL(request.url).searchParams.get("debugRetrieval") === "true";
    const body = (await request.json()) as MicroQuizRequest;

    if (body.userId && body.userId !== authenticatedUid) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (!body.topic?.trim()) {
      return NextResponse.json({ error: "Missing topic" }, { status: 400 });
    }

    const files = body.files ?? [];
    const contextError = validateStudyContext(files, authenticatedUid, body.strategyId);
    if (contextError) {
      return NextResponse.json({ error: contextError }, { status: 400 });
    }

    const modelConfig = resolveModelConfig(body);
    if (body.count !== undefined && !Number.isFinite(body.count)) {
      return NextResponse.json({ error: "Invalid question count" }, { status: 400 });
    }
    const count = Math.max(3, Math.min(5, Math.round(body.count ?? 4)));
    const quiz = await buildMicroQuizContent(files, body.topic, modelConfig, count, {
      currentChapter: body.currentChapter,
      examTimeRemaining: body.examTimeRemaining,
      studyMode: body.studyMode,
      examMode: body.examMode,
      userIntent: body.userIntent,
      userId: authenticatedUid,
      strategyId: body.strategyId,
      debugRetrieval,
    });
    return NextResponse.json(quiz);
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
}
