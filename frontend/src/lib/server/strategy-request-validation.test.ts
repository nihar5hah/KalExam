import { validateStrategyRequest, validateStudyContext } from "@/lib/server/strategy-request-validation";

const validStorageUrl =
  "https://firebasestorage.googleapis.com/v0/b/demo.appspot.com/o/users%2Fuid123%2Fstudy%2Fnotes.pdf?alt=media";

function buildRequest() {
  return {
    hoursLeft: 6,
    syllabusFiles: [
      {
        name: "syllabus.pdf",
        type: "application/pdf",
        url: validStorageUrl,
        extension: "pdf",
        category: "syllabus" as const,
      },
    ],
    studyMaterialFiles: [
      {
        name: "notes.pdf",
        type: "application/pdf",
        url: validStorageUrl,
        extension: "pdf",
        category: "studyMaterial" as const,
      },
    ],
    previousPaperFiles: [],
  };
}

describe("validateStrategyRequest", () => {
  it("accepts valid uploaded files for the authenticated user", () => {
    expect(validateStrategyRequest(buildRequest(), "uid123")).toBeNull();
  });

  it("rejects non-Firebase upload URLs", () => {
    const request = buildRequest();
    request.studyMaterialFiles[0].url = "https://example.com/notes.pdf";

    expect(validateStrategyRequest(request, "uid123")).toBe(
      "notes.pdf is not a valid uploaded file for this account.",
    );
  });

  it("rejects upload URLs for another user", () => {
    const request = buildRequest();
    request.studyMaterialFiles[0].url =
      "https://firebasestorage.googleapis.com/v0/b/demo.appspot.com/o/users%2Fother-user%2Fstudy%2Fnotes.pdf?alt=media";

    expect(validateStrategyRequest(request, "uid123")).toBe(
      "notes.pdf is not a valid uploaded file for this account.",
    );
  });

  it("rejects unsupported file extensions", () => {
    const request = buildRequest();
    request.studyMaterialFiles[0].extension = "txt";

    expect(validateStrategyRequest(request, "uid123")).toBe("notes.pdf has an unsupported file type.");
  });

  it("rejects malformed file payloads", () => {
    const request = buildRequest() as unknown as Record<string, unknown>;
    request.studyMaterialFiles = [{ url: validStorageUrl }];

    expect(validateStrategyRequest(request, "uid123")).toBe("study material files payload is invalid.");
  });
});

describe("study sources", () => {
  it("allows indexed-only sessions, but rejects missing context", () => {
    expect(validateStudyContext([], "uid123", "saved-session")).toBeNull();
    expect(validateStudyContext([], "uid123")).toBeTruthy();
    expect(validateStudyContext([], "uid123", "  ")).toBeTruthy();
    expect(validateStudyContext([], "uid123", "a/b")).toBeTruthy();
  });

  it("validates files even when a strategy ID is present", () => {
    const files = buildRequest().studyMaterialFiles;
    expect(validateStudyContext(files, "uid123", "session")).toBeNull();
    expect(validateStudyContext(files, "another-user", "session")).toBeTruthy();
    expect(validateStudyContext([...files, null], "uid123")).toBeTruthy();
  });
});

it("rejects materials assigned to the wrong category", () => {
  const request = buildRequest();
  expect(validateStrategyRequest({ ...request, studyMaterialFiles: request.syllabusFiles }, "uid123")).toBeTruthy();
});
