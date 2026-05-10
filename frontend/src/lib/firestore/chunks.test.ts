import { sanitizeChunkForFirestore, getEnabledSourceIds } from "./chunks";
import type { IndexedChunk } from "./chunks";

describe("sanitizeChunkForFirestore", () => {
  it("strips undefined values but keeps falsy values like 0, false, and empty string", () => {
    const input = {
      text: "hello",
      sourceType: "Study Material",
      sourceName: "notes.pdf",
      section: "Chunk 1",
      sourceId: "abc",
      sourceYear: undefined,
      count: 0,
      flag: false,
      empty: "",
    } as IndexedChunk & {
      count: number;
      flag: boolean;
      empty: string;
    };

    const result = sanitizeChunkForFirestore(input);

    expect(result).toHaveProperty("text", "hello");
    expect(result).toHaveProperty("sourceId", "abc");
    expect(result).toHaveProperty("count", 0);
    expect(result).toHaveProperty("flag", false);
    expect(result).toHaveProperty("empty", "");
    expect(result).not.toHaveProperty("sourceYear");
  });
});

describe("getEnabledSourceIds", () => {
  it("returns only sources where enabled is not false", () => {
    const sources = [
      { id: "1", enabled: true },
      { id: "2", enabled: false },
      { id: "3" }, // undefined enabled = treated as enabled
    ];

    const result = getEnabledSourceIds(sources);
    expect(result.has("1")).toBe(true);
    expect(result.has("2")).toBe(false);
    expect(result.has("3")).toBe(true);
  });

  it("returns an empty set for an empty array", () => {
    expect(getEnabledSourceIds([]).size).toBe(0);
  });
});
