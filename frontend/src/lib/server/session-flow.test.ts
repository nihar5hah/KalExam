import { GET, POST as createJob } from "@/app/api/generate-strategy/jobs/route";
import { POST as runJob } from "@/app/api/generate-strategy/jobs/run/route";
import { POST as indexSources } from "@/app/api/sources/index/route";
import { POST as ask } from "@/app/api/study/ask/route";
import { POST as exam } from "@/app/api/study/exam-mode/route";
import { POST as learn } from "@/app/api/study/learn-item/route";
import { POST as quiz } from "@/app/api/study/micro-quiz/route";
import { POST as topic } from "@/app/api/study/topic/route";
import { generateWithCustomProvider } from "@/lib/ai/providers/custom";
import { getIndexedChunksAdmin } from "@/lib/firestore/chunks-admin";
import {
  claimStrategyJobRun,
  completeStrategyJob,
  createStrategyJobDoc,
  getStrategyJobDoc,
  type StrategyJobDoc,
} from "@/lib/firestore/strategy-jobs";
import { parsePdf } from "@/lib/parsing/parse-pdf";
import { getAuthenticatedUid } from "@/lib/server/auth";

jest.mock("@/lib/server/auth");
jest.mock("@/lib/firestore/strategy-jobs");
jest.mock("@/lib/firestore/chunks-admin");
jest.mock("@/lib/ai/providers/custom");
jest.mock("@/lib/parsing/parse-pdf");
jest.mock("@/lib/parsing/youtube");

function post(body: unknown): Request {
  return new Request("https://example.test/", { method: "POST", body: JSON.stringify(body) });
}

const file = {
  category: "studyMaterial", name: "notes.pdf", type: "application/pdf", extension: "pdf",
  url: "https://firebasestorage.googleapis.com/v0/b/demo/o/users%2Fstudent%2Fnotes.pdf",
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getAuthenticatedUid).mockResolvedValue("student");
  jest.spyOn(global, "fetch").mockImplementation(async () => new Response("pdf"));
  jest.mocked(parsePdf).mockResolvedValue("Algebra and calculus");
});
afterEach(() => jest.restoreAllMocks());

it("resumes only an owned job, hides provider settings, and preserves topics without literal heading matches", async () => {
  const modelConfig = { modelName: "test", baseUrl: "https://example.test/v1", apiKey: "test-only" };
  const input = {
    syllabusFiles: [], syllabusTextInput: "Unit 1: Matrices", studyMaterialFiles: [file], previousPaperFiles: [],
    modelType: "custom", modelConfig, hoursLeft: 4, clientJobId: "client-request",
  };
  const response = await createJob(post(input));
  expect(response.status).toBe(200);
  const job = jest.mocked(createStrategyJobDoc).mock.calls[0][0];
  expect(job.request?.modelConfig?.apiKey).toBe("[REDACTED]");
  const stored = { ...job, status: "running" } as StrategyJobDoc;
  jest.mocked(getStrategyJobDoc).mockResolvedValue(stored);
  const endpoint = `https://example.test/?id=${job.jobId}`;
  const poll = await GET(new Request(endpoint));
  expect((await poll.json()).job.request).toBeUndefined();
  const resume = await GET(new Request(endpoint + "&resume=1"));
  const request = (await resume.json()).job.request;
  expect(request.clientJobId).toBe("client-request");
  expect(request.modelConfig).toBeUndefined();
  jest.mocked(claimStrategyJobRun).mockResolvedValue(true);
  jest.mocked(generateWithCustomProvider).mockResolvedValue(JSON.stringify({
    strategySummary: { hoursLeft: 9 },
    topics: [
      { title: "Operations", priority: "high", estimatedTime: "3 hours" },
      { title: "Inverses", priority: "low", estimatedTime: "3 hours" },
    ],
  }));
  await runJob(post({ jobId: job.jobId, request: { modelConfig } }));
  expect(completeStrategyJob).toHaveBeenCalledWith("student", job.jobId, expect.objectContaining({
    strategySummary: expect.objectContaining({ hoursLeft: 4 }),
    topics: [
      expect.objectContaining({ title: "Operations", estimatedTime: "180 min" }),
      expect.objectContaining({ title: "Inverses", estimatedTime: "60 min" }),
    ],
    chapters: [expect.objectContaining({ estimatedTime: "240 min" })],
  }));
  jest.mocked(getAuthenticatedUid).mockResolvedValue("another-user");
  expect((await GET(new Request(endpoint + "&resume=1"))).status).toBe(404);
});

it("indexes distinct notes and same-name files under independent source IDs", async () => {
  const notes = await Promise.all(["Note A", "Note B"].map(async (syllabusTextInput) => {
    const response = await indexSources(post({ syllabusTextInput }));
    return (await response.json()).sources[0].id;
  }));
  expect(new Set(notes).size).toBe(2);
  const response = await indexSources(post({ files: [file, { ...file, url: file.url + "2" }] }));
  const { sources, chunks } = await response.json();
  expect(sources).toHaveLength(2);
  expect(sources[0].id).not.toBe(sources[1].id);
  expect(chunks[0].sourceId).toBe(sources[0].id);
  expect(chunks[1].sourceId).toBe(sources[1].id);
});

it.each([ask, learn, topic, quiz, exam])("study endpoint %# accepts indexed-only context and checks file ownership", async (route) => {
  jest.mocked(getIndexedChunksAdmin).mockResolvedValue({
    chunks: [], enabledSourceIds: new Set(), enabledSourceTitleToId: new Map(), sourceTypeMap: new Map(),
  });
  const body = { strategyId: "plan", question: "What?", item: "Intro", topic: "Algebra", files: [] };
  expect((await route(post(body))).status).toBe(200);
  expect(getIndexedChunksAdmin).toHaveBeenCalledWith("student", "plan");
  const files = [{ ...file, url: file.url.replace("student", "other") }];
  expect((await route(post({ ...body, files }))).status).toBe(400);
  expect(getIndexedChunksAdmin).toHaveBeenCalledTimes(1);
});

it.each([ask, learn])("streaming endpoint %# sends a complete event for indexed-only sessions", async (route) => {
  jest.mocked(getIndexedChunksAdmin).mockResolvedValue({
    chunks: [], enabledSourceIds: new Set(), enabledSourceTitleToId: new Map(), sourceTypeMap: new Map(),
  });
  const response = await route(post({
    strategyId: "plan", question: "What?", item: "Intro", topic: "Algebra", stream: true,
  }));
  const frames = (await response.text()).trim().split("\n\n");
  expect(frames.map((frame) => JSON.parse(frame.slice(6)).type)).toEqual(["started", "done"]);
});
