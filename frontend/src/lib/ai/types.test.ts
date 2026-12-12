import {
  type StrategyResult,
  type StrategyResultV1,
  type StudyTopic,
  normalizeStrategyResult,
  slugifyTopic,
  parseChapterTopicTitle,
  inferChapterPriority,
} from "./types";

describe("normalizeStrategyResult", () => {
  it("normalizes a complete StrategyResult and builds chapters from topics", () => {
    const input: StrategyResult = {
      strategySummary: { hoursLeft: 10, estimatedCoverage: "80%", highImpactTopics: 5 },
      highPriority: ["Topic A"],
      mediumPriority: ["Topic B"],
      lowPriority: ["Topic C"],
      studyOrder: ["Topic A", "Topic B", "Topic C"],
      reasoning: ["Reason 1"],
      modelUsed: "gemini",
      efficiencyScore: "80%",
      topics: [
        {
          slug: "topic-a",
          title: "Topic A",
          priority: "high",
          estimatedTime: "90-120 min",
          whatToLearn: ["Learn 1"],
          explanation: "Explained",
          keyExamPoints: ["Point 1"],
          confidence: "high",
          chapterNumber: 1,
          chapterTitle: "Chapter 1",
        },
      ],
      chapters: [
        {
          chapterNumber: 1,
          chapterTitle: "Chapter 1",
          priority: "high",
          estimatedTime: "2-3 hours",
          topics: [
            {
              slug: "topic-a",
              title: "Topic A",
              priority: "high",
              estimatedTime: "90-120 min",
              whatToLearn: ["Learn 1"],
              explanation: "Explained",
              keyExamPoints: ["Point 1"],
              confidence: "high",
            },
          ],
        },
      ],
    };

    const result = normalizeStrategyResult(input, 10, "gemini");

    expect(result.strategySummary.hoursLeft).toBe(10);
    expect(result.chapters.length).toBeGreaterThan(0);
    expect(result.topics.some((t) => t.title === "Topic A")).toBe(true);
  });

  it("normalizes a legacy StrategyResultV1 into a full StrategyResult", () => {
    const input: StrategyResultV1 = {
      highPriority: ["Old Topic"],
      mediumPriority: [],
      lowPriority: [],
      studyOrder: ["Old Topic"],
      estimatedCoverage: "60%",
    };

    const result = normalizeStrategyResult(input, 5, "fallback");

    expect(result.strategySummary.hoursLeft).toBe(5);
    expect(result.topics.length).toBeGreaterThan(0);
    expect(result.chapters.length).toBeGreaterThan(0);
    expect(result.modelUsed).toBe("fallback");
  });

  it("does not invent coverage when the strategy summary is missing or incomplete", () => {
    const input: Partial<StrategyResult> = {
      highPriority: ["A"],
      mediumPriority: [],
      lowPriority: [],
      studyOrder: ["A"],
      topics: [],
    };

    const result = normalizeStrategyResult(input as StrategyResult, 8, "test");

    expect(result.strategySummary.estimatedCoverage).toBe("Not estimated");
    expect(result.efficiencyScore).toBe("Not estimated");
  });
});

describe("slugifyTopic", () => {
  it("converts text to kebab-case and removes special characters", () => {
    expect(slugifyTopic("Machine Learning!")).toBe("machine-learning");
    expect(slugifyTopic("  Multiple   Spaces  ")).toBe("multiple-spaces");
    expect(slugifyTopic("C++ Programming")).toBe("c-programming");
  });

  it("returns 'topic' for empty or invalid input", () => {
    expect(slugifyTopic("")).toBe("topic");
    expect(slugifyTopic("!!!")).toBe("topic");
  });
});

describe("parseChapterTopicTitle", () => {
  it("parses chapter-prefixed titles correctly", () => {
    expect(parseChapterTopicTitle("Chapter 3: Photosynthesis")).toEqual({
      chapterNumber: 3,
      chapterTitle: "Photosynthesis",
      topicTitle: "Photosynthesis",
    });

    expect(parseChapterTopicTitle("Unit 2 - Calculus - Derivatives")).toEqual({
      chapterNumber: 2,
      chapterTitle: "Calculus",
      topicTitle: "Derivatives",
    });
  });

  it("returns null for non-chapter strings", () => {
    expect(parseChapterTopicTitle("Random Topic Name")).toBeNull();
    expect(parseChapterTopicTitle("")).toBeNull();
  });
});

describe("inferChapterPriority", () => {
  it("returns high for high weightage or many high-priority topics", () => {
    const topics: StudyTopic[] = [
      {
        slug: "topic-a",
        title: "Topic A",
        priority: "high",
        estimatedTime: "90-120 min",
        whatToLearn: [],
        explanation: "",
        keyExamPoints: [],
        confidence: "high",
      },
    ];

    expect(
      inferChapterPriority({
        weightage: "25%",
        topics,
      }),
    ).toBe("high");
  });

  it("returns low for low weightage and low-priority topics", () => {
    const topics: StudyTopic[] = [
      {
        slug: "topic-b",
        title: "Topic B",
        priority: "low",
        estimatedTime: "30-45 min",
        whatToLearn: [],
        explanation: "",
        keyExamPoints: [],
        confidence: "low",
      },
    ];

    expect(
      inferChapterPriority({
        weightage: "5%",
        topics,
      }),
    ).toBe("low");
  });
});

it("keeps chapters if the model omits a summary, with unique, link-safe topics", () => {
  const partial = {
    chapters: [
      { chapterTitle: "A", topics: [{ title: "First", slug: "a/b" }] },
      { chapterTitle: "B", topics: [{ title: "Second", slug: "a/b" }] },
    ],
  };
  const strategy = normalizeStrategyResult(partial as StrategyResult, 3, "test");
  expect(strategy.topics.map((topic) => topic.title)).toEqual(["First", "Second"]);
  expect(strategy.topics.every((topic) => !topic.slug.includes("/"))).toBe(true);
  expect(new Set(strategy.topics.map((topic) => topic.slug)).size).toBe(2);
  expect(normalizeStrategyResult(strategy, 3, "test").topics).toEqual(strategy.topics);
});

it("shows a single estimate when both ends of the chapter range agree", () => {
  const plan = normalizeStrategyResult({
    highPriority: ["Alpha", "Beta"], mediumPriority: ["Gamma"], lowPriority: ["Delta"],
    studyOrder: [], estimatedCoverage: "85%",
  }, 5, "test");
  expect(plan.chapters[0].estimatedTime).toBe("4 hours");
});
