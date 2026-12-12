import { generateWithModelRouter } from "@/lib/ai/modelRouter";
import { getIndexedChunksAdmin } from "@/lib/firestore/chunks-admin";
import { parseUploadedFiles } from "@/lib/parsing";
import {
  answerTopicQuestion,
  tokenize,
  scoreChunk,
  toConfidence,
  cleanRetrievedText,
} from "@/lib/study/rag";

jest.mock("@/lib/firestore/chunks-admin");
jest.mock("@/lib/parsing");
jest.mock("@/lib/ai/modelRouter");

describe("tokenize", () => {
  it("removes stop words, punctuation, and short words", () => {
    expect(tokenize("The quick brown fox!")).toEqual(["quick", "brown", "fox"]);
    expect(tokenize("Hi! How are you?")).toEqual(["how"]);
  });

  it("handles multiple spaces and mixed case", () => {
    expect(tokenize("  Machine   LEARNING  ")).toEqual(["machine", "learning"]);
  });
});

describe("scoreChunk", () => {
  it("returns a positive score when tokens match", () => {
    const chunk = "Machine learning is a subset of artificial intelligence";
    const tokens = ["machine", "learning"];
    expect(scoreChunk(chunk, tokens)).toBeGreaterThan(0);
  });

  it("returns 0 when there are no matches or empty inputs", () => {
    expect(scoreChunk("Unrelated text", ["quantum"])).toBe(0);
    expect(scoreChunk("", ["test"])).toBe(0);
    expect(scoreChunk("text", [])).toBe(0);
  });
});

describe("toConfidence", () => {
  it("returns high for scores >= 10", () => {
    expect(toConfidence(10)).toBe("high");
    expect(toConfidence(20)).toBe("high");
  });

  it("returns medium for scores between 5 and 9", () => {
    expect(toConfidence(5)).toBe("medium");
    expect(toConfidence(9)).toBe("medium");
  });

  it("returns low for scores below 5", () => {
    expect(toConfidence(0)).toBe("low");
    expect(toConfidence(4)).toBe("low");
  });
});

describe("cleanRetrievedText", () => {
  it("removes exact duplicate sentences", () => {
    const input = "Hello world this is a long enough sentence. Hello world this is a long enough sentence. Hello world this is a long enough sentence.";
    const result = cleanRetrievedText(input);
    expect(result).toBe("Hello world this is a long enough sentence.");
  });

  it("filters out page numbers and header/footer lines", () => {
    const input = "This is actual content that should be kept. Page 12. Header. Footer.";
    const result = cleanRetrievedText(input);
    expect(result).toContain("This is actual content that should be kept.");
  });
});

describe("indexed retrieval", () => {
  const context = { userId: "student", strategyId: "plan", expandQuery: false };
  const bundle = {
    enabledSourceIds: new Set(["note"]),
    enabledSourceTitleToId: new Map([["my note", "note"]]),
    sourceTypeMap: new Map([["note", "text" as const]]),
    chunks: [{
      sourceId: "note", sourceName: "My note", sourceType: "Study Material" as const,
      text: "Algebra uses symbols to represent unknown quantities.", section: "Note",
    }],
  };

  beforeEach(() => jest.clearAllMocks());

  it("answers from an enabled note without any uploaded files", async () => {
    jest.mocked(getIndexedChunksAdmin).mockResolvedValue(bundle);
    jest.mocked(generateWithModelRouter).mockResolvedValue({
      text: "Algebra uses symbols.",
      meta: { taskType: "chat_follow_up", modelUsed: "test", fallbackTriggered: false, latencyMs: 1 },
    });
    const result = await answerTopicQuestion([], "Algebra", "What is algebra?", { modelType: "gemini" }, [], context);
    expect(result.answer).toBe("Algebra uses symbols.");
    expect(result.citations[0].sourceName).toBe("My note");
    expect(parseUploadedFiles).not.toHaveBeenCalled();
  });

  it("does not cite unrelated material only because it is enabled", async () => {
    jest.mocked(getIndexedChunksAdmin).mockResolvedValue(bundle);
    const result = await answerTopicQuestion([], "Botany", "Photosynthesis?", { modelType: "gemini" }, [], context);
    expect(result.citations).toEqual([]);
    expect(generateWithModelRouter).not.toHaveBeenCalled();
  });

  it("does not send disabled uploads to the parser when the index is empty", async () => {
    jest.mocked(getIndexedChunksAdmin).mockResolvedValue({ ...bundle, chunks: [] });
    const files = [{
      category: "studyMaterial" as const, name: "disabled.pdf", type: "application/pdf", extension: "pdf",
      url: "https://example.com/disabled.pdf",
    }];
    await answerTopicQuestion(files, "Algebra", "What is algebra?", { modelType: "gemini" }, [], context);
    expect(parseUploadedFiles).not.toHaveBeenCalled();
    expect(generateWithModelRouter).not.toHaveBeenCalled();
  });
});
