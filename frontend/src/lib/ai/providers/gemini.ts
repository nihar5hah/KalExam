import { GeminiGenerationOptions } from "@/lib/ai/types";

const DEFAULT_GEMINI_MODEL = process.env.GEMINI_MODEL ?? "gemini-3.1-flash-lite-preview";

type GeminiErrorCode = "missing_api_key" | "request_failed" | "empty_response";

function createGeminiError(code: GeminiErrorCode, message: string): Error & { code: GeminiErrorCode } {
  const error = new Error(message) as Error & { code: GeminiErrorCode };
  error.name = "GeminiProviderError";
  error.code = code;
  return error;
}

export async function generateWithGeminiModel(prompt: string, modelName: string): Promise<string> {
  return generateWithGeminiModelWithOptions(prompt, modelName);
}

function toThinkingLevel(level?: GeminiGenerationOptions["thinkingLevel"]): "MINIMAL" | "LOW" | "MEDIUM" | "HIGH" | undefined {
  if (level === "minimal") return "MINIMAL";
  if (level === "low") return "LOW";
  if (level === "medium") return "MEDIUM";
  if (level === "high") return "HIGH";
  return undefined;
}

export async function generateWithGeminiModelWithOptions(
  prompt: string,
  modelName: string,
  options?: GeminiGenerationOptions,
): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    throw createGeminiError("missing_api_key", "Missing GEMINI_API_KEY");
  }

  const thinkingLevel = toThinkingLevel(options?.thinkingLevel);

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(120_000),
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        ...(thinkingLevel
          ? {
              generationConfig: {
                thinkingConfig: {
                  thinkingLevel,
                },
              },
            }
          : {}),
      }),
    }
  );

  if (!response.ok) {
    throw createGeminiError("request_failed", `Gemini request failed: ${response.status}`);
  }

  const data = (await response.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };

  const text =
    data.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("\n") ?? "";

  if (!text.trim()) {
    throw createGeminiError("empty_response", "Gemini returned empty response");
  }

  return text;
}

function extractGeminiTextFromPayload(payload: unknown): string {
  if (!payload || typeof payload !== "object") {
    return "";
  }

  const data = payload as {
    candidates?: Array<{
      content?: {
        parts?: Array<{ text?: string }>;
      };
    }>;
  };

  return data.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("") ?? "";
}

export async function generateWithGeminiModelStream(
  prompt: string,
  modelName: string,
  onDelta: (chunk: string) => void,
): Promise<string> {
  return generateWithGeminiModelStreamWithOptions(prompt, modelName, onDelta);
}

export async function generateWithGeminiModelStreamWithOptions(
  prompt: string,
  modelName: string,
  onDelta: (chunk: string) => void,
  options?: GeminiGenerationOptions,
): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    throw createGeminiError("missing_api_key", "Missing GEMINI_API_KEY");
  }

  const thinkingLevel = toThinkingLevel(options?.thinkingLevel);

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:streamGenerateContent?alt=sse`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(120_000),
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        ...(thinkingLevel
          ? {
              generationConfig: {
                thinkingConfig: {
                  thinkingLevel,
                },
              },
            }
          : {}),
      }),
    },
  );

  if (!response.ok) {
    throw createGeminiError("request_failed", `Gemini request failed: ${response.status}`);
  }

  if (!response.body) {
    throw createGeminiError("request_failed", "Gemini stream body missing");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let combined = "";

  while (true) {
    const { value, done } = await reader.read();
    buffer += done ? decoder.decode() + "\n" : decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) {
        continue;
      }

      const payload = line.replace(/^data:\s*/, "").trim();
      if (!payload || payload === "[DONE]") {
        continue;
      }

      try {
        const parsed = JSON.parse(payload) as unknown;
        const chunk = extractGeminiTextFromPayload(parsed);
        if (!chunk) {
          continue;
        }

        combined += chunk;
        onDelta(chunk);
      } catch {
        continue;
      }
    }
    if (done) break;
  }

  if (!combined.trim()) {
    throw createGeminiError("empty_response", "Gemini returned empty response");
  }

  return combined;
}

export async function generateWithGemini(prompt: string): Promise<string> {
  return generateWithGeminiModel(prompt, DEFAULT_GEMINI_MODEL);
}
