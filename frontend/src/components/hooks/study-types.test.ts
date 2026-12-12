import {
  enabledStudyFiles,
  readSseResponse,
  formatExamTimeRemaining,
  getStudySignature,
} from "@/components/hooks/study-types";
import type { UploadedFile } from "@/lib/ai/types";
import type { StudySourceRecord } from "@/lib/firestore/sources";

it("rejects unfinished or failed streams before a partial answer can be cached", async () => {
  for (const ending of ["", 'data: {"type":"error"}\n\n']) {
    const response = new Response('data: {"type":"delta","chunk":"partial"}\n\n' + ending);
    await expect(readSseResponse(response, jest.fn())).rejects.toThrow();
  }
});

it("reads split UTF-8 frames, CRLF and a final answer without a trailing separator", async () => {
  const bytes = new TextEncoder().encode('data: {"type":"delta","chunk":"✓"}\r\n\r\ndata: {"type":"done","payload":{"answer":"OK"}}');
  const stream = new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
      controller.close();
    },
  });
  const onChunk = jest.fn();
  await expect(readSseResponse(new Response(stream), onChunk)).resolves.toEqual({ answer: "OK" });
  expect(onChunk).toHaveBeenCalledWith("✓");
});

it("uses local calendar dates even near midnight, across a year change", () => {
  jest.useFakeTimers().setSystemTime(new Date(2027, 11, 31, 23, 55));
  try {
    expect(formatExamTimeRemaining("2027-12-30", 6)).toBe("Past");
    expect(formatExamTimeRemaining("2027-12-31", 6)).toBe("Today");
    expect(formatExamTimeRemaining("2028-01-01", 6)).toBe("Tomorrow");
    expect(formatExamTimeRemaining("2028-01-03", 6)).toBe("3 days");
    expect(formatExamTimeRemaining("2027-02-29", 6)).toBe("6h");
  } finally {
    jest.useRealTimers();
  }
});

it("only sends active files and invalidates cache on source changes across page reloads", async () => {
  const files: UploadedFile[] = ["a", "b", "c"].map((url) => ({
    url, name: url, type: "application/pdf", category: "syllabus", extension: "pdf",
  }));
  const sources: StudySourceRecord[] = [
    { id: "1", enabled: true, type: "pdf", status: "indexed", fileUrl: "a", title: "a", chunkCount: 2 },
    { id: "2", enabled: false, type: "pdf", status: "indexed", fileUrl: "b", title: "b", chunkCount: 2 },
    { id: "3", enabled: true, type: "text", status: "indexed", title: "note", chunkCount: 1 },
  ];
  const activeFiles = enabledStudyFiles(files, sources);
  expect(activeFiles).toEqual([files[0]]);
  const model = { modelType: "gemini" } as const;
  const signature = await getStudySignature(activeFiles, sources, model);
  expect(await getStudySignature(activeFiles, [...sources].reverse(), model)).toEqual(signature);
  expect(await getStudySignature(activeFiles, sources.slice(0, 2), model)).not.toEqual(signature);
  expect(await getStudySignature(activeFiles, sources.map((source) => ({ ...source, enabled: true })), model))
    .not.toEqual(signature);
});
