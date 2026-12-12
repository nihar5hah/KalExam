import { NextResponse } from "next/server";

import type { TopicPriority, UploadedFile } from "@/lib/ai/types";
import { resolveModelConfig } from "@/lib/ai/modelRouter";
import { validateStudyContext } from "@/lib/server/strategy-request-validation";
import { RequestAuthError, getAuthenticatedUid } from "@/lib/server/auth";
import { buildTopicStudyContent } from "@/lib/study/rag";

export const runtime = "nodejs";

type TopicStudyRequest = {
  topic?: string;
  priority?: TopicPriority;
  files?: UploadedFile[];
  outlineOnly?: boolean;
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
    const body = (await request.json()) as TopicStudyRequest;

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

    const priority = body.priority ?? "medium";
    if (!["high", "medium", "low"].includes(priority)) {
      return NextResponse.json({ error: "Invalid topic priority" }, { status: 400 });
    }
    const modelConfig = resolveModelConfig(body);
    const content = await buildTopicStudyContent(files, body.topic, priority, modelConfig, {
      outlineOnly: Boolean(body.outlineOnly),
      context: {
        currentChapter: body.currentChapter,
        examTimeRemaining: body.examTimeRemaining,
        studyMode: body.studyMode,
        examMode: body.examMode,
        userIntent: body.userIntent,
        userId: authenticatedUid,
        strategyId: body.strategyId,
        debugRetrieval,
      },
    });

    return NextResponse.json(content);
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
}
