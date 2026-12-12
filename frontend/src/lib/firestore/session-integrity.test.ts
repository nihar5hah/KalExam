import { Timestamp } from "firebase-admin/firestore";
import { getDocs, runTransaction } from "firebase/firestore";

import { getAdminFirestore } from "@/lib/firebase-admin";
import { getIndexedChunksAdmin } from "@/lib/firestore/chunks-admin";
import { createStrategy } from "@/lib/firestore/strategies";
import { resetJobForRetry, type StrategyJobDoc } from "@/lib/firestore/strategy-jobs";
import { markTopicCompletedInSession, recordQuizAttemptInSession } from "@/lib/firestore/study-sessions";

jest.mock("@/lib/firebase-admin", () => ({ getAdminFirestore: jest.fn() }));
jest.mock("@/lib/firebase", () => ({ getFirebaseDb: () => ({}) }));
jest.mock("firebase/firestore", () => ({
  collection: jest.fn(), query: jest.fn(), where: jest.fn(), limit: jest.fn(),
  getDocs: jest.fn(), runTransaction: jest.fn(), serverTimestamp: () => "now",
  doc: (...path: string[]) => path.at(-1),
}));

it("never returns chunks from an obsolete index when the active version has no matches", async () => {
  const chain = {
    collection: jest.fn().mockReturnThis(), doc: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    get: jest.fn()
      .mockResolvedValueOnce({ docs: [{ id: "notes", data: () => ({ enabled: true }) }] })
      .mockResolvedValueOnce({ exists: true, data: () => ({ activeVersion: 2 }) })
      .mockResolvedValueOnce({ docs: [{ data: () => ({ _v: 1, sourceId: "notes", text: "obsolete" }) }] }),
  };
  (getAdminFirestore as jest.Mock).mockReturnValue(chain);
  expect((await getIndexedChunksAdmin("u", "plan")).chunks).toEqual([]);
});

it.each([true, false])("completes a topic in one transaction (session present: %s)", async (hasSession) => {
  const session = {
    generatedStrategy: { topics: [{ slug: "a", title: "A" }, { slug: "b", title: "B" }], chapters: [] },
    topicProgress: { a: { status: "completed" } }, progress: { totalTopics: 2 },
  };
  (getDocs as jest.Mock).mockResolvedValue({ docs: hasSession ? [{ ref: "session" }] : [] });
  const update = jest.fn();
  (runTransaction as jest.Mock).mockImplementation((_, work) => work({
    get: async () => ({ data: () => session }), update,
  }));
  expect(await markTopicCompletedInSession("u", "plan", "b", 15)).toMatchObject({ success: true });
  expect(update).toHaveBeenCalledWith("plan", expect.objectContaining({ "studyProgress.b.completed": true }));
  expect(update).toHaveBeenCalledTimes(hasSession ? 2 : 1);
  if (hasSession) {
    expect(update).toHaveBeenCalledWith("session", expect.objectContaining({
      progress: { percentage: 100, completedTopics: 2, totalTopics: 2 },
      "topicProgress.b": expect.objectContaining({ timeSpent: 15 }),
    }));
  }
});

it("saves both records once when a job is delivered twice", async () => {
  const set = jest.fn();
  (runTransaction as jest.Mock).mockImplementation((_, work) => work({
    get: async () => ({ exists: () => set.mock.calls.length > 0 }), set,
  }));
  const input: Parameters<typeof createStrategy>[0] = {
    uid: "u", jobId: "job_1", subjectName: "Algebra", examDate: null,
    hoursLeft: 2, modelType: "gemini", syllabusFiles: [], studyMaterialFiles: [], previousPaperFiles: [],
    strategy: {
      strategySummary: { hoursLeft: 2, estimatedCoverage: "50%", highImpactTopics: 0 },
      highPriority: [], mediumPriority: [], lowPriority: [], studyOrder: [], reasoning: [],
      modelUsed: "Gemini", efficiencyScore: "", topics: [], chapters: [],
    },
  };
  expect(await createStrategy(input)).toEqual({ strategyId: "job_1", created: true });
  expect(await createStrategy(input)).toEqual({ strategyId: "job_1", created: false });
  expect(set).toHaveBeenCalledTimes(2);
  expect(set.mock.calls[0][1].strategy).toEqual(input.strategy);
  expect(set.mock.calls[1][1].strategyId).toBe("job_1");
});

it.each([0, 80])("keeps a quiz score of %i after topic completion", async (score) => {
  const topic = { slug: "a", title: "A", estimatedTime: "12 min" };
  const session = {
    generatedStrategy: { topics: [topic], chapters: [] },
    topicProgress: { a: { status: "learning", confidence: 0 } },
  };
  (getDocs as jest.Mock).mockResolvedValue({ docs: [{ ref: "session" }] });
  (runTransaction as jest.Mock).mockImplementation((_, work) => work({
    get: async () => ({ data: () => session }),
    update: (ref: string, patch: Record<string, typeof session.topicProgress.a>) => {
      if (ref === "session") session.topicProgress.a = patch["topicProgress.a"];
    },
  }));
  await recordQuizAttemptInSession("u", "plan", "a", { score });
  expect(session.topicProgress.a.confidence).toBe(score);
  await markTopicCompletedInSession("u", "plan", "a");
  expect(session.topicProgress.a).toMatchObject({ status: "completed", confidence: score });
});

it("leaves a resumed job alone when a recovery worker has an outdated snapshot", async () => {
  const stale = { userId: "student", jobId: "job_1", updatedAt: Timestamp.fromMillis(1) } as StrategyJobDoc;
  const update = jest.fn();
  const current = { ...stale, status: "running", updatedAt: Timestamp.fromMillis(2) };
  (getAdminFirestore as jest.Mock).mockReturnValue({
    collection: jest.fn().mockReturnThis(), doc: jest.fn().mockReturnThis(),
    runTransaction: async (work: (transaction: unknown) => Promise<string>) =>
      work({ get: async () => ({ data: () => current }), update }),
  });
  expect(await resetJobForRetry(stale)).toBe("skip");
  expect(update).not.toHaveBeenCalled();
});
