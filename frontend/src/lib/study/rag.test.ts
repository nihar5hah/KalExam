import {
  tokenize,
  scoreChunk,
  toConfidence,
  cleanRetrievedText,
} from "./rag";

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
