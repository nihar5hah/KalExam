import { getDoc, getDocs, setDoc, writeBatch } from "firebase/firestore";

import {
  appendIndexedChunks,
  getEnabledSourceIds,
  replaceIndexedChunks,
  sanitizeChunkForFirestore,
  type IndexedChunk,
} from "@/lib/firestore/chunks";
import { removeStudySource } from "@/lib/firestore/sources";

jest.mock("@/lib/firebase", () => ({ getFirebaseDb: () => ({}) }));
jest.mock("firebase/firestore", () => ({
  collection: jest.fn(), query: jest.fn(), where: jest.fn(),
  getDoc: jest.fn(), getDocs: jest.fn(), setDoc: jest.fn(), writeBatch: jest.fn(),
  arrayRemove: (file: unknown) => ({ remove: file }), serverTimestamp: () => "now",
  doc: (_: unknown, ...path: string[]) => path.at(-1) ?? crypto.randomUUID(),
}));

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

describe("source persistence", () => {
  const batch = { set: jest.fn(), delete: jest.fn(), update: jest.fn(), commit: jest.fn() };
  const note: IndexedChunk = {
    sourceId: "note", sourceName: "Note", sourceType: "Study Material", text: "Intro", section: "1",
  };
  beforeEach(() => {
    jest.clearAllMocks();
    (writeBatch as jest.Mock).mockReturnValue(batch);
    (getDoc as jest.Mock).mockResolvedValue({ exists: () => true, data: () => ({ activeVersion: 4 }) });
  });

  it("overwrites the same documents when retrying an appended source", async () => {
    const notes = [note, { ...note, section: "2" }];
    await appendIndexedChunks("user", "plan", notes);
    await appendIndexedChunks("user", "plan", [{ ...note, sourceId: "other" }, ...notes]);
    const refs = batch.set.mock.calls.map(([ref]) => ref);
    expect(new Set(refs).size).toBe(3);
    expect(refs.slice(0, 2)).toEqual(refs.slice(3));
  });

  it("cannot activate an interrupted batch on retry or delete a concurrent replacement", async () => {
    const docs = [4, 42].map((_v) => ({ ref: _v, data: () => ({ _v }) }));
    (getDocs as jest.Mock).mockResolvedValue({ docs });
    batch.commit.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("interrupted"));
    expect((await replaceIndexedChunks("user", "plan", Array(401).fill(note))).success).toBe(false);
    expect(setDoc).not.toHaveBeenCalled();
    expect((await replaceIndexedChunks("user", "plan", [note])).success).toBe(true);
    const interruptedVersion = batch.set.mock.calls[0][1]._v;
    const activatedVersion = (setDoc as jest.Mock).mock.calls[0][1].activeVersion;
    expect(activatedVersion).not.toBe(interruptedVersion);
    expect(batch.delete.mock.calls).toEqual([[4]]);
  });

  it("reports an activated index as saved if cleanup of old versions fails", async () => {
    (getDocs as jest.Mock).mockRejectedValueOnce(new Error("interrupted cleanup"));
    expect((await replaceIndexedChunks("user", "plan", [note])).success).toBe(true);
    expect(setDoc).toHaveBeenCalledTimes(1);
  });

  it("removes file references from both records with the source and its chunks", async () => {
    (getDocs as jest.Mock).mockResolvedValue({ docs: [{ ref: "chunk" }] });
    const file = { category: "studyMaterial", type: "application/pdf", name: "math", url: "a", extension: "pdf" } as const;
    await removeStudySource("user", "plan", "notes", file, "session");
    expect(batch.update).toHaveBeenCalledWith("plan", expect.objectContaining({ studyMaterialFiles: { remove: file } }));
    expect(batch.update).toHaveBeenCalledWith("session", expect.objectContaining({ materialFiles: { remove: file } }));
    expect(batch.delete.mock.calls).toEqual([["chunk"], ["notes"]]);
    expect(batch.commit).toHaveBeenCalledTimes(1);
  });
});
