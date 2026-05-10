import { extractYear, toSourceType } from "./index";
import type { UploadedFile } from "@/lib/ai/types";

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
