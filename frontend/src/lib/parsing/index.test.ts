import { extractYear, toSourceType } from "./index";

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
    expect(
      toSourceType({ category: "previousPapers", name: "test.pdf" } as any)
    ).toBe("Previous Paper");
  });

  it("classifies question banks by name", () => {
    expect(
      toSourceType({ category: "studyMaterial", name: "question bank.pdf" } as any)
    ).toBe("Question Bank");
  });

  it("classifies syllabus files correctly", () => {
    expect(
      toSourceType({ category: "syllabus", name: "syllabus.docx" } as any)
    ).toBe("Syllabus Derived");
  });

  it("defaults to Study Material for regular files", () => {
    expect(
      toSourceType({ category: "studyMaterial", name: "chapter1.pdf" } as any)
    ).toBe("Study Material");
  });
});
