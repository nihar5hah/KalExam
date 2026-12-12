import { NextResponse } from "next/server";

import type { UploadedFile } from "@/lib/ai/types";
import { resolveModelConfig } from "@/lib/ai/modelRouter";
import { streamStudyResponse } from "@/lib/server/study-stream";
import { validateStudyContext } from "@/lib/server/strategy-request-validation";
import { RequestAuthError, getAuthenticatedUid } from "@/lib/server/auth";
import { answerTopicQuestion, answerTopicQuestionStream } from "@/lib/study/rag";

export const runtime = "nodejs";

type TopicQuestionRequest = {
  topic?: string;
  question?: string;
  files?: UploadedFile[];
  history?: Array<{ role: "user" | "assistant"; content: string }>;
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
  stream?: boolean;
  userId?: string;
  strategyId?: string;
};

export async function POST(request: Request) {
  try {
    const authenticatedUid = await getAuthenticatedUid(request);
    const debugRetrieval = new URL(request.url).searchParams.get("debugRetrieval") === "true";
    const body = (await request.json()) as TopicQuestionRequest;

    if (body.userId && body.userId !== authenticatedUid) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (!body.topic?.trim()) {
      return NextResponse.json({ error: "Missing topic" }, { status: 400 });
    }

    if (!body.question?.trim()) {
      return NextResponse.json({ error: "Missing question" }, { status: 400 });
    }

    if (body.history !== undefined && (!Array.isArray(body.history) || body.history.some(
      (turn) => !turn || !["user", "assistant"].includes(turn.role) || typeof turn.content !== "string",
    ))) {
      return NextResponse.json({ error: "Invalid chat history" }, { status: 400 });
    }

    const files = body.files ?? [];
    const contextError = validateStudyContext(files, authenticatedUid, body.strategyId);
    if (contextError) {
      return NextResponse.json({ error: contextError }, { status: 400 });
    }

    const modelConfig = resolveModelConfig(body);
    const { topic, question } = body;
    const context = {
      currentChapter: body.currentChapter,
      examTimeRemaining: body.examTimeRemaining,
      studyMode: body.studyMode,
      examMode: body.examMode,
      userIntent: body.userIntent,
      userId: authenticatedUid,
      strategyId: body.strategyId,
      debugRetrieval,
    };

    if (body.stream) {
      return streamStudyResponse((send) =>
        answerTopicQuestionStream(files, topic, question, modelConfig, body.history ?? [], context, send),
      );
    }
    return NextResponse.json(await answerTopicQuestion(files, topic, question, modelConfig, body.history ?? [], context));
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
}
