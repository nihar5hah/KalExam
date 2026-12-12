import JSZip from "jszip";

import { extractYear, toSourceType, parseUploadedFiles } from "@/lib/parsing";
import { parsePptx } from "@/lib/parsing/parse-pptx";
import { parsePdf } from "@/lib/parsing/parse-pdf";
import type { UploadedFile } from "@/lib/ai/types";

jest.mock("@/lib/parsing/parse-pdf");

function buildFile(category: UploadedFile["category"], name: string): UploadedFile {
  return {
    category,
    name,
    type: "application/pdf",
    url: "https://firebasestorage.googleapis.com/v0/b/demo.appspot.com/o/users%2Fuid123%2Fstudy%2Ffile.pdf?alt=media",
    extension: "pdf",
  };
}

describe("extractYear", () => {
  it("extracts 4-digit years starting with 19 or 20 from filenames", () => {
    expect(extractYear("paper_2023.pdf")).toBe("2023");
    expect(extractYear("exam-1999-final.docx")).toBe("1999");
  });

  it("returns undefined when no year is found", () => {
    expect(extractYear("notes.pdf")).toBeUndefined();
    expect(extractYear("")).toBeUndefined();
  });
});

describe("toSourceType", () => {
  it("classifies previous papers correctly", () => {
    expect(toSourceType(buildFile("previousPapers", "test.pdf"))).toBe("Previous Paper");
  });

  it("classifies question banks by name", () => {
    expect(toSourceType(buildFile("studyMaterial", "question bank.pdf"))).toBe("Question Bank");
  });

  it("classifies syllabus files correctly", () => {
    expect(toSourceType(buildFile("syllabus", "syllabus.docx"))).toBe("Syllabus Derived");
  });

  it("defaults to Study Material for regular files", () => {
    expect(toSourceType(buildFile("studyMaterial", "chapter1.pdf"))).toBe("Study Material");
  });
});

it("retains chapter lines and usable documents when one download fails", async () => {
  const fetchMock = jest.spyOn(global, "fetch")
    .mockResolvedValueOnce(new Response("syllabus"))
    .mockResolvedValueOnce(new Response("material"))
    .mockRejectedValueOnce(new Error("unavailable"));
  jest.mocked(parsePdf)
    .mockResolvedValueOnce("Unit 1: Geometry (20%)\r\nUnit 2: Calculus (30%)")
    .mockResolvedValueOnce("Notes for Geometry and Calculus.");
  try {
    const corpus = await parseUploadedFiles([
      buildFile("syllabus", "syllabus.pdf"),
      buildFile("studyMaterial", "notes.pdf"),
      buildFile("previousPapers", "old.pdf"),
    ]);
    expect(corpus.chapters.map((item) => item.chapterTitle)).toEqual(["Geometry", "Calculus"]);
    expect(corpus.materialText).toContain("Geometry");
    expect(corpus.warnings).toHaveLength(1);
  } finally {
    fetchMock.mockRestore();
  }
});

it("reads slides in presentation order with text attributes", async () => {
  const zip = new JSZip();
  zip.file("ppt/slides/slide10.xml", "<a:t>Last</a:t>");
  zip.file("ppt/slides/slide2.xml", '<a:t xml:space="preserve">First &amp; second</a:t>');
  expect(await parsePptx(await zip.generateAsync({ type: "nodebuffer" }))).toBe("First & second\nLast");
});
